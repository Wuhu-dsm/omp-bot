import { request } from "node:http";
import {
  type ExtensionUIRequest,
  type UiEventEnvelope,
  type UiProjectedEvent,
  type UiReconnectSnapshot,
  type UnknownOperationLedgerRecord,
  validateUiReconnectSnapshot,
} from "@omp-bot/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { EventFeed, type LoopbackHandle, listenLoopback } from "../loopback.js";

const running: LoopbackHandle[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((server) => server.close()));
});

async function fixture(
  cursors = new Map<string, number>(),
  state: (
    id: string,
  ) => Pick<UiReconnectSnapshot, "pendingUiRequests" | "pendingOutcomeUnknown"> = () => ({
    pendingUiRequests: [],
    pendingOutcomeUnknown: [],
  }),
) {
  const events = new EventFeed((id) => {
    const cursor = (cursors.get(id) ?? 0) + 1;
    cursors.set(id, cursor);
    return cursor;
  });
  const server = await listenLoopback({
    allowedOrigins: new Set(),
    execute: async () => {
      throw new Error("本测试不受理命令");
    },
    ingress: () => ({ seenClientRequestIds: new Set() }),
    snapshot: (sessionId) => ({
      sessionId,
      latestCursor: cursors.get(sessionId) ?? 0,
      isolationState: "normal",
      ...state(sessionId),
    }),
    late: () => undefined,
    events,
  });
  running.push(server);
  const headers = { Origin: server.origin, Authorization: `Bearer ${server.token}` };
  return {
    ...server,
    events,
    headers,
    get: (path: string) =>
      fetch(`${server.origin}${path}`, { headers, signal: AbortSignal.timeout(3_000) }),
  };
}

function notification(message: string): UiProjectedEvent {
  return { type: "ui_signal", signal: { type: "notify", message } };
}

async function readEvents(response: Response, count: number): Promise<UiEventEnvelope[]> {
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toContain("text/event-stream");
  const stream = response.body?.getReader();
  if (!stream) throw new Error("没有 SSE 响应流");
  const decoder = new TextDecoder();
  const events: UiEventEnvelope[] = [];
  let text = "";
  try {
    while (events.length < count) {
      const chunk = await stream.read();
      if (chunk.done) throw new Error("在读完预期事件前提前断线");
      text += decoder.decode(chunk.value, { stream: true });
      let boundary = text.indexOf("\n\n");
      while (boundary >= 0) {
        const lines = text.slice(0, boundary).split("\n");
        const data = lines.find((line) => line.startsWith("data: "));
        if (!data) throw new Error("SSE 事件缺少正文");
        const event = JSON.parse(data.slice(6)) as UiEventEnvelope;
        expect(lines[0]).toBe(`id: ${event.eventCursor}`);
        events.push(event);
        text = text.slice(boundary + 2);
        boundary = text.indexOf("\n\n");
      }
    }
    return events;
  } finally {
    await stream.cancel();
  }
}

