import { describe, expect, it } from "bun:test";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import {
  DESKTOP_POLICY_VERSION,
  FrameDecoder,
  M2_S15_REQUIRED_CAPABILITIES,
  PROMPT_EDIT_CAPABILITY,
  PROTOCOL_VERSION,
  encodeFrame,
  type DecodedFrame,
  type RequestBody,
  type SessionStateSnapshot,
} from "@omp-bot/protocol";
import { EditResultUnknown, type SdkSessionController } from "../adapter/sdk-types.ts";
import { WorkerDispatcher } from "../bridge/dispatcher.ts";
import { WorkerPipeServer } from "../bridge/pipe-server.ts";
import { consumeOneTimeToken, verifyOneTimeToken } from "../bridge/token-auth.ts";

/** 用于测试桥接层的模拟会话控制器。 */
function createMockController(): SdkSessionController {
  let state: SessionStateSnapshot = {
    initialized: false,
    sessionId: null,
    sessionFile: null,
    provider: null,
    modelId: null,
    isStreaming: false,
    eventCount: 0,
  };
  return {
    async initSession(params) {
      state = {
        ...state,
        initialized: true,
        sessionId: "mock-session-1",
        provider: params.provider ?? "mock",
        modelId: params.modelId ?? "mock-model",
      };
      return state;
    },
    async prompt() { return true; },
    async abort() { return false; },
    async controlSubagent() { return false; },
    async setComputer() {},
    async listProjectServices() { return { status: "inactive", items: [] }; },
    async stopProjectService() { return { outcome: "inactive" }; },
    async readProjectServiceLogs() { return { status: "inactive" }; },
    terminalWrite() { return false; },
    terminalResize() { return false; },
    terminalKill() { return false; },
    async cloneBranch() { return { sessionPath: "mock-branch.jsonl", sessionId: "mock-branch-1", title: "分支" }; },
    async planEnter() { return { status: "planning" }; },
    async planExit() { return { status: "inactive" }; },
    async planUpdateDraft() { return { planFilePath: "local://PLAN.md", bytes: 0 }; },
    async planReviewResolve() { return { accepted: false, plan: { status: "inactive" }, dispatched: false }; },
    async planSave() { return { savedPath: "PLAN.md", bytes: 0 }; },
    async preciseToggle() { return { enabled: false }; },
    async goalAction() { return { status: "inactive", turns: 0, tokensUsed: 0 }; },
    pauseSet() { return { paused: false }; },
    scheduleList() { return { items: [] }; },
    async scheduleAdd(params) { const item = { id: 1, text: params.text, dueAt: Date.now() + 60_000, createdAt: Date.now() }; return { item, snapshot: { items: [item] } }; },
    scheduleCancel() { return { cancelled: 0, snapshot: { items: [] } }; },
    async scheduleRunNow() { return { fired: false, snapshot: { items: [] } }; },
    getState() {
      return state;
    },
    async listModels() {
      return [];
    },
    invalidateModels() {},
    async reloadAdvisors() { return null; },
    previewContext: () => null,
    getCapabilities() {
      return {
        status: state.initialized ? "ready" : "uninitialized",
        sessionId: state.sessionId,
        sessionInstanceId: state.initialized ? "mock-si-1" : null,
        policyVersion: DESKTOP_POLICY_VERSION,
        ompVersion: "19.6.1",
        provider: state.provider,
        modelId: state.modelId,
        capabilities: [],
        denials: [],
      };
    },
    listJobs() {
      return {
        status: state.initialized ? "ready" : "uninitialized",
        sessionInstanceId: state.initialized ? "mock-si-1" : null,
        running: [],
        recent: [],
        summary: { known: state.initialized, running: 0, pendingDelivery: 0 },
      };
    },
    async inspectJob() {
      return { status: state.initialized ? "not_found" : "uninitialized" };
    },
    cancelJob() {
      return { outcome: state.initialized ? "not_found" : "uninitialized" };
    },
    async trySleepIfIdle() {
      return { outcome: "sleeping" };
    },
    async dispose() {},
  };
}

