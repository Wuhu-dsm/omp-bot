import fs from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  checkContractDocs,
  checkFreeNodeGlobals,
  createModuleResolver,
  getModuleEdges,
} from "./boundary-ast.mjs";

const SDK = "@oh-my-pi/";
const SDK_VERSION = "19.6.0";
const INTERNAL = "@omp-bot/";
const CONTRACTS = `${INTERNAL}contracts`;
const CONTRACT_CONSUMERS = new Set(
  ["daemon", "desktop", "web", "worker"].map((name) => `${INTERNAL}${name}`),
);
const GOLDEN_SNAPSHOT = "docs/codespec/specs/v19.6.0-golden-snapshot.json";
const SDK_RULE = "sdk-isolation";
const HOST_RULE = "host-isolation";
const WORKSPACE_RULE = "workspace-dependencies";
const DEP_SECTIONS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
];
const SKIP_DIRS = new Set([".git", ".vite", "attachments", "coverage", "dist", "node_modules"]);
const NODE_BUILTINS = new Set(builtinModules.map((specifier) => specifier.replace(/^node:/, "")));
const SOURCE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const TS_SOURCE_FILE = /\.(?:ts|tsx|mts|cts)$/;
const TEST_FILE = /(?:^|\/)__tests__\/|\.test\.tsx?$/;

const isBuiltin = (specifier) => specifier.startsWith("node:") || NODE_BUILTINS.has(specifier);
const portable = (file) => file.split(path.sep).join("/");
const packageName = (specifier) =>
  specifier.split("/", specifier.startsWith("@") ? 2 : 1).join("/");
const inside = (dir, file) => {
  const relative = path.relative(dir, file);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

/** 检查工作区静态边界，返回源码解析数及带位置的中文诊断。 */
export function runBoundaryChecks({ rootDir, goldenSnapshotPath = GOLDEN_SNAPSHOT }) {
  const root = path.resolve(ts.sys.realpath(path.resolve(rootDir)));
  const display = (file) => portable(path.relative(root, file));
  const violations = [];
  const manifestReport = (rule, file, message) =>
    violations.push({ rule, file: display(file), message });
  function sourceReport(rule, node, message) {
    const source = node.getSourceFile();
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    violations.push({ rule, file: display(source.fileName), line: line + 1, message });
  }

  const packages = checkManifests(root, path.resolve(root, goldenSnapshotPath), manifestReport);
  const workspaceDirs = [...packages.values()];
  const ownerOf = (file) => workspaceDirs.find(({ dir }) => inside(dir, file));
  const resolve = createModuleResolver(root, packages, (file, message) => {
    manifestReport(WORKSPACE_RULE, file, message);
  });
  const parsed = new Map();
  const resolvedPaths = new Map();
  const preloadFiles = [];
  const isolatedSources = [];
  function load(file) {
    if (!parsed.has(file)) {
      const source = ts.createSourceFile(
        file,
        fs.readFileSync(file, "utf8"),
        ts.ScriptTarget.Latest,
        true,
      );
      parsed.set(file, { source, edges: getModuleEdges(source) });
    }
    return parsed.get(file);
  }
  function actualFile(resolved) {
    const file = resolved?.resolvedFileName;
    if (!file) return undefined;
    if (!resolvedPaths.has(file)) resolvedPaths.set(file, path.resolve(ts.sys.realpath(file)));
    return resolvedPaths.get(file);
  }
  function resolveEdge(edge, file, owner) {
    if (edge.specifier !== undefined && !isBuiltin(edge.specifier) && !("resolved" in edge)) {
      edge.resolved = resolve(edge.specifier, file, owner, edge.mode);
      edge.target = actualFile(edge.resolved);
    }
    return edge.target;
  }

  for (const file of sourceFiles(root)) {
    const relative = ts.sys.useCaseSensitiveFileNames ? display(file) : display(file).toLowerCase();
    const { source, edges } = load(file);
    const test = TEST_FILE.test(relative);
    const contracts = relative.startsWith("packages/contracts/src/");
    const web = relative.startsWith("apps/web/src/");
    const preload = relative.startsWith("apps/desktop/src/preload/");
    const worker = relative.startsWith("packages/worker/src/");
    const owner = ownerOf(file);
    if (!test && preload) preloadFiles.push(file);
    if (!test && (contracts || preload)) isolatedSources.push(source);
    for (const edge of edges) {
      const { specifier, node } = edge;
      if (specifier === undefined) continue;
      if (isBuiltin(specifier)) {
        if (!test && (contracts || web)) {
          sourceReport(HOST_RULE, node, `禁止导入 Node 内置模块 ${specifier}`);
        }
        continue;
      }
      const target = resolveEdge(edge, file, owner);
      if (!worker && isSdkEdge(edge)) {
        sourceReport(SDK_RULE, node, `仅 Worker 源码可导入 SDK：${specifier}`);
      }
      checkWorkspaceEdge(
        edge,
        owner,
        target && ownerOf(target),
        file,
        resolve,
        actualFile,
        sourceReport,
      );
    }
    if (test || relative.endsWith(".d.ts")) continue;
    if (/^(?:packages|apps)\/[^/]+\/src\//.test(relative) && TS_SOURCE_FILE.test(relative)) {
      const lines = source.getLineStarts();
      const count = lines.length - Number(lines[lines.length - 1] === source.text.length);
      if (count > 400) manifestReport("file-length", file, `源码共 ${count} 行，超过 400 行上限`);
    }
    if (contracts && relative.endsWith(".ts") && path.basename(file) !== "index.ts") {
      checkContractDocs(source, (node, message) => sourceReport("contract-tsdoc", node, message));
    }
  }

  checkFreeNodeGlobals(isolatedSources, (node, message) => sourceReport(HOST_RULE, node, message));
  checkPreloadClosure(
    preloadFiles,
    load,
    (edge, file) => {
      const owner = ownerOf(file);
      const target = resolveEdge(edge, file, owner);
      if (!target || !/\.d\.[cm]?ts$/.test(target)) return [target];
      const runtime = actualFile(resolve(edge.specifier, file, owner, edge.mode, "runtime"));
      return runtime && runtime !== target ? [target, runtime] : [target];
    },
    display,
    sourceReport,
  );
  return { ok: violations.length === 0, parsedSourceFiles: parsed.size, violations };
}

function* sourceFiles(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : Number(a.name > b.name)));
  for (const entry of entries) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) yield* sourceFiles(file);
    else if (entry.isFile() && SOURCE_FILE.test(entry.name)) yield file;
  }
}

