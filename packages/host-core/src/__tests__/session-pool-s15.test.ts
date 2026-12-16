import { expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { SessionJobsSummary, SessionServicesSummary } from "@omp-bot/protocol";
import { createHostControlFacade } from "../host-facade.ts";
import { isProcessAlive } from "../process-tree.ts";
import type { HostControlEvent, HostControlFacade, WorkerLaunchConfig } from "../types.ts";

const WORKER = path.join(import.meta.dir, "mock-worker-entry.ts");
const EMPTY_JOBS = { known: true, running: 0, pendingDelivery: 0 };
const EMPTY_SERVICES = { known: true, starting: 0, heldLeases: 0 };

async function scoped(
  run: (facade: HostControlFacade, cwd: string) => Promise<void>,
  mockCase = "normal", options?: Partial<WorkerLaunchConfig>,
): Promise<void> {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "omp-candidate-"));
  const facade = createHostControlFacade({ workerExecutable: process.execPath,
    workerPrefixArgs: [WORKER, "--mock-case", mockCase], agentDir: cwd, tempDir: cwd,
    requireS15: true, idleSleepMs: 0, ...options });
  try {
    await run(facade, cwd);
  } finally {
    await facade.dispose();
    await fs.rm(cwd, { recursive: true, force: true });
  }
}

function nextEvent(facade: HostControlFacade, matches: (event: HostControlEvent) => boolean): Promise<HostControlEvent> {
  const { promise, resolve } = Promise.withResolvers<HostControlEvent>();
  const unsub = facade.subscribe((event) => {
    if (matches(event)) {
      unsub();
      resolve(event);
    }
  });
  return promise;
}

function notice(facade: HostControlFacade, message: string): Promise<HostControlEvent> {
  return nextEvent(facade, (ev) => ev.kind === "session_event" && ev.event.type === "notice" && ev.event.message === message);
}

async function changeSummaries(
  facade: HostControlFacade, jobs: SessionJobsSummary, services: SessionServicesSummary,
): Promise<void> {
  await facade.sendPrompt("a", { message: `SUMMARY:${JSON.stringify([jobs, services])}` });
}

it.each([
  ["wrong-protocol", "协议版本"], ["wrong-runtime", "运行纪元"], ["wrong-header", "运行纪元"],
  ["wrong-sdk", "SDK 版本"], ["missing-capability", "缺少必需命令"],
])("候选握手拒绝不完整或不匹配的 Worker：%s", async (mockCase, reason) => {
  await scoped(async (host, cwd) => {
    const tab = host.registerTab({ cwd });
    await expect(host.activateTab(tab.tabId)).rejects.toMatchObject({
      code: "VERSION_MISMATCH", message: expect.stringContaining(reason),
    });
    expect(host.listTabs()[0]?.status).toBe("crashed");
    expect(host.getActiveWorkerCount()).toBe(0);
  }, mockCase);
});

it("热目录失效不等待本轮的工具答复，也不启动冷会话", async () => {
  await scoped(async (host, cwd) => {
    host.registerTab({ tabId: "cold", cwd });
    host.registerTab({ tabId: "a", cwd });
    await host.initSession("a", {});
    expect((await host.listModels("a"))[0].id).toBe("mock-1");
    const asking = nextEvent(host, event => event.kind === "ui_request");
    const main = host.sendPrompt("a", { message: "TRIGGER_UI" });
    const ui = await asking;
    await host.invalidateModels();
    const count = host.getActiveWorkerCount();
    const models = await host.listModels("a");
    const answered = ui.kind === "ui_request" && host.respondUi(ui.requestId, { cancelled: false });
    expect(count).toBe(1);
    expect(models[0].id).toBe("mock-2");
    expect(answered).toBe(true);
    expect((await main).completed).toBe(true);
  });
});

