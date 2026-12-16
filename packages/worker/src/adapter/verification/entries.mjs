// 仓库根运行：TEMP=D:/tmp TMP=D:/tmp C:/Users/Administrator/.bun/bin/bun.exe packages/worker/src/adapter/verification/entries.mjs <候选 exe> <manifest>
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { createWorkerNativeBuildPlugin } from "../worker-native-build.ts";

const repo = resolve(import.meta.dir, "../../../../..");
const evidence = join(repo, "out/m2-s1.5/unit-b/entries.json");
const bun = process.execPath;
const normalized = value => value.replaceAll("\\", "/").toLowerCase();
assert.equal(Bun.version, "1.4.5");
assert.equal(normalized(process.env.TEMP ?? ""), "d:/tmp");
assert.equal(normalized(process.env.TMP ?? ""), "d:/tmp");
const [exeArg, manifestArg] = process.argv.slice(2);
assert.ok(exeArg && manifestArg, "需明确提供候选 Worker 和编译清单路径");
const candidate = resolve(exeArg);
const manifest = await Bun.file(resolve(manifestArg)).json();
assert.equal(manifest.ompVersion, "19.6.1");
assert.equal((await stat(candidate)).size, manifest.exeBytes);
const digest = createHash("sha256");
for await (const chunk of Bun.file(candidate).stream()) digest.update(chunk);
const report = { candidate: { ...manifest, outfile: "omp-bot-worker.exe", sha256: digest.digest("hex") },
  bun: Bun.version, platform: `${process.platform}-${process.arch}`, passed: false,
  sdkSelection: {
    jsEval: "19.6.1 context-manager.ts 先启动独立进程，仅 spawnProcess 同步抛错退至线程。分别直接发首帧，不以回退成功冒充进程成功。",
    tab: "read 的 PDF 页图条件可达；只验收编译态启动和关闭，不启动用户浏览器。",
    tiny: "本地标题/判断模型按配置选中时可达；只验收编译态首帧，不加载推理模型。",
    tts: "现有 Shell say 的本地模型按设置、角色或已缓存模型可达；只验收编译态首帧，不合成、不播放。",
    judgmentCache: "daemon 判断模块可启动缓存迁移；用隔离 SQLite 验证真实迁移。",
    excluded: "Mnemopi 由桌面会话设置覆写 memory.backend=off；统计、STT、更新仅属当前未开放的 CLI/TUI 能力。",
    policy: "Computer 与 task 的内部派发不注册正式会话工具。子代理正例仅由编译探针隔离会话调度。",
  } };
const temp = await mkdtemp("D:/tmp/omp-entries-");
try {
  const env = Object.fromEntries(["SystemRoot", "WINDIR", "COMSPEC", "PATHEXT", "SystemDrive"]
    .filter(key => process.env[key]).map(key => [key, process.env[key]]));
  for (const [key, name] of Object.entries({ HOME: "home", USERPROFILE: "home", APPDATA: "appdata",
    LOCALAPPDATA: "localappdata", XDG_CONFIG_HOME: "xdg-config", XDG_DATA_HOME: "xdg-data", XDG_CACHE_HOME: "xdg-cache",
    XDG_STATE_HOME: "xdg-state", XDG_RUNTIME_DIR: "runtime", BUN_INSTALL_CACHE_DIR: "bun-cache", PI_NATIVES_DIR: "natives",
    OMP_DAEMON_DIR: "daemon", OMP_AGENT_DIR: "agent" })) {
    env[key] = join(temp, name);
    await mkdir(env[key], { recursive: true });
  }
  Object.assign(env, { TEMP: temp, TMP: temp, TMPDIR: temp, OMP_S15_BUN: bun, PATH: `${dirname(bun)};${env.SystemRoot}\\System32`,
    PI_NO_PTY: "1", PI_NO_TITLE: "1", PI_NOTIFICATIONS: "off", NO_COLOR: "1" });
  const require = createRequire(import.meta.url);
  const natives = require.resolve("@oh-my-pi/pi-natives/package.json");
  const leaf = createRequire(natives).resolve("@oh-my-pi/pi-natives-win32-x64/package.json");
  const { version } = await Bun.file(leaf).json();
  assert.equal(version, manifest.ompVersion);
  const nativeDir = join(env.PI_NATIVES_DIR, version);
  await mkdir(nativeDir);
  const native = "pi_natives.win32-x64.node";
  await copyFile(join(dirname(leaf), native), join(nativeDir, native));

  const probe = join(temp, "omp-entries-probe.exe");
  // 线程留在同一个单文件镜像中；探针与候选共享真实 adapter 派发代码，无观测注入。
  const build = await Bun.build({ entrypoints: [join(import.meta.dir, "entries-probe.mjs")], root: repo,
    external: ["@huggingface/transformers", "fastembed", "onnxruntime-node"],
    define: { "process.env.PI_COMPILED": '"true"' }, format: "esm", splitting: true, bytecode: true,
    naming: { chunk: "chunks/[dir]/[name]-[hash].[ext]" }, minify: { identifiers: false, keepNames: true },
    plugins: [createWorkerNativeBuildPlugin(), { name: "legacy-compat", setup(plugin) {
      plugin.onResolve({ filter: /^omp-legacy-pi-modules$/ }, () => ({ path: "legacy", namespace: "omp-virtual" }));
      plugin.onLoad({ filter: /.*/, namespace: "omp-virtual" }, () => ({
        contents: "export const BUNDLED_PI_MODULE_LOADERS = Object.freeze({});", loader: "js",
      }));
    } }],
    compile: { target: manifest.target, outfile: probe, autoloadBunfig: false, autoloadDotenv: false,
      autoloadTsconfig: false, autoloadPackageJson: false }, throw: false });
  assert.ok(build.success, build.logs.map(log => log.message).join("\n"));
  report.probe = { bytes: Bun.file(probe).size, target: manifest.target };
  const processUnderTest = Bun.spawn([probe, "verify", temp, candidate], { cwd: temp, env,
    stdin: "ignore", stdout: "pipe", stderr: "pipe", signal: AbortSignal.timeout(120_000) });
  const [stdout, stderr, exit] = await Promise.all([processUnderTest.stdout.text(), processUnderTest.stderr.text(), processUnderTest.exited]);
  const line = stdout.split(/\r?\n/).find(value => value.startsWith("OMP_ENTRIES "));
  assert.ok(line, `探针没有输出记录（退出 ${exit}）：${stderr.slice(-1600)}`);
  report.results = JSON.parse(line.slice("OMP_ENTRIES ".length));
  report.passed = exit === 0 && report.results.passed;
} catch (error) {
  report.error = String(error).replaceAll(temp, "<隔离目录>");
} finally {
  try {
    await rm(temp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    report.isolatedTreeRemoved = true;
  } catch (error) {
    report.passed = false;
    report.isolatedTreeRemoved = false;
    report.cleanupError = String(error).replaceAll(temp, "<隔离目录>");
  }
  await mkdir(dirname(evidence), { recursive: true });
  await Bun.write(evidence, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ passed: report.passed, error: report.error, cleanup: report.isolatedTreeRemoved,
    checks: report.results?.checks.map(({ name, passed, error }) => ({ name, passed, error })) }, null, 2));
  process.exitCode = report.passed ? 0 : 1;
}
