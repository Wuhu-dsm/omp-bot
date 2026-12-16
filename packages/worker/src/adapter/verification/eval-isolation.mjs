// 复现（仓库根）：export TEMP=D:/tmp TMP=D:/tmp; C:/Users/Administrator/.bun/bin/bun.exe packages/worker/src/adapter/verification/eval-isolation.mjs
import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { createWorkerNativeBuildPlugin } from "../worker-native-build.ts";

const repo = resolve(import.meta.dir, "../../../../..");
const splitting = !process.argv.includes("--monolithic");
const evidenceFile = join(repo, `out/m2-s1.5/patch/eval-isolation${splitting ? "" : "-monolithic"}.json`);
const artifactPrefix = "M2S15_EVAL_ISOLATION ";
const requiredBun = process.execPath;
const normalize = value => value.replaceAll("\\", "/").toLowerCase();
assert.equal(Bun.version, "1.4.5");
assert.equal(normalize(process.env.TEMP ?? ""), "d:/tmp");
assert.equal(normalize(process.env.TMP ?? ""), "d:/tmp");

// 只在编译图内插入观测计数，不替换 SDK 实现，也不写 node_modules。
const probes = {
  "archive/prelude-definition.ts": ["archive", "createArchivePrelude"],
  "commit/selective/prelude-definition.ts": ["commit", "createCommitPrelude"],
  "disasm/prelude-definition.ts": ["dsm", "createDsmPrelude"],
  "ratchet/prelude-definition.ts": ["ratchet", "createRatchetPrelude"],
  "tools/browser/host-prelude.ts": ["browser", "createBrowserPrelude"],
  "tools/computer.ts": ["computer", "createComputerPrelude"],
  "eval/js/context-manager.ts": ["jsSubprocess", "spawnJsProcess"],
  "autoresearch/index.ts": ["autoresearch", "createAutoresearchExtension"],
};
const tally = key => `\n{ const obs = (globalThis.__m2s15EvalObservation ??= Object.create(null)); obs[${JSON.stringify(key)}] = (obs[${JSON.stringify(key)}] ?? 0) + 1; }\n`;

function instrumentSdk(seen, computerImporters) {
  return {
    name: "observe-omp-sdk-factories",
    setup(build) {
      const prefix = "/@oh-my-pi/pi-coding-agent/src/";
      build.onResolve({ filter: /^(?:\.\/computer|\.\/tools\/computer)$/ }, args => {
        const importer = normalize(args.importer);
        const sdk = importer.indexOf(prefix);
        if (sdk >= 0) computerImporters.add(`${importer.slice(sdk + prefix.length)}:${args.kind}`);
      });
      build.onLoad({ filter: /(?:prelude-definition|host-prelude|computer|context-manager|index|sdk)\.ts$/ }, async args => {
        const normalized = normalize(args.path);
        const sdk = normalized.indexOf(prefix);
        if (sdk < 0) return;
        const subpath = normalized.slice(sdk + prefix.length);
        if (subpath === "sdk.ts") {
          const src = await Bun.file(args.path).text();
          const requireLine = 'const { createComputerPrelude } = require("./tools/computer")';
          assert.equal(src.split(requireLine).length, 2, "SDK Computer require 观测点漂移");
          return { contents: src.replace(requireLine, tally("computerRequire") + requireLine), loader: "ts" };
        }
        const entry = probes[subpath];
        if (!entry) return;
        const [key, symbol] = entry;
        const src = await Bun.file(args.path).text();
        const start = key === "autoresearch"
          ? `export const ${symbol}: ExtensionFactory = api => {`
          : new RegExp(`(?:export )?function ${symbol}\\([^{]*\\{\\r?\\n`, "g");
        const matches = typeof start === "string" ? src.split(start).length - 1 : [...src.matchAll(start)].length;
        assert.equal(matches, 1, `SDK 观测点漂移：${key}`);
        let contents = src.replace(start, match => match + tally(key));
        if (key === "computer") contents += tally("computerModule")
          + "\nglobalThis.__m2s15EvalObservation.computerLoadStack = new Error().stack;\n";
        if (key === "jsSubprocess") {
          const fallback = "function spawnBunWorker(): JsEvalWorkerHandle {";
          assert.equal(src.split(fallback).length, 2, "SDK JS 回退观测点漂移");
          contents = contents.replace(fallback, fallback + tally("jsFallback"));
        }
        seen.add(key);
        return { contents, loader: "ts" };
      });
      build.onResolve({ filter: /^omp-legacy-pi-modules$/ }, () => ({ path: "omp-legacy-pi-modules", namespace: "legacy-metadata" }));
      build.onLoad({ filter: /.*/, namespace: "legacy-metadata" }, () => ({
        // 与正式 Worker 一样不嵌入 TUI legacy 模块；陷阱本身只导入 node:fs。
        contents: "export const BUNDLED_PI_MODULE_LOADERS = Object.freeze({});",
        loader: "js",
      }));
    },
  };
}