describe("Worker 桥接与鉴权单元验证", () => {
  it("应一次性读取并删除令牌文件且恒定时间校验通过", async () => {
    const tmpFile = path.join(os.tmpdir(), `omp-m0-tok-${crypto.randomUUID()}.txt`);
    await fs.writeFile(tmpFile, "tok-abc-123\n", "utf-8");

    const loaded = await consumeOneTimeToken(tmpFile);
    expect(loaded).toBe("tok-abc-123");
    expect(verifyOneTimeToken(loaded, "tok-abc-123")).toBe(true);
    expect(verifyOneTimeToken(loaded, "tok-wrong")).toBe(false);
    await expect(fs.access(tmpFile)).rejects.toThrow();
  });

  it("有待答问卷时仍可预览已结算内容、停止本轮，迟到回复不会答到下一题", async () => {
    const asked = Promise.withResolvers<string>();
    const preview = Promise.withResolvers<unknown>();
    const completed = Promise.withResolvers<unknown>();
    const revoked: unknown[] = [];
    const api: WorkerDispatcher = new WorkerDispatcher({
      controller: {
        ...createMockController(),
        async prompt() {
          const result = await api.requestUi({ method: "form" });
          return !result.cancelled;
        },
        async abort() { return true; },
        previewContext: query => query?.anchorId === "settled" ? { text: "上一轮" } : null,
      },
      sendFrame(kind, body, extra) {
        if (kind === "ui_request") asked.resolve(extra!.requestId!);
        if (kind === "result" && extra?.requestId === "preview") preview.resolve(body);
        if (kind === "event") revoked.push(body);
        if (kind === "result" && extra?.requestId === "prompt") {
          completed.resolve(body);
        }
      },
      onShutdown: async () => {},
    });
    api.handleRequest("prompt", { command: "session.prompt", params: { message: "开始" } });
    const id = await asked.promise;
    api.handleRequest("preview", { command: "session.context_preview", params: {
      anchorId: "settled", category: "assistant-messages", entry: 0, offset: 0,
    } });
    expect(await preview.promise).toMatchObject({ ok: true, data: { text: "上一轮" } });
    api.handleRequest("stop", { command: "session.abort" });
    api.handleUiResponse(id, { cancelled: false, value: { answers: [["接受"]] } });
    expect(await completed.promise).toMatchObject({ ok: true, data: { completed: false } });
    expect(revoked).toContainEqual({ type: "ui_cancelled", requestId: id });
  });

  it("模型失效在当前轮等待答复期间即生效，下一轮使用新版本", async () => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const results = new Map<string, (body: unknown) => void>();
    const revisions: number[] = [];
    let revision = 0;
    const dispatcher = new WorkerDispatcher({
      controller: {
        ...createMockController(),
        invalidateModels() { revision++; },
        async prompt(params) {
          revisions.push(revision);
          if (params.message === "首轮") {
            started.resolve();
            await release.promise;
          }
          return true;
        },
      },
      sendFrame(kind, body, options) {
        if (kind === "result") results.get(options!.requestId!)?.(body);
      },
      onShutdown: async () => {},
    });
    const submit = (id: string, body: RequestBody) => {
      const result = Promise.withResolvers<unknown>();
      results.set(id, result.resolve);
      dispatcher.handleRequest(id, body);
      return result.promise;
    };

    const first = submit("first", { command: "session.prompt", params: { message: "首轮" } });
    await started.promise;
    expect(await submit("refresh", { command: "session.invalidate_models" })).toMatchObject({ ok: true });
    const next = submit("next", { command: "session.prompt", params: { message: "下一轮" } });
    expect(revisions).toEqual([0]);
    release.resolve();
    const completion = { ok: true, data: { completed: true } };
    await expect(first).resolves.toMatchObject(completion);
    await expect(next).resolves.toMatchObject(completion);
    expect(revisions).toEqual([0, 1]);
  });

  it("单个子代理停止时撤销它的提问，同级的待答交互仍可提交", async () => {
    const ids: string[] = [];
    const events: unknown[] = [];
    const api = new WorkerDispatcher({
      controller: createMockController(),
      sendFrame(kind, body, extra) {
        if (kind === "ui_request") ids.push(extra!.requestId!);
        if (kind === "event") events.push(body);
      },
      onShutdown: async () => {},
    });
    const a = new AbortController();
    const question = (agentId: string, signal?: AbortSignal) => api.requestUi({
      method: "confirm", meta: { subagent: { agentId, name: "代码审查", turnId: "round" } },
    }, signal);
    const first = question("a", a.signal);
    const second = question("b");
    a.abort();
    api.handleUiResponse(ids[0], { cancelled: false, value: true });
    api.handleUiResponse(ids[1], { cancelled: false, value: false });
    expect(await first).toEqual({ cancelled: true });
    expect(await second).toEqual({ cancelled: false, value: false });
    expect(events).toEqual([{ type: "ui_cancelled", requestId: ids[0] }]);
  });

  it("等待主轮时可定向发送和停止，拒绝多余字段，不取消父轮", async () => {
    const active = Promise.withResolvers<void>();
    const release = Promise.withResolvers<boolean>();
    const pending = new Map<string, (body: unknown) => void>();
    const accepted: unknown[] = [];
    const api = new WorkerDispatcher({
      controller: {
        ...createMockController(),
        async prompt() { active.resolve(); return release.promise; },
        async controlSubagent(cmd) { accepted.push(cmd); return cmd.agentId === "a"; },
      },
      sendFrame(kind, body, extra) {
        if (kind === "result") pending.get(extra!.requestId!)?.(body);
      },
      onShutdown: async () => {},
    });
    const invoke = (id: string, params: Record<string, unknown>) => {
      const gate = Promise.withResolvers<unknown>();
      pending.set(id, gate.resolve);
      api.handleRequest(id, { command: id === "main" ? "session.prompt" : "session.control_subagent", params });
      return gate.promise;
    };
    const primary = invoke("main", { message: "启动" });
    await active.promise;
    const target = { agentId: "a", turnId: "t", action: "stop" };
    const send = { ...target, action: "send", text: "只给目标" };
    try {
      expect(await invoke("send", send)).toMatchObject({ ok: true, data: true });
      expect(await invoke("bad", { ...target, tool: "write" })).toMatchObject({ ok: true, data: false });
      expect(await invoke("stop", target)).toMatchObject({ ok: true, data: true });
      expect(accepted).toEqual([send, target]);
    } finally {
      release.resolve(true);
      await primary;
    }
  }, 1200);

  it("拒绝缺失、非法和混合定时取消目标，单项不会清空列表", async () => {
    let items = [3, 4].map(id => ({ id, text: `任务 ${id}`, dueAt: 10_000, createdAt: 1 }));
    let cancelCalls = 0;
    let reply: (body: unknown) => void;
    const api = new WorkerDispatcher({
      controller: {
        ...createMockController(),
        scheduleCancel(params) {
          cancelCalls++;
          const before = items.length;
          items = params.all ? [] : items.filter(item => item.id !== params.id);
          return { cancelled: before - items.length, snapshot: { items } };
        },
      },
      sendFrame(kind, body) { if (kind === "result") reply(body); },
      onShutdown: async () => {},
    });
    const cancel = (params?: Record<string, unknown>) => {
      const { promise, resolve } = Promise.withResolvers<unknown>();
      reply = resolve;
      api.handleRequest("cancel", { command: "session.schedule_cancel", params });
      return promise;
    };

    for (const params of [
      undefined, {}, { id: "3" }, { id: 0 }, { id: -3 }, { id: 3.5 },
      { id: Number.MAX_SAFE_INTEGER + 1 }, { all: false }, { all: 1 },
      { id: 3, all: true }, { id: 3, all: false }, { id: 3, all: undefined },
      { all: true, id: null }, { all: true, extra: 1 },
    ]) {
      expect(await cancel(params)).toMatchObject({ ok: false, errorCode: "COMMAND_FAILED" });
    }
    expect(cancelCalls).toBe(0);

    expect(await cancel({ id: 3 })).toMatchObject({
      ok: true, data: { cancelled: 1, snapshot: { items: [{ id: 4 }] } },
    });
    expect(await cancel({ all: true })).toMatchObject({
      ok: true, data: { cancelled: 1, snapshot: { items: [] } },
    });
  });

  it("即刻拒绝排队改发，且未知落盘不按普通失败回执", async () => {
    const previous = Promise.withResolvers<void>();
    const done = Promise.withResolvers<void>();
    const uncertain = Promise.withResolvers<unknown>();
    const replies = new Map<string, unknown>();
    const api = new WorkerDispatcher({
      controller: {
        ...createMockController(),
        async prompt(params) {
          if (params.editTarget) throw new EditResultUnknown();
          await previous.promise;
          return true;
        },
      },
      sendFrame(kind, body, extra) {
        if (kind !== "result" || !extra?.requestId) return;
        replies.set(extra.requestId, body);
        if (extra.requestId === "previous") done.resolve();
        if (extra.requestId === "unknown") uncertain.resolve(body);
      },
      onShutdown: async () => {},
    });
    api.handleRequest("previous", { command: "session.prompt", params: { message: "运行" } });
    api.handleRequest("busy", { command: "session.prompt", params: { message: "改发", editTarget: "id" } });
    api.handleRequest("invalid", { command: "session.prompt", params: { message: "改发", editTarget: "id", streamingBehavior: "steer" } });
    expect(replies.get("busy")).toMatchObject({ ok: false, errorCode: "TAB_BUSY" });
    expect(replies.get("invalid")).toMatchObject({ ok: false, errorCode: "COMMAND_FAILED" });
    previous.resolve();
    await done.promise;
    api.handleRequest("unknown", { command: "session.prompt", params: { message: "改发", editTarget: "id" } });
    expect(await uncertain.promise).toMatchObject({ ok: false, errorCode: "EDIT_RESULT_UNKNOWN" });
  });

  it("应在 Named Pipe / UDS 上完成握手与两阶段命令回执", async () => {
    const id = crypto.randomBytes(6).toString("hex");
    // macOS 的默认 TMPDIR 可能使地址超出 Unix 套接字长度限制。
    const pipePath =
      process.platform === "win32"
        ? `\\\\.\\pipe\\omp-bot-test-${id}`
        : path.join("/tmp", `omp-bt-${id}.sock`);
    const token = crypto.randomBytes(16).toString("hex");

    let dispatcher: WorkerDispatcher | null = null;
    const server = new WorkerPipeServer({
      pipePath,
      expectedToken: token,
      runtimeEpoch: 1,
      ompVersion: "19.6.1-test",
      cwd: process.cwd(),
      nativeInfo: { loaded: true, nativesDir: null, detail: "mock" },
      onRequest: (reqId, body) => dispatcher?.handleRequest(reqId, body),
      onUiResponse: (reqId, body) => dispatcher?.handleUiResponse(reqId, body),
      onDisconnect: () => {},
    });
    dispatcher = new WorkerDispatcher({
      controller: createMockController(),
      sendFrame: (kind, body, extra) => server.sendFrame(kind, body, extra),
      onShutdown: async () => {
        await server.close();
      },
    });

    await server.start();
    const received: DecodedFrame[] = [];

    await new Promise<void>((resolve, reject) => {
      const socket = net.createConnection(pipePath, () => {
        socket.write(
          encodeFrame(
            { kind: "hello", timestamp: Date.now() },
            { token, clientName: "unit-test", protocolVersion: PROTOCOL_VERSION },
          ),
        );
      });

      const decoder = new FrameDecoder();
      socket.on("data", (chunk: Buffer) => {
        const frames = decoder.push(
          new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
        );
        for (const frame of frames) {
          received.push(frame);
          if (frame.header.kind === "hello_ack") {
            socket.write(
              encodeFrame(
                { kind: "request", requestId: "req-ping", timestamp: Date.now() },
                { command: "ping" },
              ),
            );
          }
          if (frame.header.kind === "result" && frame.header.requestId === "req-ping") {
            socket.end();
            resolve();
          }
        }
      });
      socket.on("error", reject);
    }).finally(() => server.close());
    expect(received[0]?.body).toMatchObject({ capabilities: expect.arrayContaining([
      "session.context_preview", "session.list_jobs", "runtime.sleep_if_idle", PROMPT_EDIT_CAPABILITY,
    ]) });
    expect(received.map((f) => f.header.kind)).toEqual([
      "hello_ack",
      "accepted",
      "result",
    ]);
  });

  it("旧纪元不能请求停机，已受理的初始化和待答交互均阻止条件休眠", async () => {
    const results = new Map<string, unknown>();
    let shutdownCount = 0;
    const initialized = Promise.withResolvers<void>();
    const api = new WorkerDispatcher({
      runtimeEpoch: 4,
      controller: createMockController(),
      sendFrame(kind, body, extra) {
        if (kind !== "result" || !extra?.requestId) return;
        results.set(extra.requestId, body);
        if (extra.requestId === "init") initialized.resolve();
      },
      onShutdown: async () => { shutdownCount++; },
    });
    api.handleRequest("stale", { command: "runtime.sleep_if_idle", params: { expectedRuntimeEpoch: 3 } });
    expect(results.get("stale")).toMatchObject({ ok: false, errorCode: "STALE_EPOCH" });
    api.handleRequest("init", { command: "session.init", params: {} });
    api.handleRequest("queued", { command: "runtime.sleep_if_idle", params: { expectedRuntimeEpoch: 4 } });
    expect(results.get("queued")).toMatchObject({ data: { outcome: "busy", reasons: ["pending_command"] } });
    await initialized.promise;
    const pending = api.requestUi({ method: "confirm", title: "是否继续？" });
    api.handleRequest("pending", { command: "runtime.sleep_if_idle" });
    expect(results.get("pending")).toMatchObject({ data: { outcome: "busy", reasons: ["pending_ui"] } });
    expect(shutdownCount).toBe(0);
    api.cancelAllPendingUi();
    expect(await pending).toMatchObject({ cancelled: true });
    api.handleRequest("sleep", { command: "runtime.sleep_if_idle", params: { expectedRuntimeEpoch: 4 } });
    await Promise.resolve();
    expect(results.get("sleep")).toMatchObject({ ok: true, data: { outcome: "sleeping" } });
    expect(shutdownCount).toBe(1);
    api.handleRequest("late", { command: "session.init", params: {} });
    expect(results.get("late")).toMatchObject({ ok: false, errorCode: "WORKER_SHUTTING_DOWN" });
  });

  it("电脑策略不能用未知接管方式开启，撤销不被活动请求阻塞", async () => {
    const hold = Promise.withResolvers<void>();
    const states: boolean[] = [];
    const results = new Map<string, unknown>();
    const answered = Promise.withResolvers<void>();
    const api = new WorkerDispatcher({
      controller: { ...createMockController(), prompt: async () => { await hold.promise; return true; },
        setComputer: async value => { states.push(value.enabled); } },
      sendFrame(kind, body, extra) {
        if (kind === "result" && extra?.requestId) results.set(extra.requestId, body);
        if (results.has("on") && results.has("off")) answered.resolve();
      },
      onShutdown: async () => {},
    });
    api.handleRequest("p", { command: "session.prompt", params: { message: "在途" } });
    api.handleRequest("on", { command: "session.set_computer", params: { enabled: true, takeover: "unsafe" } });
    api.handleRequest("off", { command: "session.set_computer", params: { enabled: false, takeover: "refuse" } });
    try {
      await answered.promise;
      expect(results.get("on")).toMatchObject({ ok: false, errorCode: "COMMAND_FAILED" });
      expect(results.get("off")).toMatchObject({ ok: true });
      expect(states).toEqual([false]);
      expect(results.has("p")).toBe(false);
    } finally { hold.resolve(); }
  });

  it("能力查询、作业列表与条件休眠不排在长 prompt 后，且 busy 不触发停机", async () => {
    const promptHold = Promise.withResolvers<void>();
    const results = new Map<string, any>();
    let shutdownCount = 0;
    const api = new WorkerDispatcher({
      controller: {
        ...createMockController(),
        async prompt() {
          await promptHold.promise;
          return true;
        },
        async trySleepIfIdle() {
          return {
            outcome: "busy",
            reasons: ["streaming", "running_jobs"],
            jobs: { known: true, running: 1, pendingDelivery: 0 },
          };
        },
      },
      sendFrame(kind, body, extra) {
        if (kind === "result" && extra?.requestId) results.set(extra.requestId, body);
      },
      onShutdown: async () => {
        shutdownCount += 1;
      },
    });

    api.handleRequest("p1", { command: "session.prompt", params: { message: "长任务" } });
    api.handleRequest("c1", { command: "session.get_capabilities" });
    api.handleRequest("j1", { command: "session.list_jobs", params: { recentLimit: 5 } });
    api.handleRequest("services", { command: "session.list_services" });
    api.handleRequest("stop", { command: "session.stop_service", params: { item: { name: "不能按名称停止" } } });
    api.handleRequest("s1", { command: "runtime.sleep_if_idle" });
    await Bun.sleep(20);

    expect(results.get("p1")).toBeUndefined();
    expect(results.get("c1")).toMatchObject({ ok: true, data: { status: "uninitialized", policyVersion: DESKTOP_POLICY_VERSION } });
    expect(results.get("j1")).toMatchObject({ ok: true, data: { status: "uninitialized", running: [], recent: [] } });
    expect(results.get("services")).toMatchObject({ ok: true, data: { status: "inactive", items: [] } });
    expect(results.get("stop")).toMatchObject({ ok: false, errorCode: "COMMAND_FAILED" });
    expect(results.get("s1")).toMatchObject({ ok: true, data: { outcome: "busy", reasons: ["pending_command"] } });
    expect(shutdownCount).toBe(0);
    expect(M2_S15_REQUIRED_CAPABILITIES).toContain("runtime.sleep_if_idle");

    promptHold.resolve();
    await Bun.sleep(20);
    expect(results.get("p1")).toMatchObject({ ok: true, data: { completed: true } });
    api.handleRequest("s2", { command: "runtime.sleep_if_idle" });
    await Promise.resolve();
    expect(results.get("s2")).toMatchObject({ ok: true, data: { outcome: "busy", reasons: ["streaming", "running_jobs"] } });
    expect(shutdownCount).toBe(0);
  });

  it("单帧超过 16 MiB 时应降级发回受控错误或提示而不抛未捕获异常", async () => {
    const pipePath = process.platform === "win32"
      ? `\\\\.\\pipe\\omp-bot-oversize-${crypto.randomBytes(4).toString("hex")}`
      : path.join(os.tmpdir(), `omp-oversize-${crypto.randomBytes(4).toString("hex")}.sock`);
    const token = "oversize-token-123";
    const server = new WorkerPipeServer({
      pipePath,
      expectedToken: token,
      runtimeEpoch: 1,
      ompVersion: "19.7.1",
      cwd: process.cwd(),
      nativeInfo: { loaded: true, nativesDir: null, detail: "mock" },
      onRequest: () => {},
      onUiResponse: () => {},
      onDisconnect: () => {},
      handshakeTimeoutMs: 0,
    });
    await server.start();
    const decoder = new FrameDecoder();
    const received: DecodedFrame[] = [];
    const gotThree = Promise.withResolvers<void>();
    const socket = net.createConnection(pipePath);
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once("connect", resolve);
        socket.once("error", reject);
      });
      socket.on("data", (chunk: Buffer) => {
        received.push(...decoder.push(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)));
        if (received.length >= 3) gotThree.resolve();
      });
      socket.write(encodeFrame({ kind: "hello", timestamp: Date.now() }, {
        token, clientName: "oversize-test", protocolVersion: PROTOCOL_VERSION,
      }));
      await Bun.sleep(30);
      const huge = "A".repeat(17 * 1024 * 1024);
      expect(() => server.sendFrame("event", { type: "tool_end", payload: { text: huge } }, { seq: 1 })).not.toThrow();
      expect(() => server.sendFrame("result", { command: "session.prompt", ok: true, data: huge }, { requestId: "r-big" })).not.toThrow();
      await gotThree.promise;
      expect(received[1]?.header.kind).toBe("event");
      expect(received[1]?.body).toMatchObject({ type: "notice" });
      expect(received[2]?.header.kind).toBe("result");
      expect(received[2]?.body).toMatchObject({ command: "session.prompt", ok: false, errorCode: "FRAME_TOO_LARGE" });
    } finally {
      socket.destroy();
      await server.close();
    }
  });
});
