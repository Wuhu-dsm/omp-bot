import fs from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  checkContractDocs,
  checkFreeNodeGlobals,
  createModuleResolver,
  createSourceChecker,
  getModuleEdges,
} from "./boundary-ast.mjs";

const SDK = "@oh-my-pi/";
const SDK_VERSION = "19.6.1";
const INTERNAL = "@omp-bot/";
const CONTRACTS = `${INTERNAL}contracts`;
const CONTRACT_CONSUMERS = new Set(
  ["daemon", "desktop", "web", "worker"].map((name) => `${INTERNAL}${name}`),
);
const BROWSER_PACKAGES = ["electron", "react", "react-dom"];
const HOST_PACKAGES = new Map([
  [CONTRACTS, BROWSER_PACKAGES],
  [`${INTERNAL}daemon`, BROWSER_PACKAGES],
  [`${INTERNAL}worker`, BROWSER_PACKAGES],
  [`${INTERNAL}web`, ["electron"]],
]);
const NO_NODE_BUILTINS = new Set([CONTRACTS, `${INTERNAL}web`]);
const GOLDEN_SNAPSHOT = `docs/codespec/specs/v${SDK_VERSION}-golden-snapshot.json`;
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
const DECLARATION_FILE = /\.d\.[cm]?ts$/;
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
  const reported = new WeakMap();
  const manifestReport = (rule, file, message) =>
    violations.push({ rule, file: display(file), message });
  function sourceReport(rule, node, message) {
    const key = `${rule}:${message}`;
    const keys = reported.get(node) ?? new Set();
    if (keys.has(key)) return;
    reported.set(node, keys.add(key));
    const source = node.getSourceFile();
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    violations.push({ rule, file: display(source.fileName), line: line + 1, message });
  }

  const packages = checkManifests(root, path.resolve(root, goldenSnapshotPath), manifestReport);
  const workspaceDirs = [...packages.values()];
  const ownerOf = (file) => workspaceDirs.find(({ dir }) => inside(dir, file));
  const resolver = createModuleResolver(root, packages, (file, message) => {
    manifestReport(WORKSPACE_RULE, file, message);
  });
  const parsed = new Map();
  const resolvedPaths = new Map();
  const preloadFiles = [];
  const isolatedSources = new Set();
  const contractSources = [];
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
  function checkWorkspaceEdge(
    owner,
    { specifier, node, mode },
    resolved,
    target,
    resolve,
    purpose,
  ) {
    if (!owner) return;
    const requested = packageName(specifier);
    if (isHostPackage(HOST_PACKAGES.get(owner.name), requested, resolved, target)) {
      sourceReport(HOST_RULE, node, `${owner.name} 禁止导入宿主包 ${specifier}`);
    }
    if (
      requested.startsWith(INTERNAL) &&
      requested !== owner.name &&
      !allowedDependency(owner.name, requested)
    ) {
      sourceReport(WORKSPACE_RULE, node, `${owner.name} 禁止导入工作区包 ${requested}`);
      return;
    }
    const workspace = target && ownerOf(target);
    if (!workspace || workspace === owner) return;
    if (!allowedDependency(owner.name, workspace.name)) {
      sourceReport(WORKSPACE_RULE, node, `${specifier} 越过工作区边界进入 ${workspace.name}`);
    } else if (
      requested !== workspace.name ||
      (purpose &&
        actualFile(resolve(specifier, node.getSourceFile().fileName, mode, purpose)) !== target)
    ) {
      sourceReport(WORKSPACE_RULE, node, `${specifier} 绕过 ${workspace.name} 的公开包出口`);
    }
  }

  for (const file of sourceFiles(root)) {
    const relative = ts.sys.useCaseSensitiveFileNames ? display(file) : display(file).toLowerCase();
    const { source, edges } = load(file);
    const test = TEST_FILE.test(relative);
    const contracts = relative.startsWith("packages/contracts/src/");
    const preload = relative.startsWith("apps/desktop/src/preload/");
    const worker = relative.startsWith("packages/worker/src/");
    const owner = ownerOf(file);
    if (!test && preload) preloadFiles.push(file);
    if (!test && (contracts || preload)) isolatedSources.add(source);
    let resolve;
    for (const edge of edges) {
      const { specifier, node, mode } = edge;
      if (specifier === undefined) {
        if (!worker) sourceReport(SDK_RULE, node, "仅 Worker 源码可使用非静态模块导入");
        continue;
      }
      if (isBuiltin(specifier) && !specifier.includes(SDK)) {
        if (!test && NO_NODE_BUILTINS.has(owner?.name)) {
          sourceReport(HOST_RULE, node, `禁止导入 Node 内置模块 ${specifier}`);
        }
        continue;
      }
      resolve ??= resolver.forFile(file, owner);
      const resolved = resolve(specifier, file, mode);
      const target = actualFile(resolved);
      if (!worker && isSdkEdge(specifier, resolved, target)) {
        sourceReport(SDK_RULE, node, `仅 Worker 源码可导入 SDK：${specifier}`);
      }
      checkWorkspaceEdge(owner, edge, resolved, target, resolve, "public");
    }
    if (test) continue;
    if (contracts && relative.endsWith(".ts")) contractSources.push(source);
    if (DECLARATION_FILE.test(relative)) continue;
    if (/^(?:packages|apps)\/[^/]+\/src\//.test(relative) && TS_SOURCE_FILE.test(relative)) {
      const lines = source.getLineStarts();
      const count = lines.length - Number(lines[lines.length - 1] === source.text.length);
      if (count > 400) manifestReport("file-length", file, `源码共 ${count} 行，超过 400 行上限`);
    }
  }

  const preloadIndex = path.join(root, "apps/desktop/src/preload/index.ts");
  const entry = preloadFiles.includes(preloadIndex) ? preloadIndex : preloadFiles[0];
  if (entry) checkPreloadClosure(entry);
  if (isolatedSources.size > 0) {
    const checker = createSourceChecker([...isolatedSources]);
    checkFreeNodeGlobals(isolatedSources, checker, (node, message) =>
      sourceReport(HOST_RULE, node, message),
    );
    for (const source of contractSources) {
      checkContractDocs(source, checker, (node, message) =>
        sourceReport("contract-tsdoc", node, message),
      );
    }
  }
  return { ok: violations.length === 0, parsedSourceFiles: parsed.size, violations };

  function checkPreloadClosure(entry) {
    const preloadOwner = ownerOf(entry);
    const resolve = resolver.forFile(entry, preloadOwner);
    const seen = new Set();
    const chain = [];
    const verifiable = (file) =>
      file &&
      !DECLARATION_FILE.test(file) &&
      (SOURCE_FILE.test(file) || file.endsWith(".json")) &&
      ts.sys.fileExists(file);
    const violation = (node, reason, specifier) =>
      sourceReport(HOST_RULE, node, `Preload ${reason}：${chain.join(" → ")} → ${specifier}`);

    function visit(file) {
      if (seen.has(file)) return;
      seen.add(file);
      chain.push(display(file));
      const { source, edges } = load(file);
      const owner = ownerOf(file) ?? preloadOwner;
      isolatedSources.add(source);
      for (const edge of edges) {
        const { specifier, node, mode, runtime } = edge;
        if (specifier === undefined) {
          const call = mode === ts.ModuleKind.CommonJS ? "require(…)" : "import(…)";
          if (runtime) violation(node, "禁止非静态模块导入", call);
          continue;
        }
        if (isBuiltin(specifier)) {
          violation(node, "禁止访问 Node 内置模块", specifier);
          continue;
        }
        const resolved = resolve(specifier, file, mode);
        const target = actualFile(resolved);
        checkWorkspaceEdge(owner, edge, resolved, target, resolve, "public");
        if (isSdkEdge(specifier, resolved, target)) {
          violation(node, "禁止访问 SDK", specifier);
          continue;
        }
        if (!runtime) continue;

        const entries = resolver.packageRuntimeEntries(specifier, file);
        const targets = new Set(entries?.filter(verifiable));
        const runtimeResolved = resolve(specifier, file, mode, "runtime");
        const runtimeFile = actualFile(runtimeResolved);
        if (runtimeFile) {
          const purpose = targets.has(runtimeFile) ? undefined : "public-runtime";
          checkWorkspaceEdge(owner, edge, runtimeResolved, runtimeFile, resolve, purpose);
        }
        const candidate = runtimeFile ?? (entries === undefined ? target : undefined);
        if (verifiable(candidate)) targets.add(candidate);
        if (!targets.size) violation(node, "无法解析到可核验的运行时文件", specifier);
        if (verifiable(target)) targets.add(target);
        for (const file of targets) {
          const module = file === runtimeFile ? runtimeResolved : undefined;
          if (file !== target && !module) checkWorkspaceEdge(owner, edge, undefined, file);
          if (isSdkEdge(specifier, module, file)) violation(node, "禁止访问 SDK", specifier);
          else if (SOURCE_FILE.test(file)) visit(file);
        }
      }
      chain.pop();
    }
    visit(entry);
    for (const file of preloadFiles) visit(file);
  }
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
      for (const [name, value] of Object.entries(manifest?.[section] ?? {})) {
        if (name.startsWith(SDK) || sdkAlias(value)) {
          report(SDK_RULE, file, `${section} 禁止声明 SDK 依赖 ${name} (${value})`);
        }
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
  for (const name of [pins.mainPackage, ...pins.subPackages, pins.nativeLeafPackages.primary]) {
    if (!Object.hasOwn(required, name)) {
      report(SDK_RULE, file, `dependencies 缺少必需 SDK 包 ${name}`);
    }
  }
  for (const section of DEP_SECTIONS) {
    for (const [name, value] of Object.entries(manifest[section] ?? {})) {
      const alias = sdkAlias(value);
      if (!name.startsWith(SDK) && !alias) continue;
      if (section === "devDependencies" || section === "peerDependencies") {
        report(SDK_RULE, file, `${section} 禁止声明 SDK 依赖 ${name} (${value})`);
        continue;
      }
      if (alias) {
        report(SDK_RULE, file, `${section} 禁止声明 SDK 别名 ${name} (${value})`);
        continue;
      }
      if (value !== SDK_VERSION) {
        report(
          SDK_RULE,
          file,
          `${section} 中的 ${name} 必须精确锁定为 ${SDK_VERSION}，当前为 ${value}`,
        );
      }
      if (section === "optionalDependencies" && Object.hasOwn(required, name)) {
        report(SDK_RULE, file, `dependencies 和 optionalDependencies 重复声明 ${name}`);
      }
    }
  }
}

function sdkAlias(value) {
  return typeof value === "string" && value.startsWith(`npm:${SDK}`);
}

function isSdkEdge(specifier, resolved, target) {
  return (
    specifier.includes(SDK) ||
    resolved?.packageId?.name.includes(SDK) ||
    (target && portable(target).includes(SDK))
  );
}

function isHostPackage(forbidden, requested, resolved, target) {
  return forbidden?.some(
    (name) =>
      name === requested ||
      name === resolved?.packageId?.name ||
      (target && portable(target).includes(`/node_modules/${name}/`)),
  );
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
