import type {
  DesktopBridge,
  DesktopHistory,
  DesktopList,
  DesktopNotice,
  DesktopRequest,
  DesktopResult,
  DesktopSnapshot,
  ExtensionUIRequest,
  UiEventEnvelope,
  WorkerLifecycleSnapshot,
} from "@omp-bot/contracts";
import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkbenchConnection } from "../connection.js";
import { historyMessages, historyOptions } from "../read-models.js";

const active: WorkerLifecycleSnapshot = {
  state: "hot",
  exitConfirmed: false,
  lockReleased: false,
  isolationState: "normal",
  pinReasons: [],
};
const list: DesktopList = {
  project: { cwd: "/isolated", branch: null, worktrees: [] },
  sessions: [],
  activeWorkers: 1,
  maxActiveWorkers: 3,
};

function snapshot(
  sessionId: string,
  latestCursor: number,
  pendingUiRequests: readonly ExtensionUIRequest[] = [],
): DesktopSnapshot {
  return {
    sessionId,
    latestCursor,
    isolationState: "normal",
    pendingUiRequests,
    pendingOutcomeUnknown: [],
    worker: active,
    running: true,
  };
}

function event(
  sessionId: string,
  eventCursor: number,
  payload: UiEventEnvelope["payload"],
): UiEventEnvelope {
  return { sessionId, eventCursor, payload, emittedAt: "2026-06-01T00:00:00.000Z" };
}

const frames = new Map<number, FrameRequestCallback>();
let nextFrame = 0;
const stops: (() => void)[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  const prefs = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => prefs.get(key) ?? null,
      setItem: (key: string, value: string) => prefs.set(key, value),
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => {
    frames.set(++nextFrame, frame);
    return nextFrame;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
});

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  frames.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("历史续读锚点变更后从首页重新取得游标，只合并新链上的正文", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let changed = false;
  const bridge: DesktopBridge = {
    subscribe: () => () => {},
    async request<R extends DesktopRequest>(request: R): Promise<DesktopResult<R>> {
      if (request.type !== "history") throw new Error("只能读取历史");
      const revision = changed ? "新" : "旧";
      if (request.after && request.after !== revision) throw new Error("历史锚点已改变");
      const page: DesktopHistory = {
        messages: [{ role: "user", messageId: "问题", text: request.after ? "正文" : revision }],
        next: request.after ? null : revision,
      };
      return page as DesktopResult<R>;
    },
  };
  const reader = new InfiniteQueryObserver(client, historyOptions(bridge, "甲", 1));
  try {
    await reader.refetch();
    changed = true;
    expect((await reader.fetchNextPage()).isFetchNextPageError).toBe(true);
    const renewed = await reader.refetch();
    expect(renewed.data?.pages[0]?.next).toBe("新");
    const result = await reader.fetchNextPage();
    expect(historyMessages(result.data?.pages ?? [])).toEqual([
      { role: "user", messageId: "问题", text: "新正文" },
    ]);
  } finally {
    reader.destroy();
    client.clear();
  }
});

function renderFrame(): void {
  const ready = [...frames.values()];
  frames.clear();
  for (const frame of ready) frame(0);
}

function setup() {
  const calls: DesktopRequest[] = [];
  const reads: { id: string; resolve: (value: DesktopSnapshot) => void }[] = [];
  let listener: (notice: DesktopNotice) => void;
  const bridge: DesktopBridge = {
    subscribe: (next) => {
      listener = next;
      return () => {};
    },
    request: <R extends DesktopRequest>(request: R): Promise<DesktopResult<R>> => {
      calls.push(request);
      if (request.type === "snapshot") {
        if (!listener) throw new Error("未先订阅");
        const received = Promise.withResolvers<DesktopSnapshot>();
        reads.push({ id: request.sessionId, resolve: received.resolve });
        return received.promise as Promise<DesktopResult<R>>;
      }
      if (request.type === "list") return Promise.resolve(list as DesktopResult<R>);
      if (request.type === "command") {
        return Promise.resolve({ conflicts: [] } as unknown as DesktopResult<R>);
      }
      throw new Error("测试接到意外宿主调用");
    },
  };
  const connection = new WorkbenchConnection(bridge, new QueryClient());
  stops.push(connection.start());
  return { connection, calls, reads, emit: (notice: DesktopNotice) => listener(notice) };
}

function view(connection: WorkbenchConnection, id: string) {
  return connection.store.getState().views.get(id);
}