describe("重连快照和事件", () => {
  it("为大量数据固定一份水位，完整装页并重放分页时新增的事件", async () => {
    const longMessage = "\u0001".repeat(5_800);
    const pendingUiRequests: ExtensionUIRequest[] = ["first", "second"].map((requestId) => ({
      requestId,
      sessionId: "one",
      leaseEpoch: 1,
      workerInstanceId: "one-worker",
      primitive: "confirm",
      title: "确认",
      message: longMessage,
    }));
    const summary = "🧭边界".repeat(110);
    const pendingOutcomeUnknown: UnknownOperationLedgerRecord[] = Array.from(
      { length: 180 },
      (_, index) => ({
        operationId: `operation-${index}`,
        clientRequestId: `request-${index}`,
        sessionId: "one",
        leaseEpoch: 1,
        operationKind: { type: "send_prompt", hasSideEffect: true },
        targetSummary: summary,
        status: "outcome_unknown",
        reason: "连接已断开",
        autoRetryForbidden: true,
      }),
    );
    const beforeRequests = pendingUiRequests.slice();
    const beforeOutcomes = pendingOutcomeUnknown.slice();
    const cursors = new Map([["one", 15]]);
    let snapshots = 0;
    const server = await fixture(cursors, () => {
      snapshots++;
      return { pendingUiRequests, pendingOutcomeUnknown };
    });
    const response = await server.get("/snapshot?sessionId=one");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("application/x-ndjson");
    const reader = response.body?.getReader();
    if (!reader) throw new Error("没有快照流");
    const decoder = new TextDecoder();
    const first = await reader.read();
    expect(first.done).toBe(false);
    let body = decoder.decode(first.value, { stream: true });
    pendingUiRequests.length = 0;
    pendingOutcomeUnknown.length = 0;
    const live = server.events.publish("one", notification("新事件"));
    for (;;) {
      const page = await reader.read();
      if (page.done) break;
      body += decoder.decode(page.value, { stream: true });
    }
    body += decoder.decode();
    const lines = body.trimEnd().split("\n");
    expect(lines.length).toBeGreaterThan(3);
    const pages = lines.map((line) => {
      expect(Buffer.byteLength(line)).toBeLessThanOrEqual(65_536);
      const checked = validateUiReconnectSnapshot(JSON.parse(line));
      if (!checked.ok) throw new Error(checked.error.message);
      expect(checked.value.latestCursor).toBe(15);
      return checked.value;
    });
    expect(pages.flatMap((page) => page.pendingUiRequests)).toEqual(beforeRequests);
    expect(pages.flatMap((page) => page.pendingOutcomeUnknown)).toEqual(beforeOutcomes);
    expect(snapshots).toBe(1);
    expect(await readEvents(await server.get("/events?sessionId=one&cursor=15"), 1)).toEqual([
      live,
    ]);
  });

  it("单项超预算时不把首批快照作为成功响应下发", async () => {
    const server = await fixture(new Map([["one", 24]]), () => ({
      pendingOutcomeUnknown: [],
      pendingUiRequests: ["正常", "超限"].map((requestId, index) => ({
        sessionId: "one",
        leaseEpoch: 1,
        workerInstanceId: "worker",
        requestId,
        primitive: "confirm",
        title: "确认",
        message: index === 0 ? "第一条可合法入页" : "\u0001".repeat(11_000),
      })),
    }));
    const response = await server.get("/snapshot?sessionId=one");
    expect(response.status).toBe(500);
    expect(response.headers.get("Content-Type")).toContain("application/json");
    expect(await response.json()).toMatchObject({ ok: false });
  });

  it("旧客户端只接续同会话水位，重启丢失的旧窗口明确要求重同步", async () => {
    const cursors = new Map<string, number>();
    const server = await fixture(cursors);
    const empty = await (await server.get("/snapshot?sessionId=one")).text();
    expect(empty.trimEnd().split("\n")).toHaveLength(1);
    expect(JSON.parse(empty)).toMatchObject({
      latestCursor: 0,
      pendingUiRequests: [],
      pendingOutcomeUnknown: [],
    });
    const one = server.events.publish("one", notification("第一条"));
    server.events.publish("two", notification("不能串入第一会话"));
    expect(await readEvents(await server.get("/events?sessionId=one&cursor=0"), 1)).toEqual([one]);
    const two = server.events.publish("one", notification("断线期第一条"));
    const three = server.events.publish("one", notification("断线期第二条"));
    expect(await readEvents(await server.get("/events?sessionId=one&cursor=1"), 2)).toEqual([
      two,
      three,
    ]);
    await server.close();
    const restart = await fixture(cursors);
    for (const cursor of [1, 4]) {
      const expired = await restart.get(`/events?sessionId=one&cursor=${cursor}`);
      expect(expired.status).toBe(409);
      expect(await expired.json()).toMatchObject({
        code: "lease_conflict",
        message: expect.stringContaining("快照"),
      });
    }
    const stream = await restart.get("/events?sessionId=one&cursor=3");
    const after = restart.events.publish("one", notification("重启后"));
    expect(after.eventCursor).toBe(4);
    expect(await readEvents(stream, 1)).toEqual([after]);
  });

  it("慢客户端断线而不会妨碍发布，窗口过期后以新快照重接", async () => {
    const server = await fixture();
    const receivedHeaders = Promise.withResolvers<void>();
    const closed = Promise.withResolvers<void>();
    const req = request(
      `${server.origin}/events?sessionId=one&cursor=0`,
      { headers: server.headers, signal: AbortSignal.timeout(3_000) },
      (res) => {
        res.pause();
        receivedHeaders.resolve();
        res.on("aborted", () => closed.resolve());
        res.on("error", (error: Error) => {
          if ("code" in error && error.code === "ECONNRESET") closed.resolve();
          else closed.reject(error);
        });
        // 生产者在同一次事件循环内填满发送缓冲区后，再恢复读取并观察实际断线。
        setImmediate(() => res.resume());
      },
    );
    req.on("error", (error) => {
      receivedHeaders.reject(error);
      closed.reject(error);
    });
    req.end();
    await receivedHeaders.promise;
    const big = notification("文".repeat(18_000));
    for (let index = 0; index < 50; index++) server.events.publish("one", big);
    await closed.promise;
    const expired = await server.get("/events?sessionId=one&cursor=0");
    expect(expired.status).toBe(409);
    const snapshot = JSON.parse(
      await (await server.get("/snapshot?sessionId=one")).text(),
    ) as UiReconnectSnapshot;
    expect(snapshot.latestCursor).toBe(50);
    const newStream = await server.get(`/events?sessionId=one&cursor=${snapshot.latestCursor}`);
    const event = server.events.publish("one", notification("重新连通"));
    expect(await readEvents(newStream, 1)).toEqual([event]);
  });
});