function readJson(file, rule, report) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    report(rule, file, "缺少或无法解析 JSON 文件");
    return undefined;
  }
}

function checkManifests(root, golden, report) {
  const packages = new Map();
  function check(file, owner) {
    const manifest = readJson(file, SDK_RULE, report);
    for (const section of DEP_SECTIONS) {
      for (const name of Object.keys(manifest?.[section] ?? {})) {
        if (name.startsWith(SDK)) report(SDK_RULE, file, `${section} 禁止声明 SDK 依赖 ${name}`);
        if (owner && name.startsWith(INTERNAL) && !allowedDependency(owner, name)) {
          report(WORKSPACE_RULE, file, `${owner} 禁止声明工作区依赖 ${name}`);
        }
      }
    }
  }
  check(path.join(root, "package.json"));
  for (const group of ["packages", "apps"]) {
    const groupDir = path.join(root, group);
    if (!fs.existsSync(groupDir)) continue;
    for (const name of fs.readdirSync(groupDir).sort()) {
      const dir = path.join(groupDir, name);
      const file = path.join(dir, "package.json");
      if (!fs.existsSync(file)) continue;
      const owner = `${INTERNAL}${name}`;
      check(file, owner);
      packages.set(owner, { name: owner, dir });
    }
  }
  checkRuntimeManifest(path.join(root, "runtime/bun-worker/package.json"), golden, report);
  return packages;
}

function allowedDependency(owner, dependency) {
  return dependency === CONTRACTS && CONTRACT_CONSUMERS.has(owner);
}

function checkRuntimeManifest(file, golden, report) {
  const manifest = readJson(file, SDK_RULE, report);
  const snapshot = readJson(golden, SDK_RULE, report);
  if (!manifest || !snapshot) return;
  const pins = snapshot.pinnedPackages;
  if (
    typeof pins?.mainPackage !== "string" ||
    !Array.isArray(pins.subPackages) ||
    pins.subPackages.length !== 11 ||
    typeof pins.nativeLeafPackages?.primary !== "string" ||
    !Array.isArray(pins.nativeLeafPackages.allPlatforms) ||
    pins.nativeLeafPackages.allPlatforms.length !== 6
  ) {
    report(SDK_RULE, golden, "黄金快照缺少必需的 SDK 包清单");
    return;
  }
  if (pins.ompVersion !== SDK_VERSION) report(SDK_RULE, golden, `黄金快照必须锁定 ${SDK_VERSION}`);
  const required = manifest.dependencies ?? {};
  const optional = manifest.optionalDependencies ?? {};
  for (const name of [pins.mainPackage, ...pins.subPackages, pins.nativeLeafPackages.primary]) {
    if (!Object.hasOwn(required, name)) {
      report(SDK_RULE, file, `dependencies 缺少必需 SDK 包 ${name}`);
    }
  }
  for (const name of pins.nativeLeafPackages.allPlatforms) {
    if (
      name !== pins.nativeLeafPackages.primary &&
      !Object.hasOwn(required, name) &&
      !Object.hasOwn(optional, name)
    ) {
      report(SDK_RULE, file, `缺少平台原生包 ${name}`);
    }
  }
  for (const deps of [required, optional]) {
    for (const [name, version] of Object.entries(deps)) {
      if (name.startsWith(SDK) && version !== SDK_VERSION) {
        report(SDK_RULE, file, `${name} 必须精确锁定为 ${SDK_VERSION}，当前为 ${version}`);
      }
    }
  }
}