// 从官方 Windows 叶包复制原生插件；运行时从独立版本目录校验并加载。
async function stageNatives(temp) {
  const req = createRequire(import.meta.url);
  const pkg = req.resolve("@oh-my-pi/pi-natives/package.json");
  const { version } = await Bun.file(pkg).json();
  const leaf = createRequire(pkg).resolve("@oh-my-pi/pi-natives-win32-x64/package.json");
  const leafVersion = (await Bun.file(leaf).json()).version;
  assert.equal(leafVersion, version);
  assert.equal(version, "19.6.1");
  const dest = join(temp, "natives", version);
  const name = "pi_natives.win32-x64.node";
  await mkdir(dest, { recursive: true });
  await copyFile(join(dirname(leaf), name), join(dest, name));
}

// 不继承凭据、用户路径、OMP 配置、代理和服务变量。
async function isolatedEnv(temp) {
  const env = Object.fromEntries(["SystemRoot", "WINDIR", "COMSPEC", "PATHEXT", "SystemDrive"]
    .filter(key => process.env[key]).map(key => [key, process.env[key]]));
  for (const [key, dir] of Object.entries({
    HOME: "home", USERPROFILE: "home", APPDATA: "appdata", LOCALAPPDATA: "localappdata",
    XDG_CONFIG_HOME: "xdg-config", XDG_DATA_HOME: "xdg-data", XDG_CACHE_HOME: "xdg-cache",
    XDG_STATE_HOME: "xdg-state", XDG_RUNTIME_DIR: "runtime", BUN_INSTALL_CACHE_DIR: "bun-cache",
    OMP_DAEMON_DIR: "daemon", PI_NATIVES_DIR: "natives",
  })) {
    env[key] = join(temp, dir);
    await mkdir(env[key], { recursive: true });
  }
  return { ...env, TEMP: temp, TMP: temp, TMPDIR: temp, PATH: `${dirname(requiredBun)};${env.SystemRoot}\\System32`,
    PI_NO_PTY: "1", PI_NO_TITLE: "1", PI_NOTIFICATIONS: "off", NO_COLOR: "1" };
}

const temp = await mkdtemp("D:/tmp/omp-m2s15-eval-");
const report = { patch: 3, bun: Bun.version, platform: `${process.platform}-${process.arch}`, isolation: "D:/tmp", splitting, passed: false };
try {
  const exe = join(temp, "eval-isolation.exe");
  const seen = new Set();
  const computerImporters = new Set();
  const env = await isolatedEnv(temp);
  await stageNatives(temp);
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, "eval-isolation-entry.mjs")], root: repo,
    external: ["@huggingface/transformers", "fastembed", "onnxruntime-node"],
    define: { "process.env.PI_COMPILED": '"true"' },
    plugins: [instrumentSdk(seen, computerImporters), createWorkerNativeBuildPlugin()],
    format: "esm", bytecode: true, splitting, naming: { chunk: "chunks/[dir]/[name]-[hash].[ext]" },
    minify: { identifiers: false, keepNames: true },
    compile: { target: "bun-windows-x64-baseline", outfile: exe, autoloadBunfig: false,
      autoloadDotenv: false, autoloadTsconfig: false, autoloadPackageJson: false },
    throw: false,
  });
  assert.ok(result.success, result.logs.map(log => log.message).join("\n"));
  assert.deepEqual([...seen].sort(), Object.values(probes).map(([key]) => key).sort());
  report.artifact = { bytes: Bun.file(exe).size, instrumentation: [...seen].sort(),
    computerImporters: [...computerImporters].sort() };
  const child = Bun.spawn([exe, "verify", temp], { cwd: temp, env, stdout: "pipe", stderr: "pipe",
    signal: AbortSignal.timeout(45_000) });
  const [stdout, stderr, exit] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
  const line = stdout.split(/\r?\n/).find(value => value.startsWith(artifactPrefix));
  report.exitCode = exit;
  assert.ok(line, `编译进程没有交付证据：${stderr.slice(-1900)}`);
  report.worker = JSON.parse(line.slice(artifactPrefix.length));
  report.passed = exit === 0 && report.worker.passed === true;
} catch (error) {
  report.error = String(error).replaceAll(temp, "<隔离目录>").replaceAll(temp.replaceAll("\\", "/"), "<隔离目录>")
    .replaceAll(repo, "<仓库>").replaceAll(repo.replaceAll("\\", "/"), "<仓库>");
} finally {
  try {
    await rm(temp, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    report.temporaryFilesRemoved = true;
  } catch (error) {
    report.passed = false;
    report.temporaryFilesRemoved = false;
    report.cleanupCode = error.code;
  }
  await mkdir(dirname(evidenceFile), { recursive: true });
  await Bun.write(evidenceFile, `${JSON.stringify(report, null, 2)}\n`);
}
console.log(JSON.stringify({ passed: report.passed, failed: report.worker?.failed, error: report.error ?? report.worker?.error }));
if (!report.passed) process.exitCode = 1;