it("插件变更保留未交付轮次并在工作区内回收旧进程，仅以最新授权恢复", async () => {
  await scoped(async (host, cwd) => {
    const oldPlugin = path.join(cwd, "retired-provider.ts");
    const latestPlugin = path.join(cwd, "new-provider.ts");
    const other = path.join(cwd, "other");
    await fs.mkdir(other);
    for (const [tabId, workspace] of [["a", cwd], ["outside", other], ["cold", cwd]]) {
      host.registerTab({ tabId, cwd: workspace });
    }
    await host.initSession("a", { ephemeral: false, trustedProviders: [oldPlugin] });
    await host.initSession("outside", { ephemeral: false, trustedProviders: [oldPlugin] });
    const oldEpoch = host.listTabs().find(tab => tab.tabId === "a")?.runtimeEpoch;
    const asking = nextEvent(host, event => event.kind === "ui_request" && event.tabId === "a");
    const main = host.sendPrompt("a", { message: "TRIGGER_UI" });
    const ui = await asking;
    await host.invalidateModels(cwd, []);
    await host.invalidateModels(cwd, [latestPlugin]);
    expect(host.getActiveWorkerCount()).toBe(2);
    await expect(host.sendPrompt("a", { message: "不向旧插件发送新请求" })).rejects.toMatchObject({ code: "TAB_BUSY" });
    expect((await host.listModels("outside")).some(model => model.provider === "retired-provider")).toBe(true);
    expect(ui.kind === "ui_request" && host.respondUi(ui.requestId, { cancelled: false })).toBe(true);
    expect((await main).completed).toBe(true);
    const models = await host.listModels("a");
    expect(models.map(model => model.provider)).toEqual(["mock", "new-provider"]);
    expect(host.listTabs().find(tab => tab.tabId === "a")?.runtimeEpoch).toBe((oldEpoch ?? 0) + 1);
    expect(host.listTabs().find(tab => tab.tabId === "cold")).toMatchObject({ status: "asleep", runtimeEpoch: 0 });
    await host.initSession("cold", { ephemeral: false, trustedProviders: [oldPlugin] });
    expect((await host.listModels("cold")).map(model => model.provider)).toEqual(["mock", "new-provider"]);
  });
});

it("桌面要求子代理时拒绝仅支持 S1.5 的内核", async () => {
  await scoped(async (host, cwd) => {
    host.registerTab({ tabId: "a", cwd });
    await expect(host.activateTab("a")).rejects.toMatchObject({
      code: "VERSION_MISMATCH", message: expect.stringContaining("session.control_subagent"),
    });
    expect(host.getActiveWorkerCount()).toBe(0);
  }, "legacy", { requireS2: true });
});

it("子代理控制不激活冷会话、不过期回源，撤销后不允许答复，同轮其他请求仍可答复", async () => {
  await scoped(async (host, cwd) => {
    const stop = { action: "stop", turnId: "current", agentId: "target" } as const;
    host.registerTab({ tabId: "a", cwd });
    expect(await host.controlSubagent("a", 0, stop)).toBe(false);
    expect(host.getActiveWorkerCount()).toBe(0);
    await host.initSession("a", {});
    const epoch = host.listTabs()[0].runtimeEpoch;
    expect(await host.controlSubagent("a", epoch, stop)).toBe(false);
    const asking = nextEvent(host, event => event.kind === "ui_request" && event.requestId === "sibling");
    const main = host.sendPrompt("a", { message: "CHILDREN" });
    await asking;
    expect(await host.controlSubagent("a", epoch + 1, stop)).toBe(false);
    expect(await host.controlSubagent("a", epoch, { ...stop, turnId: "old" })).toBe(false);
    expect(await host.controlSubagent("a", epoch, stop)).toBe(true);
    expect(host.respondUi("target", { cancelled: false, value: true })).toBe(false);
    expect(host.respondUi("sibling", { cancelled: true })).toBe(true);
    expect((await main).completed).toBe(true);
    expect(await host.controlSubagent("a", epoch, stop)).toBe(false);
  }, "children", { requireS2: true, requireS15: false });
});

it("电脑操作由主进程显式开启；关停在初始化、运行与冷唤醒后均生效", async () => {
  await scoped(async (host, cwd) => {
    for (const tabId of ["a", "b", "cold"]) host.registerTab({ tabId, cwd });
    const computer = async (id: string) => (await host.getSessionCapabilities(id)).capabilities.some(c => c.name === "computer");
    const on = { enabled: true, takeover: "refuse" } as const;
    const off = { ...on, enabled: false };
    await host.initSession("a", { computer: on });
    expect(await computer("a")).toBe(false);
    await host.setComputer(on);
    expect(await computer("a")).toBe(true);
    expect(host.getActiveWorkerCount()).toBe(1);
    const started = notice(host, "init-started");
    const opening = host.initSession("b", { modelId: "gated-init" });
    await started;
    await host.setComputer(off);
    await fs.writeFile(path.join(cwd, "init.release"), "");
    await opening;
    expect(await computer("b")).toBe(false);
    expect(await computer("a")).toBe(false);
    await host.setComputer(on);
    await host.sleepTab("a");
    await host.setComputer(off);
    expect(host.getActiveWorkerCount()).toBe(1);
    await host.activateTab("a");
    expect(await computer("a")).toBe(false);
  }, "children", { requireS2: true });
});