describe("工作台按会话恢复事件", () => {
  it("快照返回前缓存撤回，防止已撤回卡短暂现身；重复帧不会重复加入记录", async () => {
    const { connection, emit, reads } = setup();
    const pending = connection.open("甲");
    const request: ExtensionUIRequest = {
      sessionId: "甲",
      workerInstanceId: "内核甲",
      leaseEpoch: 1,
      requestId: "问甲",
      primitive: "confirm",
      title: "确认",
      message: "是否继续？",
    };
    const cancelled = event("甲", 9, {
      type: "ui_cancel",
      cancel: {
        sessionId: "甲",
        workerInstanceId: "内核甲",
        leaseEpoch: 1,
        requestId: "问甲",
        reason: "请求已撤回",
      },
    });
    emit(cancelled);
    emit(cancelled);
    const readyPending: number[] = [];
    connection.store.subscribe((state) => {
      const current = state.views.get("甲");
      if (current?.phase === "ready") readyPending.push(current.pending.size);
    });
    renderFrame();
    reads[0]?.resolve(snapshot("甲", 8, [request]));
    await pending;
    expect(readyPending).toEqual([0]);
    expect(view(connection, "甲")?.events.map((item) => item.eventCursor)).toEqual([9]);
  });

  it("后台请求和草稿不劫持会话；只有通知点击定位并重查，旧快照不覆盖选择", async () => {
    const { connection, emit, reads } = setup();
    connection.select("甲");
    const opening = connection.open("甲");
    connection.edit("甲", { editorText: "自己的草稿" });
    const confirm: ExtensionUIRequest = {
      sessionId: "乙",
      workerInstanceId: "内核乙",
      leaseEpoch: 1,
      requestId: "问乙",
      primitive: "confirm",
      title: "确认",
      message: "等待中",
    };
    emit(event("乙", 1, { type: "ui_request", request: confirm }));
    emit(
      event("乙", 2, {
        type: "ui_signal",
        signal: { type: "setEditorText", text: "后台草稿", revision: 2 },
      }),
    );
    renderFrame();
    expect(connection.store.getState().selected).toBe("甲");
    expect(view(connection, "甲")?.mirror.editorText).toBe("自己的草稿");
    expect(view(connection, "乙")?.mirror.editorText).toBe("后台草稿");
    emit({ type: "focus", sessionId: "乙" });
    const focused = connection.open("乙");
    reads[1]?.resolve(snapshot("乙", 2, [confirm]));
    await focused;
    reads[0]?.resolve(snapshot("甲", 0));
    await opening;
    expect(connection.store.getState().selected).toBe("乙");
    expect(view(connection, "乙")?.pending.get("问乙")).toEqual(confirm);
  });

  it("内核异常退出后冷读重建，不保留假装正在运行的工具或清除未知账本", async () => {
    const { connection, reads, emit } = setup();
    connection.select("甲");
    const original = connection.open("甲");
    reads[0]?.resolve(snapshot("甲", 0));
    await original;
    connection.edit("甲", { editorText: "未发送的草稿" });
    emit(
      event("甲", 1, {
        type: "session_event",
        event: { type: "tool_execution_start", toolCallId: "写入号", toolName: "workspace_write" },
      }),
    );
    renderFrame();

    const record = {
      sessionId: "甲",
      operationId: "写入意图",
      clientRequestId: "原命令",
      leaseEpoch: 1,
      operationKind: { type: "file_write", hasSideEffect: true },
      targetSummary: "说明.txt",
      status: "outcome_unknown",
      autoRetryForbidden: true,
      reason: "进程失联",
    } as const;
    const exited: WorkerLifecycleSnapshot = {
      ...active,
      state: "cold",
      exitConfirmed: true,
      lockReleased: true,
    };
    emit(event("甲", 2, { type: "worker_state", snapshot: { ...active, state: "draining" } }));
    emit(event("甲", 3, { type: "operation_ledger", record }));
    emit(event("甲", 4, { type: "worker_state", snapshot: exited }));
    renderFrame();
    expect(view(connection, "甲")?.phase).toBe("loading");

    reads[1]?.resolve({
      ...snapshot("甲", 4),
      worker: exited,
      running: false,
      pendingOutcomeUnknown: [record],
    });
    await connection.open("甲");
    const recovered = view(connection, "甲");
    expect(recovered?.epoch).toBe(2);
    expect(recovered?.events).toEqual([]);
    expect(recovered?.unknown.get(record.operationId)).toEqual(record);
    expect(recovered?.mirror.editorText).toBe("未发送的草稿");
  });

  it("缺口使当前卡失效，失联后只读重连且不重发任何提示", async () => {
    const { connection, reads, emit, calls } = setup();
    connection.select("甲");
    const original = connection.open("甲");
    reads[0]?.resolve(snapshot("甲", 3));
    await original;
    emit(event("甲", 5, { type: "session_event", event: { type: "agent_end" } }));
    renderFrame();
    expect(view(connection, "甲")?.phase).toBe("loading");
    expect(reads.map((read) => read.id)).toEqual(["甲", "甲"]);
    emit({ type: "disconnected" });
    reads[1]?.resolve(snapshot("甲", 5));
    await vi.advanceTimersByTimeAsync(250);
    expect(reads.map((read) => read.id)).toEqual(["甲", "甲", "甲"]);
    reads[2]?.resolve(snapshot("甲", 6));
    await connection.open("甲");
    expect(view(connection, "甲")?.cursor).toBe(6);
    expect(
      calls.every(
        (request) =>
          request.type === "snapshot" ||
          request.type === "list" ||
          (request.type === "command" && request.envelope.command.type === "sync_ui_state"),
      ),
    ).toBe(true);
  });
});
