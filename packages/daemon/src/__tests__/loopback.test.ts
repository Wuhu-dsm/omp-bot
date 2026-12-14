import { request } from "node:http";
import type {
  ExtensionUIResponse,
  OperationOutcomePayload,
  UiCommandEnvelope,
} from "@omp-bot/contracts";
import { afterEach, describe, expect, it } from "vitest";
import {
  EventFeed,
  type LoopbackHandle,
  type LoopbackOptions,
  listenLoopback,
} from "../loopback.js";
import { PendingUi } from "../pending-ui.js";

const origin = "https://gui.example.test";
const identity = { sessionId: "one", leaseEpoch: 4, workerInstanceId: "active-worker" };
const command = {
  clientRequestId: "client",
  sessionId: "one",
  command: { type: "abort" },
} as const;
const running: LoopbackHandle[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((server) => server.close()));
});

async function fixture(overrides: Partial<LoopbackOptions> = {}) {
  const seen = new Set<string>();
  const accepted: UiCommandEnvelope[] = [];
  const server = await listenLoopback({
    allowedOrigins: new Set([origin]),
    ingress: () => ({ seenClientRequestIds: seen }),
    execute: async (value) => {
      seen.add(value.clientRequestId);
      accepted.push(value);
    },
    snapshot: (sessionId) => ({
      sessionId,
      latestCursor: 0,
      isolationState: "normal",
      pendingOutcomeUnknown: [],
      pendingUiRequests: [],
    }),
    late: () => undefined,
    events: new EventFeed(() => 1),
    ...overrides,
  });
  running.push(server);
  const headers = { Origin: origin, Authorization: `Bearer ${server.token}` };
  return {
    ...server,
    accepted,
    headers,
    post: (value: unknown) =>
      fetch(`${server.origin}/commands`, { method: "POST", headers, body: JSON.stringify(value) }),
  };
}

async function raw(
  url: string,
  method: string,
  headers: readonly string[],
  chunks: readonly (string | Buffer)[] = [],
) {
  const { promise, resolve, reject } = Promise.withResolvers<{
    status: number | undefined;
    body: string;
    continued: boolean;
  }>();
  let continued = false;
  const req = request(url, { method, headers: [...headers] }, (res) => {
    res.setEncoding("utf8");
    let body = "";
    res.on("data", (part: string) => {
      body += part;
    });
    res.on("end", () => resolve({ status: res.statusCode, body, continued }));
    res.on("error", reject);
  });
  req.on("continue", () => {
    continued = true;
  });
  req.on("error", reject);
  for (const chunk of chunks) req.write(chunk);
  req.end();
  return promise;
}

