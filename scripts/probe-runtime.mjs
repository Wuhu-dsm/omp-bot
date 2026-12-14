/** P4 / Q4：只从明确的受管路径加载 Bun；旧发布树绝不参与生产解析。 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline";

const bun = process.env.OMP_BOT_BUN;
if (!bun || !isAbsolute(bun)) throw new Error("请用 OMP_BOT_BUN 指定受管 Bun 的绝对路径");
const runtime = resolve("runtime/bun-worker");
const configuration = join(runtime, "tsconfig.json");
const testRoot = resolve("packages/worker/src/__tests__");
const parent = resolve("attachments");
mkdirSync(parent, { recursive: true });
const temp = mkdtempSync(join(parent, "sdk-probe-"));

function sandbox() {
  const cwd = mkdtempSync(join(temp, "home-"));
  const tmp = join(cwd, "tmp");
  mkdirSync(tmp);
  return {
    cwd,
    windowsHide: true,
    timeout: 30000,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOME: cwd,
      USERPROFILE: cwd,
      APPDATA: cwd,
      LOCALAPPDATA: cwd,
      PI_CODING_AGENT_DIR: join(cwd, "agent"),
      OMP_DAEMON_DIR: join(cwd, "daemons"),
      TEMP: tmp,
      TMP: tmp,
      TMPDIR: tmp,
      NODE_ENV: "test",
    },
  };
}
function upgradeSandbox() {
  const options = sandbox();
  Object.assign(options.env, {
    XDG_CONFIG_HOME: join(options.cwd, "config"),
    XDG_CACHE_HOME: join(options.cwd, "cache"),
    XDG_DATA_HOME: join(options.cwd, "data"),
    XDG_STATE_HOME: join(options.cwd, "state"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(options.cwd, "gitconfig"),
    GIT_CEILING_DIRECTORIES: temp,
    GIT_NO_LAZY_FETCH: "1",
    BUN_INSTALL_CACHE_DIR: join(options.cwd, "bun-cache"),
  });
  return options;
}

function preparePreviousTree() {
  if (process.env.OMP_BOT_PROBE_DIR) return realpathSync(resolve(process.env.OMP_BOT_PROBE_DIR));

  // 从可复现的发布基线取清单和锁，不让 Bun 写入当前运行时或个人缓存。
  const baseline = "f9ca5cfaabe8d2fb537c240ae33e8795a971b521";
  const dir = join(temp, "baseline");
  mkdirSync(dir);
  const options = upgradeSandbox();
  for (const name of ["package.json", "bun.lock"]) {
    let bytes;
    try {
      bytes = execFileSync("git", ["show", `${baseline}:runtime/bun-worker/${name}`], {
        env: options.env,
        timeout: options.timeout,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (cause) {
      throw new Error(
        "不能读取 19.6.0 的冻结基线；浅克隆请补齐基线历史，或用 OMP_BOT_PROBE_DIR 指向已安装的独立旧树",
        { cause },
      );
    }
    writeFileSync(join(dir, name), bytes);
  }
  execFileSync(
    bun,
    [
      "--no-env-file",
      `--config=${join(runtime, "bunfig.toml")}`,
      "install",
      "--frozen-lockfile",
      "--ignore-scripts",
    ],
    { ...options, cwd: dir, stdio: "inherit", timeout: 120000 },
  );
  return realpathSync(dir);
}

function runUpgrade(phase, tree, version, tsconfig, project, gui, session) {
  const options = upgradeSandbox();
  // 两个独立进程看到同一份旧版 SQLite，不能靠换空配置模拟缓存不兼容。
  if (phase.endsWith("-cache")) options.env.PI_CODING_AGENT_DIR = join(temp, "cache-agent");
  mkdirSync(join(options.env.PI_CODING_AGENT_DIR, "sessions"), { recursive: true });
  const output = execFileSync(
    bun,
    [
      "--no-install",
      "--no-env-file",
      `--config=${join(runtime, "bunfig.toml")}`,
      `--tsconfig-override=${tsconfig}`,
      join(testRoot, "upgrade-probe.ts"),
      phase,
      tree,
      project,
      gui,
      ...(session ? [session.sessionFile, session.sessionId, session.modelId] : []),
    ],
    { ...options, encoding: "utf8" },
  );
  const result = JSON.parse(output.trim());
  assert.equal(result.version, version);
  return result;
}

function verifiedJournal(gui, session) {
  const path = realpathSync(session.sessionFile);
  const target = relative(realpathSync(gui), path);
  assert.ok(target && !isAbsolute(target) && target !== ".." && !target.startsWith(`..${sep}`));
  return { path, target };
}

function upgrade() {
  const previous = preparePreviousTree();
  const current = realpathSync(runtime);
  assert.notEqual(previous, current, "升级探针的两棵依赖树必须独立");

  const baselineConfig = join(temp, "baseline.json");
  const config = JSON.parse(readFileSync(configuration, "utf8"));
  for (const [name, paths] of Object.entries(config.compilerOptions.paths)) {
    config.compilerOptions.paths[name] = paths.map((path) =>
      resolve(previous, path).replaceAll("\\", "/"),
    );
  }
  writeFileSync(baselineConfig, JSON.stringify(config));
  const project = join(temp, "project");
  const gui = join(temp, "gui");
  mkdirSync(project);
  mkdirSync(gui);

  const old = runUpgrade("create", previous, "19.6.0", baselineConfig, project, gui);
  const journal = verifiedJournal(gui, old.session);
  const original = readFileSync(journal.path);
  const upgraded = runUpgrade(
    "append",
    current,
    "19.6.1",
    configuration,
    project,
    gui,
    old.session,
  );
  const appended = readFileSync(journal.path);
  assert.ok(appended.length > original.length, "新版未追加日志");
  assert.ok(appended.subarray(0, original.length).equals(original), "新版改写了旧会话历史字节");

  runUpgrade("read", current, "19.6.1", configuration, project, gui, old.session);
  assert.ok(readFileSync(journal.path).equals(appended), "新版冷读改写了已关闭的日志");

  const cached = runUpgrade("create-cache", previous, "19.6.0", baselineConfig, project, gui);
  const cachedJournal = verifiedJournal(gui, cached.session);
  const cachedBytes = readFileSync(cachedJournal.path);
  runUpgrade("reject-cache", current, "19.6.1", configuration, project, gui, cached.session);
  assert.ok(readFileSync(cachedJournal.path).equals(cachedBytes), "恢复拒绝改写了旧日志");
  assert.deepEqual(
    readdirSync(gui, { recursive: true })
      .filter((file) => file.endsWith(".jsonl"))
      .sort(),
    [journal.target, cachedJournal.target].sort(),
    "升级探针不能另建替代会话",
  );

  console.log(`实际 SDK：${old.version}（${old.entry}）→ ${upgraded.version}（${upgraded.entry}）`);
  for (const key of ["root", "subpaths", "session", "manager"]) {
    const before = new Set(old.surface[key]);
    const after = new Set(upgraded.surface[key]);
    const added = [...after].filter((name) => !before.has(name)).sort();
    const removed = [...before].filter((name) => !after.has(name)).sort();
    console.log(
      `${key}: ${before.size} → ${after.size}，新增 ${added.length} [${added.join(", ")}]，移除 ${removed.length} [${removed.join(", ")}]`,
    );
  }
  console.log("v3 日志：旧版离线创建、新版受管续写并关闭、新版独立进程冷读通过");
  console.log("仅旧版缓存可见的模型：新版离线恢复明确拒绝，旧日志字节不变且未另建会话");
}

async function measure(entry, smol) {
  const { sampleProcess } = await import("../packages/daemon/src/__tests__/process-memory.ts");
  const args = [
    "--no-install",
    "--tsconfig-override",
    configuration,
    ...(smol ? ["--smol"] : []),
    entry,
  ];
  const child = spawn(bun, args, { ...sandbox(), stdio: ["pipe", "pipe", "inherit"] });
  const ended = once(child, "close");
  const samples = {};
  try {
    for await (const step of createInterface({ input: child.stdout })) {
      assert.ok(step === "before" || step === "after");
      samples[step] = sampleProcess(child.pid);
      child.stdin.write(step === "before" ? "gc\n" : "close\n");
    }
    assert.equal((await ended)[0], 0);
    assert.ok(samples.before && samples.after);
    console.log(JSON.stringify({ bundle: entry.endsWith(".mjs"), smol, ...samples }));
  } finally {
    if (child.exitCode === null) child.kill();
    await ended;
  }
}
async function memory() {
  const entry = join(testRoot, "memory-probe.ts");
  const dist = mkdtempSync(join(runtime, "node_modules/.probe-"));
  const bundle = join(dist, "worker.mjs");
  try {
    // 上游仅在其 CLI 编译时提供 legacy-pi 虚拟模块，源码发行版不加载该插件注册表。
    execFileSync(
      bun,
      [
        "build",
        join(testRoot, "bundle-probe.ts"),
        "--target=bun",
        "--format=esm",
        "--keep-names",
        "--external",
        "@oh-my-pi/pi-natives",
        "--external",
        "omp-legacy-pi-modules",
        "--tsconfig-override",
        configuration,
        `--metafile=${join(dist, "meta.json")}`,
        `--outdir=${dist}`,
        "--entry-naming=worker.mjs",
      ],
      { cwd: runtime, stdio: "inherit", timeout: 30000 },
    );
    for (const source of [entry, bundle]) {
      for (const smol of [false, true]) await measure(source, smol);
    }
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
}
try {
  if (process.argv[2] === "upgrade") upgrade();
  else if (process.argv[2] === "memory") await memory();
  else throw new Error("请指定升级或内存探针");
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
}
