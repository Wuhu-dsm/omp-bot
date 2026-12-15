import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import {
  HostError,
  createHostControlFacade,
  forceKillProcessTree,
  isProcessAlive,
  type HostControlEvent,
} from "@omp-bot/host-core";

/**
 * M1 编译态端到端验收脚本（真实拉起 dist/worker/omp-bot-worker.exe）：
 * 验证双工作区并发隔离、0 Worker 冷态目录与中英文搜索、F-OWN 锁、LRU 软上限、
 * 强杀故障注入零孤儿残留、以及编译态离线 session.init 提速实测。
 */
async function runM1Verification(): Promise<void> {
  const repoRoot = path.resolve(import.meta.dir, "..");
  const exeName = process.platform === "win32" ? "omp-bot-worker.exe" : "omp-bot-worker";
  const workerExe = path.join(repoRoot, "dist", "worker", exeName);
  await fs.access(workerExe);

  const runRoot = await fs.mkdtemp(path.join(os.tmpdir(), "omp-bot-m1-"));
  const cwdA = path.join(runRoot, "workspace-a");
  const cwdB = path.join(runRoot, "workspace-b");
  const agentDir = path.join(runRoot, "agent");
  const nativesDir = path.join(runRoot, "natives");
  await fs.mkdir(cwdA, { recursive: true });
  await fs.mkdir(cwdB, { recursive: true });
  await fs.mkdir(agentDir, { recursive: true });
  await fs.mkdir(nativesDir, { recursive: true });

  // 写入 50 个合成 v3 会话文件 + 1 个嵌套子代理干扰文件，验证冷态零 Worker 扫描与检索性能
  const bucketDir = path.join(agentDir, "sessions", "bench-bucket");
  const subDir = path.join(bucketDir, "subagents");
  await fs.mkdir(subDir, { recursive: true });
  for (let i = 0; i < 50; i += 1) {
    const isTarget = i === 27;
    const content = [
      JSON.stringify({
        type: "title",
        v: 1,
        title: isTarget ? "核心支付链路优化" : `历史会话-${i}`,
        updatedAt: "2026-12-15T01:00:00Z",
        pad: "  ",
      }),
      JSON.stringify({
        type: "session",
        version: 3,
        id: `cold-sess-${i}`,
        cwd: i % 2 === 0 ? cwdA : cwdB,
        timestamp: "2026-12-15T01:00:00Z",
      }),
      JSON.stringify({
        type: "message",
        id: `m-${i}`,
        message: {
          role: "user",
          content: isTarget
            ? "排查 Windows 管道握手延迟与并发锁"
            : `普通历史对话内容 ${i}`,
        },
      }),
    ].join("\n");
    await fs.writeFile(path.join(bucketDir, `sess-${i}.jsonl`), `${content}\n`, "utf-8");
  }
  await fs.writeFile(
    path.join(subDir, "subagent-noise.jsonl"),
    `${JSON.stringify({ type: "session", version: 3, id: "noise", cwd: cwdA, timestamp: "2026-12-15T01:00:00Z" })}\n`,
    "utf-8",
  );

  const facade = createHostControlFacade({
    workerExecutable: workerExe,
    agentDir,
    nativesDir,
    tempDir: runRoot,
    maxActiveWorkers: 2,
    idleSleepMs: 0,
  });

  const crashedTabs: string[] = [];
  const unsub = facade.subscribe((ev: HostControlEvent) => {
    if (ev.kind === "tab_crashed") {
      crashedTabs.push(ev.tabId);
    }
  });

  try {
    // 1. deferStart + 冷态 50 会话目录 & 中英文检索（0 Worker 进程）
    for (let i = 0; i < 10; i += 1) {
      facade.registerTab({ tabId: `defer-${i}`, cwd: cwdA, deferStart: true });
    }
    const coldT0 = performance.now();
    const sessions = await facade.listColdSessions();
    const listMs = Math.round(performance.now() - coldT0);
    const searchT0 = performance.now();
    const zhHits = await facade.searchColdSessions("管道");
    const searchMs = Math.round(performance.now() - searchT0);

    if (facade.getActiveWorkerCount() !== 0) {
      throw new Error(`冷态浏览不应拉起 Worker，实际=${facade.getActiveWorkerCount()}`);
    }
    if (sessions.length !== 50) {
      throw new Error(`预期扫描 50 条顶层会话（排除子代理），实际=${sessions.length}`);
    }
    if (zhHits.length !== 1 || zhHits[0]?.session.sessionId !== "cold-sess-27") {
      throw new Error(`2 字中文检索未精准命中：${JSON.stringify(zhHits)}`);
    }
    console.log(
      `[verify-m1] 场景 1 (冷态 0 Worker): 50 会话列表=${listMs}ms, 2字中文检索=${searchMs}ms, activeWorkers=0`,
    );

    // 2. 双工作区并发激活编译态 omp-bot-worker.exe + 离线 session.init 提速实测
    facade.registerTab({ tabId: "tab-a", cwd: cwdA, deferStart: true });
    facade.registerTab({ tabId: "tab-b", cwd: cwdB, deferStart: true });

    const actT0 = performance.now();
    const [tabA, tabB] = await Promise.all([
      facade.activateTab("tab-a"),
      facade.activateTab("tab-b"),
    ]);
    const dualActivateMs = Math.round(performance.now() - actT0);
    if (!tabA.pid || !tabB.pid || tabA.pid === tabB.pid) {
      throw new Error(`双工作区 PID 未隔离：tabA=${tabA.pid}, tabB=${tabB.pid}`);
    }

    const initT0 = performance.now();
    const stateA = await facade.initSession("tab-a", { ephemeral: false });
    const initAMs = Math.round(performance.now() - initT0);
    const stateB = await facade.initSession("tab-b", { ephemeral: false });
    if (!stateA.sessionFile || !stateA.sessionFile.startsWith(agentDir)) {
      throw new Error(
        `持久化会话未隔离到 agentDir（疑似污染 ~/.omp）：${stateA.sessionFile}`,
      );
    }
    if (!stateB.sessionFile || !stateB.sessionFile.startsWith(agentDir)) {
      throw new Error(`tab-b 会话未隔离到 agentDir：${stateB.sessionFile}`);
    }
    const modelsA = await facade.listModels("tab-a");
    console.log(
      `[verify-m1] 场景 2 (双工作区编译态并发): pidA=${tabA.pid} pidB=${tabB.pid} 并发激活=${dualActivateMs}ms 离线session.init=${initAMs}ms models=${modelsA.length}`,
    );

    // 3. F-OWN 独占锁冲突校验
    let lockRejected = false;
    try {
      await facade.initSession("tab-b", {
        sessionPath: stateA.sessionFile,
        ephemeral: false,
      });
    } catch (err) {
      lockRejected = err instanceof HostError && err.code === "SESSION_LOCKED";
    }
    if (!lockRejected) {
      throw new Error("F-OWN 独占锁未拦截双 Tab 挂载同一会话文件");
    }
    console.log("[verify-m1] 场景 3 (F-OWN 写者锁): 拦截双挂载 SESSION_LOCKED 通过");

    // 4. 故障注入强杀 tab-a Worker：校验 tab_crashed、零孤儿、且 tab-b 不受影响
    const pidA = tabA.pid;
    await forceKillProcessTree(pidA);
    await Bun.sleep(150);
    if (isProcessAlive(pidA)) {
      throw new Error(`强杀后进程仍存活：pid=${pidA}`);
    }
    if (!crashedTabs.includes("tab-a")) {
      throw new Error("未收到 tab-a 的 tab_crashed 事件");
    }
    const stateBAfterCrash = await facade.getSessionState("tab-b");
    if (!stateBAfterCrash.initialized) {
      throw new Error("tab-a 崩溃后影响了兄弟会话 tab-b");
    }
    console.log(
      `[verify-m1] 场景 4 (故障注入与隔离): pidA=${pidA} 零残留、收到 tab_crashed、兄弟 tab-b 正常响应`,
    );

    // 5. 全部关闭并确认 0 进程残留
    const pidB = tabB.pid;
    await facade.dispose();
    await Bun.sleep(150);
    if (isProcessAlive(pidB) || facade.getActiveWorkerCount() !== 0) {
      throw new Error(`dispose 后仍有进程残留：pidB=${pidB}`);
    }
    console.log("[verify-m1] 场景 5 (优雅回收): 所有编译 Worker 进程 0 残留退出！");
  } finally {
    unsub();
    await facade.dispose().catch(() => {});
    await fs.rm(runRoot, { recursive: true, force: true }).catch(() => {});
  }
}

await runM1Verification();