function isSdkEdge(edge) {
  return (
    edge.specifier?.startsWith(SDK) ||
    edge.resolved?.packageId?.name.startsWith(SDK) ||
    (edge.target && portable(edge.target).includes(`/node_modules/${SDK}`))
  );
}

function checkWorkspaceEdge(edge, owner, target, file, resolve, actualFile, report) {
  if (!owner) return;
  const { specifier, node } = edge;
  const requested = packageName(specifier);
  const resolved = edge.resolved?.packageId?.name ?? "";
  if (owner.name === CONTRACTS && isHostPackage(requested, resolved, edge.target)) {
    report(WORKSPACE_RULE, node, `契约包禁止导入宿主包 ${specifier}`);
  }
  if (
    requested.startsWith(INTERNAL) &&
    requested !== owner.name &&
    !allowedDependency(owner.name, requested)
  ) {
    report(WORKSPACE_RULE, node, `${owner.name} 禁止导入工作区包 ${requested}`);
    return;
  }
  if (!target || target === owner) return;
  if (!allowedDependency(owner.name, target.name)) {
    report(WORKSPACE_RULE, node, `${specifier} 越过工作区边界进入 ${target.name}`);
  } else if (
    requested !== target.name ||
    actualFile(resolve(specifier, file, owner, edge.mode, "public")) !== edge.target
  ) {
    report(WORKSPACE_RULE, node, `${specifier} 绕过 ${target.name} 的公开包出口`);
  }
}

function isHostPackage(requested, resolved, target) {
  return (
    ["electron", "react"].includes(requested) ||
    ["electron", "react"].includes(resolved) ||
    (target && /\/node_modules\/(?:electron|react)\//.test(portable(target)))
  );
}

function checkPreloadClosure(entries, load, targetsOf, display, report) {
  const seen = new Set();
  const importedEntries = new Set();
  const entrySet = new Set(entries);
  for (const file of entries) {
    for (const { target } of load(file).edges) {
      if (entrySet.has(target)) importedEntries.add(target);
    }
  }
  const chain = [];
  function visit(file) {
    if (seen.has(file)) return;
    seen.add(file);
    chain.push(display(file));
    for (const edge of load(file).edges) {
      const { specifier, node } = edge;
      let forbidden;
      if (specifier === undefined) forbidden = "非字面量动态导入";
      else if (isBuiltin(specifier)) forbidden = `Node 内置模块 ${specifier}`;
      else if (isSdkEdge(edge)) forbidden = `SDK ${specifier}`;
      else {
        const targets = targetsOf(edge, file);
        if (isSdkEdge(edge)) forbidden = `SDK ${specifier}`;
        else {
          for (const target of targets) {
            if (target && SOURCE_FILE.test(target)) visit(target);
          }
        }
      }
      if (forbidden) {
        report(
          HOST_RULE,
          node,
          `Preload 禁止访问${forbidden}：${chain.join(" → ")} → ${specifier ?? "import(…)"}`,
        );
      }
    }
    chain.pop();
  }
  for (const file of entries) {
    if (!importedEntries.has(file)) visit(file);
  }
  for (const file of entries) visit(file);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = runBoundaryChecks({ rootDir: process.cwd() });
  console.log(`已解析源码文件: ${result.parsedSourceFiles}`);
  for (const { rule, file, line, message } of result.violations) {
    console.error(`[${rule}] ${file}${line === undefined ? "" : `:${line}`}：${message}`);
  }
  console.log(result.ok ? "边界检查通过" : `边界检查失败：${result.violations.length} 项违规`);
  process.exit(result.ok ? 0 : 1);
}