it("服务目录不唤醒冷会话，过期纪元和已停止实例不能再停止当前服务", async () => {
  await scoped(async (host, cwd) => {
    host.registerTab({ tabId: "a", cwd });
    expect(await host.listProjectServices("a", 0)).toEqual({ status: "inactive", items: [] });
    expect(host.getActiveWorkerCount()).toBe(0);
    await host.initSession("a", {});
    const epoch = host.listTabs()[0].runtimeEpoch;
    const { items: [unit] } = await host.listProjectServices("a", epoch);
    expect(unit).toMatchObject({ project: cwd, name: "监听构建", leases: 2 });
    expect(await host.listProjectServices("a", epoch - 1)).toMatchObject({ status: "inactive" });
    expect(await host.stopProjectService("a", epoch - 1, unit)).toEqual({ outcome: "inactive" });
    expect(await host.stopProjectService("a", epoch, { ...unit, leases: 1 })).toEqual({ outcome: "changed" });
    expect(await host.stopProjectService("a", epoch, unit)).toEqual({ outcome: "stopped" });
    expect(await host.stopProjectService("a", epoch, unit)).toEqual({ outcome: "changed" });
  }, "children", { requireS2: true });
});

it("旧内核仍能普通发送，但改发不能静默变成追加", async () => {
  await scoped(async (host, cwd) => {
    host.registerTab({ tabId: "a", cwd });
    await host.initSession("a", { ephemeral: false });
    const deltas: string[] = [];
    host.subscribe(ev => {
      if (ev.kind === "session_event" && ev.event.delta) deltas.push(ev.event.delta);
    });
    await expect(host.sendPrompt("a", { message: "替换", editTarget: "user-1" }))
      .rejects.toMatchObject({ code: "VERSION_MISMATCH", message: expect.stringContaining("不支持编辑") });
    await host.sendPrompt("a", { message: "普通发送" });
    expect(deltas).toEqual(["echo:普通发送"]);
  });
});

it("候选 Worker 未建会话但确认无作业和服务时可以休眠", async () => {
  await scoped(async (host, cwd) => {
    const tab = host.registerTab({ cwd });
    const active = await host.activateTab(tab.tabId);
    expect((await host.getSessionState(tab.tabId)).initialized).toBe(false);
    await host.sleepTab(tab.tabId);
    expect(host.listTabs()[0]?.status).toBe("asleep");
    expect(isProcessAlive(active.pid!)).toBe(false);
  }, "empty-known");
});

it("默认 M1 不对混配候选 Worker 使用无条件休眠", async () => {
  await scoped(async (host, cwd) => {
    host.registerTab({ tabId: "a", cwd });
    await host.initSession("a", { ephemeral: false });
    const pid = host.listTabs()[0]?.pid;
    await expect(host.sleepTab("a")).rejects.toMatchObject({ code: "TAB_BUSY" });
    expect(host.listTabs()[0]?.pid).toBe(pid);
  }, "candidate-without-flag", { requireS15: false });
});

it("未知、在途交付、服务租约及迟到帧均不能放行休眠或 LRU 淘汰", async () => {
  await scoped(async (host, cwd) => {
    host.registerTab({ tabId: "a", cwd });
    await host.activateTab("a");
    await expect(host.sleepTab("a")).rejects.toMatchObject({ message: expect.stringContaining("jobs_unknown") });
    expect((await host.listSessionJobs("a")).status).toBe("uninitialized");
    const activeAfterInit = nextEvent(host, (ev) => ev.kind === "session_event" && ev.event.jobs?.running === 1);
    await host.initSession("a", { ephemeral: false, modelId: "active-after-init" });
    await activeAfterInit;
    await expect(host.sleepTab("a")).rejects.toMatchObject({ message: expect.stringContaining("running_jobs") });
    await changeSummaries(host, { ...EMPTY_JOBS, pendingDelivery: 1 }, EMPTY_SERVICES);
    await expect(host.sleepTab("a")).rejects.toMatchObject({ message: expect.stringContaining("pending_delivery") });
    await changeSummaries(host, EMPTY_JOBS, { ...EMPTY_SERVICES, starting: 1 });
    await expect(host.sleepTab("a")).rejects.toMatchObject({ message: expect.stringContaining("services_starting") });
    await changeSummaries(host, EMPTY_JOBS, { ...EMPTY_SERVICES, heldLeases: 1 });
    const pid = host.listTabs()[0]!.pid;
    host.registerTab({ tabId: "b", cwd });
    await host.initSession("b", { ephemeral: false });
    expect(host.getActiveWorkerCount()).toBe(2);
    expect(host.listTabs()[0]?.pid).toBe(pid);
    await expect(host.sleepTab("a")).rejects.toMatchObject({ message: expect.stringContaining("services_held") });
    await changeSummaries(host, EMPTY_JOBS, EMPTY_SERVICES);
    await host.sleepTab("a");
    expect(host.listTabs()[0]?.status).toBe("asleep");
    expect(isProcessAlive(pid!)).toBe(false);
  }, "normal", { maxActiveWorkers: 1 });
});

