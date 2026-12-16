import { describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { ContextPreviewQuery } from "@omp-bot/protocol";
import { createHostControlFacade } from "../host-facade.ts";
import { forceKillProcessTree, isProcessAlive } from "../process-tree.ts";
import { HostError, type HostControlEvent } from "../types.ts";

const MOCK_WORKER_SCRIPT = path.resolve(
  import.meta.dir,
  "mock-worker-entry.ts",
);

describe("SessionProcessPool 控制面核心能力", () => {
  it("上下文预览不唤醒冷会话，不串 Tab，也不交付新结算后的旧回执", async () => {
    const facade = createHostControlFacade({
      workerExecutable: process.execPath,
      workerPrefixArgs: [MOCK_WORKER_SCRIPT],
      idleSleepMs: 0,
    });
    const query: ContextPreviewQuery = { anchorId: "settled-甲", category: "assistant-messages", entry: 0, offset: 0 };
    try {
      facade.registerTab({ tabId: "a", cwd: os.tmpdir() });
      facade.registerTab({ tabId: "b", cwd: os.tmpdir() });
      expect(await facade.previewContext("a", query)).toBeNull();
      expect(await facade.previewContext("missing", query)).toBeNull();
      expect(facade.getActiveWorkerCount()).toBe(0);
      await facade.initSession("a", { ephemeral: true });
      await facade.sendPrompt("a", { message: "甲", startedAt: Date.now() });
      expect(await facade.previewContext("a", query)).toEqual({ text: "甲" });
      expect(await facade.previewContext("a", { ...query, offset: -1 })).toBeNull();
      expect(await facade.previewContext("a", { ...query, category: "__proto__" as ContextPreviewQuery["category"] })).toBeNull();
      expect(await facade.previewContext("a", { ...query, entry: 0.25 })).toBeNull();
      await facade.initSession("b", { ephemeral: true });
      await facade.sendPrompt("b", { message: "乙", startedAt: Date.now() });
      expect(await facade.previewContext("b", query)).toBeNull();

      const late = facade.previewContext("a", { ...query, offset: 1 });
      await facade.sendPrompt("a", { message: "丙", startedAt: Date.now() });
      expect(await late).toBeNull();
      const latest = { ...query, anchorId: "settled-丙" };
      expect(await facade.previewContext("a", latest)).toEqual({ text: "丙" });
      await facade.sleepTab("a");
      expect(await facade.previewContext("a", latest)).toBeNull();
      expect(facade.getActiveWorkerCount()).toBe(1);
      await facade.activateTab("a");
      expect(await facade.previewContext("a", latest)).toBeNull();
    } finally {
      await facade.dispose();
    }
  });

  it("握手尚未完成时退出也回收正在启动的内核", async () => {
    const facade = createHostControlFacade({
      workerExecutable: process.execPath,
      workerPrefixArgs: [MOCK_WORKER_SCRIPT],
      idleSleepMs: 0,
    });
    const tab = facade.registerTab({ cwd: os.tmpdir() });
    const starting = facade.activateTab(tab.tabId);
    const closing = facade.dispose();
    const { pid } = await starting;
    await closing;
    expect(pid).toBeGreaterThan(0);
    expect(isProcessAlive(pid!)).toBe(false);
  });

  it("应支持 deferStart、F-OWN 写者锁、F-UI-ORIGIN 回源、LRU 软上限与崩溃故障隔离", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "omp-pool-test-"));
    const cwdA = path.join(tmpRoot, "proj-a");
    const cwdB = path.join(tmpRoot, "proj-b");
    const cwdC = path.join(tmpRoot, "proj-c");
    await fs.mkdir(cwdA, { recursive: true });
    await fs.mkdir(cwdB, { recursive: true });
    await fs.mkdir(cwdC, { recursive: true });

    const sharedSessionFile = path.join(cwdA, "shared.jsonl");
    await fs.writeFile(sharedSessionFile, '{"type":"session","id":"s1"}\n', "utf-8");

    const facade = createHostControlFacade({
      workerExecutable: process.execPath,
      workerPrefixArgs: [MOCK_WORKER_SCRIPT],
      agentDir: tmpRoot,
      tempDir: tmpRoot,
      maxActiveWorkers: 2,
      idleSleepMs: 0,
    });

    const events: HostControlEvent[] = [];
    const unsub = facade.subscribe((ev) => events.push(ev));

    try {
      // 1. deferStart 懒启动：注册 3 个 Tab，活跃 Worker 数为 0
      facade.registerTab({ tabId: "t1", cwd: cwdA, deferStart: true });
      facade.registerTab({ tabId: "t2", cwd: cwdB, deferStart: true });
      facade.registerTab({ tabId: "t3", cwd: cwdC, deferStart: true });
      expect(facade.getActiveWorkerCount()).toBe(0);

      // 2. F-OWN 锁：t1 占用 sharedSessionFile，t2 重复挂载须抛 SESSION_LOCKED
      await facade.initSession("t1", { sessionPath: sharedSessionFile, ephemeral: false });
      expect(facade.getActiveWorkerCount()).toBe(1);

      let lockedErr: unknown = null;
      try {
        await facade.initSession("t2", { sessionPath: sharedSessionFile, ephemeral: false });
      } catch (err) {
        lockedErr = err;
      }
      expect(lockedErr).toBeInstanceOf(HostError);
      expect((lockedErr as HostError).code).toBe("SESSION_LOCKED");

      // 3. t2 初始化独立会话并测试 F-UI-ORIGIN 回源路由
      await facade.initSession("t2", { ephemeral: true });
      expect(facade.getActiveWorkerCount()).toBe(2);

      let capturedUiId = "";
      const unsubUi = facade.subscribe((ev) => {
        if (ev.kind === "ui_request" && ev.tabId === "t1") {
          capturedUiId = ev.requestId;
          const ok = facade.respondUi(ev.requestId, { cancelled: false, value: true });
          expect(ok).toBe(true);
        }
      });
      const uiPromptRes = await facade.sendPrompt("t1", { message: "TRIGGER_UI" });
      unsubUi();
      expect(uiPromptRes.completed).toBe(true);
      expect(capturedUiId.length).toBeGreaterThan(0);
      // 重复或过期回复应被安全丢弃
      expect(facade.respondUi(capturedUiId, { cancelled: false })).toBe(false);

      // 4. maxActiveWorkers=2 LRU 软淘汰：激活 t3 应自动休眠最久未活动的空闲 Tab（t2）
      await Bun.sleep(15);
      await facade.sendPrompt("t1", { message: "touch-t1" });
      await facade.activateTab("t3");
      expect(facade.getActiveWorkerCount()).toBe(2);
      const t2Snap = facade.listTabs().find((t) => t.tabId === "t2");
      expect(t2Snap?.status).toBe("asleep");

      // 5. 故障注入：t1 在途命令执行期间强杀 Worker，校验 WORKER_CRASHED_UNKNOWN_OUTCOME + 锁释放 + 零残留
      const t1Before = facade.listTabs().find((t) => t.tabId === "t1")!;
      const t1Pid = t1Before.pid!;
      expect(t1Pid).toBeGreaterThan(0);

      const crashErrPromise = facade
        .sendPrompt("t1", { message: "HOLD_FOREVER" })
        .then(() => null, (err) => err);
      await Bun.sleep(80);
      await forceKillProcessTree(t1Pid);

      const crashErr = await crashErrPromise;
      expect(crashErr).toBeInstanceOf(HostError);
      expect((crashErr as HostError).code).toBe("WORKER_CRASHED_UNKNOWN_OUTCOME");
      expect(isProcessAlive(t1Pid)).toBe(false);
      expect(events.some((e) => e.kind === "tab_crashed" && e.tabId === "t1")).toBe(true);

      // t1 崩溃后锁已释放，t3 可接管 sharedSessionFile 且本身未受影响
      const modelsT3 = await facade.listModels("t3");
      expect(modelsT3).toHaveLength(1);
      await facade.initSession("t3", { sessionPath: sharedSessionFile, ephemeral: false });
    } finally {
      unsub();
      await facade.dispose();
      await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("应在空闲超时后自动休眠 Tab 并在懒落盘空会话唤醒时安全重建", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "omp-idle-test-"));
    const cwd = path.join(tmpRoot, "proj");
    await fs.mkdir(cwd, { recursive: true });

    const facade = createHostControlFacade({
      workerExecutable: process.execPath,
      workerPrefixArgs: [MOCK_WORKER_SCRIPT],
      agentDir: tmpRoot,
      tempDir: tmpRoot,
      idleSleepMs: 120,
      idleCheckIntervalMs: 40,
    });

    try {
      facade.registerTab({ tabId: "idle-1", cwd, deferStart: true });
      await facade.initSession("idle-1", { ephemeral: false });
      expect(facade.getActiveWorkerCount()).toBe(1);

      await Bun.sleep(280);
      expect(facade.getActiveWorkerCount()).toBe(0);
      expect(facade.listTabs()[0]?.status).toBe("asleep");

      // 唤醒未落盘的 0 轮空会话应正常重建，不报文件不存在
      const woken = await facade.activateTab("idle-1");
      expect(woken.status).toBe("ready");
      expect(woken.runtimeEpoch).toBe(2);
    } finally {
      await facade.dispose();
      await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
    }
  });
});