describe("回环 HTTP 入口", () => {
  it("拒绝错误 Host、非精确 Origin、重复头及未认证的 Expect 请求", async () => {
    const server = await fixture();
    const url = `${server.origin}/commands`;
    const host = new URL(url).host;
    const base = ["Host", host, "Origin", origin, "Authorization", server.headers.Authorization];
    expect((await raw(url, "POST", ["Host", "localhost", ...base.slice(2)])).status).toBe(403);
    expect(
      (await raw(url, "POST", [...base.slice(0, 3), `${origin}.invalid`, ...base.slice(4)])).status,
    ).toBe(403);
    expect(
      (await raw(url, "POST", [...base, "aUtHoRiZaTiOn", server.headers.Authorization])).status,
    ).toBe(401);
    expect((await raw(url, "POST", [...base, "Origin", origin])).status).toBe(403);
    expect((await raw(url, "POST", [...base, "X-Flag", "a", "x-flag", "b"])).status).toBe(400);
    const rejected = await raw(url, "POST", [
      ...base.slice(0, 4),
      "Expect",
      "100-continue",
      "Content-Length",
      "64000",
    ]);
    expect(rejected).toMatchObject({ status: 401, continued: false });
    expect(server.accepted).toEqual([]);
    const authorized = await fetch(url, {
      method: "POST",
      headers: { ...server.headers, Origin: server.origin },
      body: JSON.stringify(command),
    });
    expect(authorized.status).toBe(200);
  });

  it("仅给允许的来源提供预检，实际请求仍需携带令牌", async () => {
    const server = await fixture();
    const url = `${server.origin}/snapshot?sessionId=one`;
    const headers = {
      Origin: origin,
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "authorization",
    };
    const preflight = await fetch(url, { method: "OPTIONS", headers });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe(origin);
    expect(
      (
        await fetch(url, {
          method: "OPTIONS",
          headers: { ...headers, Origin: "https://evil.example.test" },
        })
      ).status,
    ).toBe(403);
    expect((await fetch(url, { headers: { Origin: origin } })).status).toBe(401);
  });

  it("按实际原始字节限制正文，拒绝非 UTF-8 和控制面专用操作", async () => {
    const server = await fixture();
    const url = `${server.origin}/commands`;
    const headers = [
      "Host",
      new URL(url).host,
      "Origin",
      origin,
      "Authorization",
      server.headers.Authorization,
    ];
    const chunked = await raw(url, "POST", headers, [" ".repeat(32_768), " ".repeat(32_769)]);
    expect(chunked.status).toBe(413);
    expect(JSON.parse(chunked.body)).toMatchObject({ code: "invalid_payload" });
    const declared = await raw(url, "POST", [
      ...headers,
      "Expect",
      "100-continue",
      "Content-Length",
      "65537",
    ]);
    expect(declared).toMatchObject({ status: 413, continued: false });
    const invalidUtf8 = Buffer.from(
      JSON.stringify({ ...command, command: { type: "send_prompt", text: "替" } }),
    );
    invalidUtf8[invalidUtf8.indexOf(Buffer.from("替"))] = 0xff;
    expect((await raw(url, "POST", headers, [invalidUtf8])).status).toBe(400);
    for (const privileged of [
      { type: "deliver_scheduled_prompt", text: "绕过", scheduledPromptId: "42", deliveryEpoch: 1 },
      { type: "schedule_mutation", command: { type: "add_schedule", text: "绕过", dueAt: 1 } },
      { type: "initialize", session: { sessionId: "one" } },
    ]) {
      expect((await server.post({ ...command, command: privileged })).status).toBe(400);
    }
    const maximum = `${" ".repeat(65_536 - Buffer.byteLength(JSON.stringify(command)))}${JSON.stringify(command)}`;
    expect((await raw(url, "POST", headers, [maximum])).status).toBe(200);
    expect(server.accepted).toEqual([command]);
  });

  it("不会在同时到达的重复命令等待首个异步受理时重新执行", async () => {
    const seen = new Set<string>();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const server = await fixture({
      ingress: () => ({ seenClientRequestIds: seen }),
      execute: async ({ clientRequestId }) => {
        seen.add(clientRequestId);
        entered.resolve();
        await release.promise;
      },
    });
    const first = server.post(command);
    try {
      await entered.promise;
      const second = await server.post(command);
      expect(second.status).toBe(409);
      expect(await second.json()).toMatchObject({
        code: "duplicate_client_request",
        clientRequestId: "client",
        retryable: false,
      });
    } finally {
      release.resolve();
    }
    expect((await first).status).toBe(200);
  });

  it("审批按同会话原请求和开放范围校验，撤销规范化为拒绝且只能消费一次", async () => {
    const pending = new PendingUi();
    pending.accept({
      ...identity,
      direction: "worker_to_daemon",
      seq: 1,
      type: "extension_ui_request",
      request: {
        ...identity,
        requestId: "approval",
        primitive: "approve",
        prompt: { full: "审批说明", compact: "审批" },
      },
    });
    const received: ExtensionUIResponse[] = [];
    const server = await fixture({
      ingress: (id, _requestId, value) => ({
        seenClientRequestIds: new Set(),
        ...(value.type === "respond_ui" ? pending.context(id, value.requestId) : {}),
      }),
      execute: async ({ sessionId, command: value }) => {
        if (value.type !== "respond_ui") throw new Error("不是交互响应");
        pending.consume(sessionId, value.response);
        received.push(value.response);
      },
    });
    const response = { ...identity, requestId: "approval", primitive: "approve" } as const;
    const submit = (value: object, sessionId = "one") =>
      server.post({
        ...command,
        sessionId,
        command: { type: "respond_ui", requestId: "approval", response: value },
      });
    expect(
      (await submit({ ...response, result: { kind: "submit", answer: "session" } })).status,
    ).toBe(403);
    expect(
      (await submit({ ...response, sessionId: "two", result: { kind: "cancelled" } }, "two"))
        .status,
    ).toBe(409);
    expect(
      (await submit({ ...response, workerInstanceId: "old", result: { kind: "cancelled" } }))
        .status,
    ).toBe(409);
    expect((await submit({ ...response, result: { kind: "cancelled" } })).status).toBe(200);
    expect(received).toEqual([{ ...response, result: { kind: "submit", answer: "deny" } }]);
    expect((await submit({ ...response, result: { kind: "submit", answer: "once" } })).status).toBe(
      409,
    );
  });

  it("只公开同会话操作的匹配回执，不接受客户端声明终态", async () => {
    const receipt: OperationOutcomePayload = {
      sessionId: "one",
      operationId: "unknown",
      leaseEpoch: 4,
      status: "completed",
    };
    const server = await fixture({ late: () => ({ ...receipt, ignoredPrivateField: "私有路径" }) });
    const get = (query: string) =>
      fetch(`${server.origin}/receipt?${query}`, { headers: server.headers });
    expect(await (await get("sessionId=one&operationId=unknown")).json()).toEqual(receipt);
    const wrongSession = await get("sessionId=two&operationId=unknown");
    const wrongOperation = await get("sessionId=one&operationId=missing");
    expect([wrongSession.status, wrongOperation.status]).toEqual([404, 404]);
    expect(await wrongSession.json()).toEqual(await wrongOperation.json());
    expect((await get("sessionId=one&operationId=unknown&status=failed")).status).toBe(400);
    expect((await get("sessionId=one&sessionId=two&operationId=unknown")).status).toBe(400);
    const noProof = await server.post({
      ...command,
      command: {
        type: "reconcile_outcome",
        operationId: "unknown",
        decision: "accept_receipt",
        receiptSummary: "声称已完成",
      },
    });
    expect(noProof.status).toBe(409);
    expect(await noProof.json()).toMatchObject({ code: "outcome_unknown_blocked" });
  });

  it("映射控制面错误但不泄露异常消息或令牌", async () => {
    const server = await fixture({
      execute: async () => {
        throw Object.assign(new Error("私有目录和认证信息"), {
          code: "lease_conflict",
          retryable: true,
        });
      },
    });
    const response = await server.post(command);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      ok: false,
      code: "lease_conflict",
      clientRequestId: "client",
      message: "本地服务繁忙，请稍后重试",
      retryable: true,
    });
  });
});
