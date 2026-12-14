/** P4 / Q4：只从明确的受管路径加载 Bun；旧发布树绝不参与生产解析。 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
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
function runUpgrade(dir, version, tsconfig = configuration) {
  const output = execFileSync(
    bun,
    [
      "--no-install",
      "--tsconfig-override",
      tsconfig,
      join(testRoot, "upgrade-probe.ts"),
      join(dir, "node_modules/@oh-my-pi/pi-coding-agent/package.json"),
    ],
    { ...sandbox(), encoding: "utf8" },
  );
  const surface = JSON.parse(output.trim());
  assert.equal(surface.version, version);
  return surface;
}
function upgrade() {
  const dir = process.env.OMP_BOT_PROBE_DIR
    ? resolve(process.env.OMP_BOT_PROBE_DIR)
    : join(temp, "baseline");
  if (!process.env.OMP_BOT_PROBE_DIR) {
    mkdirSync(dir);
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ private: true, dependencies: { "@oh-my-pi/pi-coding-agent": "19.0.0" } }),
    );
    execFileSync(bun, ["install", "--ignore-scripts"], { cwd: dir, stdio: "inherit" });
  }
  const baseline = join(temp, "baseline.json");
  const config = JSON.parse(readFileSync(configuration, "utf8"));
  for (const values of Object.values(config.compilerOptions.paths)) {
    values[0] = resolve(dir, values[0]).replaceAll("\\", "/");
  }
  writeFileSync(baseline, JSON.stringify(config));
  const old = runUpgrade(dir, "19.0.0", baseline);
  const current = runUpgrade(runtime, "19.6.0");
  for (const key of ["root", "subpaths", "session", "manager"]) {
    const removed = old[key].filter((name) => !current[key].includes(name));
    console.log(`${key}: ${old[key].length} → ${current[key].length}，移除 ${removed.length}`);
  }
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