it("LRU 首选在 Worker 判忙后，继续尝试下一候选", async () => {
  await scoped(async (host, cwd) => {
    host.registerTab({ tabId: "a", cwd });
    host.registerTab({ tabId: "b", cwd });
    host.registerTab({ tabId: "c", cwd });
    await host.initSession("a", { ephemeral: false });
    await host.sendPrompt("a", { message: "SLEEP:busy" });
    await host.initSession("b", { ephemeral: false });
    const adjudicating = notice(host, "sleep-started");
    const activating = host.activateTab("c");
    await adjudicating;
    await Bun.write(path.join(cwd, "sleep.release"), "");
    await activating;
    expect(host.listTabs().map(({ status }) => status)).toEqual(["ready", "asleep", "ready"]);
  }, "normal", { maxActiveWorkers: 2 });
});

it.each(["busy", "gated-exit"])("休眠裁决期间的新消息只派发一次：%s", async (mode) => {
  await scoped(async (host, cwd) => {
    const sessionPath = path.join(cwd, "owned.jsonl");
    await Bun.write(sessionPath, "session fixture");
    host.registerTab({ tabId: "a", cwd, sessionPath });
    await host.initSession("a", { sessionPath, ephemeral: false });
    await host.sendPrompt("a", { message: `SLEEP:${mode}` });
    const old = host.listTabs()[0]!;
    const added: number[] = [];
    const unsub = host.subscribe((ev) => {
      if (ev.kind === "session_event" && ev.event.delta === "echo:new-message") added.push(ev.runtimeEpoch);
    });
    try {
      const adjudicating = notice(host, "sleep-started");
      const sleeping = host.sleepTab("a").then(() => null, (err: unknown) => err);
      await adjudicating;
      const prompting = host.sendPrompt("a", { message: "new-message" });
      expect(added).toEqual([]);
      expect(() => host.registerTab({ cwd, sessionPath })).toThrow(expect.objectContaining({ code: "SESSION_LOCKED" }));
      const accepted = mode === "gated-exit" ? notice(host, "sleep-accepted") : null;
      await Bun.write(path.join(cwd, "sleep.release"), "");
      if (accepted) {
        await accepted;
        expect(host.listTabs()[0]?.pid).toBe(old.pid);
        expect(() => host.registerTab({ cwd, sessionPath })).toThrow(expect.objectContaining({ code: "SESSION_LOCKED" }));
        expect(added).toEqual([]);
        await Bun.write(path.join(cwd, "exit.release"), "");
        expect(await sleeping).toBeNull();
      } else {
        expect(await sleeping).toMatchObject({ code: "TAB_BUSY", message: expect.stringContaining("artifact_cleanup") });
      }
      expect(await prompting).toEqual({ completed: true });
      expect(added).toEqual([accepted ? old.runtimeEpoch + 1 : old.runtimeEpoch]);
      expect(isProcessAlive(old.pid!)).toBe(!accepted);
    } finally {
      unsub();
    }
  });
});

it("更换会话保留旧写者锁至提交，旧实例、越界所有者与旧作业代次均无法操作", async () => {
  await scoped(async (host, cwd) => {
    const oldPath = path.join(cwd, "old.jsonl");
    const newPath = path.join(cwd, "new.jsonl");
    host.registerTab({ tabId: "a", cwd });
    const old = await host.initSession("a", { sessionPath: oldPath });
    const epoch = host.listTabs()[0]!.runtimeEpoch;
    const oldRef = { ...(await host.listSessionJobs("a")).running[0]!.ref, tabId: "a", runtimeEpoch: epoch };
    const locked = expect.objectContaining({ code: "SESSION_LOCKED" });
    const initializing = notice(host, "init-started");
    const updated = host.initSession("a", { sessionPath: newPath, modelId: "gated-init" });
    await initializing;
    expect(() => host.registerTab({ cwd, sessionPath: oldPath })).toThrow(locked);
    expect(() => host.registerTab({ cwd, sessionPath: newPath })).toThrow(locked);
    await Bun.write(path.join(cwd, "init.release"), "");
    const current = await updated;
    host.registerTab({ tabId: "b", cwd, sessionPath: oldPath });
    await host.initSession("b", { sessionPath: oldPath });
    expect(current.sessionId).toBe(old.sessionId);
    expect((await host.inspectSessionJob(oldRef)).status).toBe("not_found");
    const ref = { ...oldRef, sessionInstanceId: current.sessionInstanceId! };
    expect((await host.inspectSessionJob(ref)).status).toBe("ok");
    expect((await host.inspectSessionJob({ ...ref, tabId: "b" })).status).toBe("not_found");
    expect((await host.cancelSessionJob({ ...ref, ownerId: "unowned" })).outcome).toBe("not_found");
    expect((await host.cancelSessionJob({ ...ref, generation: ref.generation + 1 })).outcome).toBe("not_found");
    expect((await host.cancelSessionJob(ref)).outcome).toBe("cancel_requested");
    expect((await host.cancelSessionJob(ref)).outcome).toBe("already_settled");
    await host.sleepTab("a");
    expect((await host.inspectSessionJob(ref)).status).toBe("inactive");
    await host.activateTab("a");
    expect((await host.cancelSessionJob(ref)).outcome).toBe("not_found");
  });
});

