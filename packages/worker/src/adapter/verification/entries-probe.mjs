import assert from "node:assert/strict";
import { maybeDispatchInternalWorker } from "../worker-host.ts";

// 与正式入口使用完全相同的同步前缀；不要在安装收件箱前暂停模块求值。
const dispatched = maybeDispatchInternalWorker();
if (dispatched) {
  dispatched.catch(error => {
    console.error(`内部 Worker 失败：${error instanceof Error ? error.stack : String(error)}`);
    process.exit(1);
  });
} else if (process.argv[2] === "source-tab") {
  // 与正式父进程和编译探针一致：SDK 已装载，启动线程后不等 online 就投首帧。
  const { VERSION } = await import("@oh-my-pi/pi-coding-agent");
  const { tabCase } = await import("./entries-protocols.mjs");
  console.log(JSON.stringify({ sdk: VERSION, ...await tabCase() }));
} else if (process.argv[2] === "watchdog") {
  const { startParentWatchdog } = await import("@oh-my-pi/pi-coding-agent/subprocess/parent-watchdog");
  startParentWatchdog(Number(process.argv[3]));
  console.log("watchdog-first-frame");
  await Bun.sleep(2500);
  console.error("watchdog-not-triggered");
  process.exitCode = 2;
} else {
  const [, , mode, root, parent, candidate] = process.argv;
  assert.equal(mode, "verify");
  const { assertScratch, exeSuffix, samePath } = await import("../../../../../scripts/verification-platform.mjs");
  const { mkdir } = await import("node:fs/promises");
  const { basename, join } = await import("node:path");
  assertScratch(root, "omp-entries-", parent);
  assert.ok(samePath(process.cwd(), root), "编译探针未从本轮隔离根启动");
  const result = { compiled: /bunfs|~bun/i.test(Bun.main) && basename(process.execPath) === `omp-entries-probe${exeSuffix}`, checks: [] };
  assert.equal(result.compiled, true);
  const { setAgentDir } = await import("@oh-my-pi/pi-utils/dirs");
  const { processCases, threadCases } = await import("./entries-protocols.mjs");
  const { subagentCases, candidateDaemonCase } = await import("./entries-sessions.mjs");
  const { VERSION } = await import("@oh-my-pi/pi-coding-agent");
  const ws = join(root, "workspace");
  await mkdir(ws);
  process.chdir(ws);
  setAgentDir(process.env.OMP_AGENT_DIR);
  result.sdk = VERSION;
  async function check(name, callback) {
    const entry = { name, passed: false };
    result.checks.push(entry);
    const start = performance.now();
    try {
      const facts = await callback(value => { entry.observed = value; });
      if (facts) entry.result = facts;
      entry.passed = true;
    } catch (error) {
      entry.error = String(error?.stack ?? error).replaceAll(root, "<隔离目录>")
        .replaceAll(root.replaceAll("\\", "/"), "<隔离目录>").replaceAll(candidate, "<候选文件>").slice(0, 2600);
    } finally { entry.ms = Math.round(performance.now() - start); }
  }
  // 重做选定入口，避免一次性成功掩盖清理或启动竞态。
  for (let n = 0; n < 2; n++) {
    const round = (name, callback) => check(`${n + 1}. ${name}`, callback);
    await threadCases(round, ws);
    await processCases(round, candidate, ws);
  }
  await candidateDaemonCase(check, root, ws, candidate);
  await subagentCases(check, root, ws);
  result.passed = result.checks.every(entry => entry.passed);
  console.log(`OMP_ENTRIES ${JSON.stringify(result)}`);
  process.exitCode = result.passed ? 0 : 1;
}