it("休眠候选断连按受理状态裁决，不重放，写者锁随进程退出释放", async () => {
  await scoped(async (host, cwd) => {
    const sessionPath = path.join(cwd, "owned.jsonl");
    host.registerTab({ tabId: "a", cwd, sessionPath });
    await host.initSession("a", { sessionPath });
    const pid = host.listTabs()[0]!.pid!;
    await host.sendPrompt("a", { message: "SLEEP:disconnect" });
    const started = notice(host, "sleep-started");
    const reaped = nextEvent(host, (ev) => ev.kind === "tab_status" && ev.tab.status === "crashed" && ev.tab.pid === null);
    const sleeping = host.sleepTab("a").then(() => null, (err: unknown) => err);
    await started;
    await Bun.write(path.join(cwd, "sleep.release"), "");
    expect(await sleeping).toMatchObject({ code: "WORKER_CRASHED_UNKNOWN_OUTCOME" });
    await reaped;
    expect(isProcessAlive(pid)).toBe(false);
    expect(host.getActiveWorkerCount()).toBe(0);
    host.registerTab({ tabId: "b", cwd, sessionPath });
  });
});

it.each([
  ["cancel-disconnect", "WORKER_CRASHED_UNKNOWN_OUTCOME"],
  ["cancel-before-accept", "WORKER_DISCONNECTED"],
])("取消命令断连按受理状态裁决且不重放：%s", async (mode, code) => {
  await scoped(async (host, cwd) => {
    host.registerTab({ tabId: "a", cwd });
    await host.initSession("a", { ephemeral: false });
    const ref = { ...(await host.listSessionJobs("a")).running[0]!.ref, tabId: "a", runtimeEpoch: 1 };
    await host.sendPrompt("a", { message: `SLEEP:${mode}` });
    const error = await host.cancelSessionJob(ref).then(() => null, (err: unknown) => err);
    expect(error).toMatchObject({ code });
    expect((await host.cancelSessionJob(ref)).outcome).toBe("inactive");
    expect(host.listTabs()[0]?.runtimeEpoch).toBe(1);
  });
});

it("解除服务租约后重新计时，诊断和作业查询不延长驻留", async () => {
  await scoped(async (host, cwd) => {
    host.registerTab({ tabId: "a", cwd });
    await host.initSession("a", { ephemeral: false });
    await changeSummaries(host, EMPTY_JOBS, { ...EMPTY_SERVICES, heldLeases: 1 });
    const pid = host.listTabs()[0]!.pid!;
    // 此用例跨过实际宿主巡检阈值；释放时机由隔离 Worker 事件同步。
    await Bun.sleep(175);
    expect(isProcessAlive(pid)).toBe(true);
    const released = nextEvent(host, (ev) => ev.kind === "session_event" && ev.event.services?.heldLeases === 0);
    const asleep = nextEvent(host, (ev) => ev.kind === "tab_status" && ev.tab.status === "asleep");
    await Bun.write(path.join(cwd, "service.release"), "");
    await released;
    const releaseTime = host.listTabs()[0]!.lastActiveAt;
    expect((await host.getSessionCapabilities("a")).status).toBe("ready");
    expect((await host.listSessionJobs("a")).status).toBe("ready");
    expect((await host.getSessionState("a")).initialized).toBe(true);
    expect(host.listTabs()[0]?.lastActiveAt).toBe(releaseTime);
    await asleep;
    expect(Date.now() - releaseTime).toBeGreaterThanOrEqual(120);
    expect(isProcessAlive(pid)).toBe(false);
  }, "async-release", { idleSleepMs: 120, idleCheckIntervalMs: 20 });
});
