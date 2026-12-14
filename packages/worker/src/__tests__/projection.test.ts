import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { linkSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectedSessionEvent, SessionLeaseHeader } from "@omp-bot/contracts";
import {
  measureJsonUtf8Bytes,
  validateUiEventEnvelope,
  validateWorkerToDaemonFrame,
} from "@omp-bot/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createProjection, readArtifact, writeArtifact } from "../projection.js";
import { createSandbox, managedBun } from "./managed-bun.js";

const header = {
  direction: "worker_to_daemon",
  sessionId: "会话-🙂",
  leaseEpoch: 1,
  workerInstanceId: "w",
  seq: 0,
} as const satisfies SessionLeaseHeader;

const tool = { toolCallId: "t1", toolName: "read" } as const;

function wrap(event: ProjectedSessionEvent, lease = header) {
  const payload = { type: "session_event", event } as const;
  return {
    worker: { ...lease, ...payload },
    ui: {
      sessionId: lease.sessionId,
      eventCursor: Number.MAX_SAFE_INTEGER,
      emittedAt: "2026-02-01T00:00:00.000Z",
      payload,
    },
  };
}

function budget(event: ProjectedSessionEvent, bytes: number) {
  const { worker, ui } = wrap(event);
  expect(validateWorkerToDaemonFrame(worker).ok).toBe(true);
  expect(validateUiEventEnvelope(ui).ok).toBe(true);
  expect(measureJsonUtf8Bytes(worker)).toBeLessThanOrEqual(bytes);
  expect(measureJsonUtf8Bytes(ui)).toBeLessThanOrEqual(bytes);
}

let sandbox: ReturnType<typeof createSandbox>;
let artifactDir: string;
beforeEach(() => {
  sandbox = createSandbox();
  artifactDir = join(sandbox.cwd, "artifacts");
  mkdirSync(artifactDir);
});
afterEach(() => sandbox.cleanup());

it("在受管 Bun 中保全同一工具的双 30 MiB 工件，并继续发送终态", () => {
  const { cwd, env, args } = sandbox;
  const result = execFileSync(
    managedBun(),
    [...args, join(import.meta.dirname, "projection-bun.ts"), artifactDir, JSON.stringify(header)],
    {
      cwd,
      env,
      encoding: "utf8",
      timeout: 15_000,
    },
  );
  const {
    events,
    maxFrame,
    initialRss,
    projectedRss,
    verifiedRss,
  }: {
    events: ProjectedSessionEvent[];
    maxFrame: number;
    initialRss: number;
    projectedRss: number;
    verifiedRss: number;
  } = JSON.parse(result);
  expect(maxFrame).toBeLessThanOrEqual(4096);
  console.info("双通道投影（字节）", { maxFrame, initialRss, projectedRss, verifiedRss });
  expect(events.map((event) => event.type)).toEqual(["tool_execution_end", "agent_end"]);
  const [end, agent] = events;
  if (end?.type !== "tool_execution_end" || agent?.type !== "agent_end")
    throw new Error("缺少原生终态");
  expect(end.artifacts?.map((ref) => ref.channel)).toEqual(["content", "details"]);
  budget(end, 4_096);
  budget(agent, 65_536);
});

it("用受管 SDK 的累计索引计量，清空当前窗口不清零已发生的会话消费", () => {
  const { cwd, env, args } = sandbox;
  execFileSync(managedBun(), [...args, join(import.meta.dirname, "projection-context-bun.ts")], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 15_000,
  });
});

it("详情外置后将 40,037 B 残余正文也外置；控制字符和代理对不能挤爆整帧", () => {
  const project = createProjection(artifactDir);
  const content = "z".repeat(40_037);
  const details = '🙂\x00\\\n"汉'.repeat(9_000);
  const event = project(
    { type: "tool_execution_end", ...tool, result: { content, details }, isError: false },
    header,
  );
  if (event?.type !== "tool_execution_end" || !event.artifacts) throw new Error("缺少工具工件");
  expect(event.result).toBeUndefined();
  expect(event.isError).toBe(false);
  for (const ref of event.artifacts) {
    const original = ref.channel === "content" ? content : details;
    const bytes = readArtifact(artifactDir, ref);
    expect(Buffer.from(bytes).toString()).toBe(original);
    expect(ref.sha256).toBe(createHash("sha256").update(original).digest("hex"));
    expect(ref.byteLength).toBe(Buffer.byteLength(original));
    expect(ref.truncated).toBe(true);
    expect(original.startsWith(ref.previewText)).toBe(true);
    expect(ref.previewText).not.toMatch(/[\uD800-\uDBFF]$/u);
  }
  budget(event, 4_096);
  expect(measureJsonUtf8Bytes(wrap(event).ui)).toBeGreaterThan(4_000);
});

it("以更大的 UI 信封触发外置，不误判仅租约帧刚好可传的参数", () => {
  const project = createProjection(artifactDir);
  const bare = { type: "tool_execution_start", ...tool, args: "" } as const;
  const length = 65_536 - measureJsonUtf8Bytes(wrap(bare).worker);
  const text = "b".repeat(length);
  const candidate = wrap({ ...bare, args: text });
  expect(validateWorkerToDaemonFrame(candidate.worker).ok).toBe(true);
  expect(validateUiEventEnvelope(candidate.ui).ok).toBe(false);
  const event = project({ ...bare, args: text }, header);
  if (event?.type !== "tool_execution_start" || !event.argsRef) throw new Error("缺少参数工件");
  budget(event, 65_536);
  expect(Buffer.from(readArtifact(artifactDir, event.argsRef)).toString()).toBe(text);
});

it("单独预算工具更新参数与流式数据，保留可内联的小结果", () => {
  const project = createProjection(artifactDir);
  const args = { query: "汉".repeat(25_000) };
  const partialResult = {
    content: [{ type: "text", text: "进度" }],
    details: { count: 1, optional: undefined },
  };
  const update = project({ type: "tool_execution_update", ...tool, args, partialResult }, header);
  if (update?.type !== "tool_execution_update" || !update.argsRef) throw new Error("缺少参数工件");
  expect(update.partialResult).toEqual({ content: partialResult.content, details: { count: 1 } });
  expect(JSON.parse(Buffer.from(readArtifact(artifactDir, update.argsRef)).toString())).toEqual(
    args,
  );
  const stream = project({ type: "tool_stream_update", ...tool, update: args.query }, header);
  if (stream?.type !== "tool_stream_update" || !stream.payloadRef)
    throw new Error("缺少工具增量工件");
  expect(Buffer.from(readArtifact(artifactDir, stream.payloadRef)).toString()).toBe(args.query);
  budget(update, 65_536);
  budget(stream, 65_536);
});

it("增量不读取 partial，快照之间保持消息标识，图片落盘为原始字节", () => {
  const project = createProjection(artifactDir);
  const message = { role: "assistant", content: [] };
  const start = project({ type: "message_start", message }, header);
  if (start?.type !== "message_start" || !start.message) throw new Error("缺少消息开始");
  const text = "\x00🙂".repeat(8_000);
  const update = project(
    {
      type: "message_update",
      message: { ...message },
      assistantMessageEvent: {
        type: "text_delta",
        contentIndex: 0,
        delta: text,
        get partial() {
          throw new Error("不得读取完整 partial");
        },
      },
    },
    header,
  );
  if (
    update?.type !== "message_update" ||
    update.assistantMessageEvent.type !== "text_delta" ||
    !update.assistantMessageEvent.payloadRef
  )
    throw new Error("缺少助手增量工件");
  expect(update.messageId).toBe(start.message.messageId);
  expect(
    Buffer.from(readArtifact(artifactDir, update.assistantMessageEvent.payloadRef)).toString(),
  ).toBe(text);
  budget(update, 65_536);
  const image = Buffer.from([0, 13, 255]);
  const img = project(
    {
      type: "message_update",
      message: { ...message },
      assistantMessageEvent: {
        type: "image_end",
        contentIndex: 1,
        content: { type: "image", data: image.toString("base64"), mimeType: "image/png" },
        partial: message,
      },
    },
    header,
  );
  if (img?.type !== "message_update" || img.assistantMessageEvent.type !== "image_end")
    throw new Error("缺少图片增量");
  expect(img.messageId).toBe(start.message.messageId);
  expect(Buffer.from(readArtifact(artifactDir, img.assistantMessageEvent.imageRef))).toEqual(image);
  const end = project(
    { type: "message_end", message: { ...message, content: [{ type: "text", text }] } },
    header,
  );
  if (end?.type !== "message_end" || !end.message?.payloadRef) throw new Error("缺少消息终态工件");
  expect(end.message.messageId).toBe(start.message.messageId);
  budget(end, 65_536);
});

it("整组消息及队列外置不丢条目，也不伪造不支持的事件", () => {
  const project = createProjection(artifactDir);
  const text = "文".repeat(30_000);
  const queue = { steering: ["已采纳", text], followUp: ["下次"], liveSteered: 2 };
  expect(() => project({ type: "queue_update", ...queue, liveSteered: 3 }, header)).toThrow(
    /计数无效/u,
  );
  expect(readdirSync(artifactDir)).toEqual([]);
  const event = project({ type: "queue_update", ...queue }, header);
  if (event?.type !== "queue_update" || !event.payloadRef) throw new Error("缺少队列工件");
  expect(event.steering).toEqual(["已采纳"]);
  expect(event.steeringTruncated).toBe(true);
  expect(event.liveSteered).toBe(2);
  expect(JSON.parse(Buffer.from(readArtifact(artifactDir, event.payloadRef)).toString())).toEqual(
    queue,
  );
  budget(event, 65_536);
  const agent = project(
    {
      type: "agent_end",
      messages: [
        { role: "user", content: text },
        { role: "assistant", content: [{ type: "text", text: "结束" }] },
      ],
    },
    header,
  );
  if (agent?.type !== "agent_end" || !agent.messagesRef) throw new Error("缺少消息集合工件");
  expect(JSON.parse(Buffer.from(readArtifact(artifactDir, agent.messagesRef)).toString())).toEqual([
    { messageId: expect.any(String), role: "user", text },
    { messageId: expect.any(String), role: "assistant", text: "结束" },
  ]);
  budget(agent, 65_536);
  expect(project({ type: "future_event" }, header)).toBeUndefined();
});

it("回合与暂停的超长正文完整回读，保持各自终态结构", () => {
  const project = createProjection(artifactDir);
  expect(project({ type: "agent_start", resumedToolCallIds: ["old"] }, header)).toEqual({
    type: "agent_start",
    resumedToolCallIds: ["old"],
  });
  expect(project({ type: "turn_start" }, header)).toEqual({ type: "turn_start" });
  const message = { role: "assistant", content: [{ type: "text", text: "已读取" }] };
  // 把代理对跨在第一个 JSON 文本编码分段的边界上。
  const text = `${"x".repeat(16_383)}🙂${'\x00\\中"'.repeat(10_000)}`;
  const result = { role: "toolResult", content: [{ type: "text", text }] };
  const turn = project({ type: "turn_end", message, toolResults: [result] }, header);
  if (turn?.type !== "turn_end" || !turn.payloadRef) throw new Error("缺少回合工件");
  const turnContent = Buffer.from(readArtifact(artifactDir, turn.payloadRef)).toString();
  expect(JSON.parse(turnContent)).toEqual({
    message: { messageId: expect.any(String), role: "assistant", text: "已读取" },
    toolResults: [{ messageId: expect.any(String), role: "toolResult", content: result.content }],
  });
  const paused = project(
    { type: "agent_pause", messages: [message, result], yielded: true, awaiting: false },
    header,
  );
  if (paused?.type !== "agent_pause" || !paused.messagesRef) throw new Error("缺少暂停工件");
  expect(paused).toMatchObject({ yielded: true, awaiting: false });
  const group = JSON.parse(Buffer.from(readArtifact(artifactDir, paused.messagesRef)).toString());
  expect(group).toEqual(Object.values(JSON.parse(turnContent)).flat());
  budget(turn, 65_536);
  budget(paused, 65_536);
});

it("完成的超长工具调用增量只外置参数，不转发累积消息", () => {
  const project = createProjection(artifactDir);
  const args = { text: "\x00🙂".repeat(10_000) };
  const event = project(
    {
      type: "message_update",
      message: { role: "assistant", content: [] },
      assistantMessageEvent: {
        type: "toolcall_end",
        contentIndex: 3,
        toolCall: { id: "finished", name: "read", arguments: args },
        get partial() {
          throw new Error("不得访问完整快照");
        },
      },
    },
    header,
  );
  if (event?.type !== "message_update" || event.assistantMessageEvent.type !== "toolcall_end") {
    throw new Error("缺少工具调用终态");
  }
  const { toolCall } = event.assistantMessageEvent;
  expect(toolCall).toMatchObject({ id: "finished", name: "read" });
  expect(toolCall.arguments).toBeUndefined();
  if (!toolCall.payloadRef) throw new Error("缺少参数工件");
  expect(
    JSON.parse(Buffer.from(readArtifact(artifactDir, toolCall.payloadRef)).toString()),
  ).toEqual(args);
  budget(event, 65_536);
});

it("实时消息使用冷历史身份，同毫秒的投递不合并且终态保持开始标识", () => {
  const project = createProjection(artifactDir);
  const user = { role: "user", timestamp: 100, content: "用户消息" };
  const assistant = {
    role: "assistant",
    timestamp: 100,
    content: [{ type: "text", text: "回复" }],
  };
  const events = [
    project({ type: "message_start", message: user }, header),
    project({ type: "message_end", message: { ...user } }, header),
    project({ type: "message_start", message: { ...user } }, header),
    project({ type: "message_end", message: { ...user } }, header),
    project({ type: "message_start", message: assistant }, header),
    project({ type: "message_end", message: { ...assistant, timestamp: 101 } }, header),
    project({ type: "message_start", message: { ...assistant } }, header),
    project({ type: "message_end", message: { ...assistant } }, header),
    project(
      {
        type: "message_end",
        message: { role: "toolResult", toolCallId: "read-1", timestamp: 100, content: "内容" },
      },
      header,
    ),
  ];
  expect(
    events.map((event) =>
      event?.type === "message_start" || event?.type === "message_end"
        ? event.message?.messageId
        : undefined,
    ),
  ).toEqual([
    "user:100",
    "user:100",
    "user:100:1",
    "user:100:1",
    "assistant:100",
    "assistant:100",
    "assistant:100:1",
    "assistant:100:1",
    "toolResult:read-1",
  ]);
});

it("只投影工具可显示载荷，敏感结构在内联与外置前均已剔除", () => {
  const project = createProjection(artifactDir);
  const args = {
    path: "file.txt",
    get apiKey() {
      throw Error("不得读取密钥");
    },
  };
  expect(project({ type: "tool_execution_start", ...tool, args }, header)).toEqual({
    type: "tool_execution_start",
    ...tool,
    args: { path: "file.txt" },
  });
  const long = "完整正文".repeat(12_000);
  const result = {
    content: [{ type: "text", text: long, providerMetadata: "provider-secret" }],
    details: { visible: true, nested: [{ client_secret: "sdk-secret", description: "保留" }] },
    get raw() {
      throw Error("不得读取完整 SDK 结果");
    },
  };
  const event = project({ type: "tool_execution_end", ...tool, result, isError: false }, header);
  if (event?.type !== "tool_execution_end" || !event.artifacts?.[0])
    throw Error("缺少工具正文工件");
  expect(event.result?.details).toEqual({ visible: true, nested: [{ description: "保留" }] });
  expect(JSON.parse(Buffer.from(readArtifact(artifactDir, event.artifacts[0])).toString())).toEqual(
    [{ type: "text", text: long }],
  );
  budget(event, 4_096);
});

it("超长消息工件不包含非显示块、提供方签名与重放信息", () => {
  const project = createProjection(artifactDir);
  const text = "长正文".repeat(15_000);
  const content = [
    { type: "redactedThinking", data: "private-replay-object" },
    { type: "text", text, textSignature: "private-signature" },
    { type: "image", mimeType: "image/png", data: "AA==", providerFile: "private-file-ref" },
  ];
  const event = project({ type: "message_end", message: { role: "assistant", content } }, header);
  if (event?.type !== "message_end" || !event.message?.payloadRef) throw Error("缺少消息工件");
  expect(
    JSON.parse(Buffer.from(readArtifact(artifactDir, event.message.payloadRef)).toString()),
  ).toEqual([
    { type: "text", text },
    { type: "image", mimeType: "image/png", data: "AA==" },
  ]);
});

describe("工件只读围栏", () => {
  it("拒绝越界、另一会话、错通道、伪造长度、同长度篡改和硬链接", () => {
    const original = Buffer.from("原始消息🙂");
    const ref = writeArtifact(artifactDir, "message_payload", original);
    const [filename] = readdirSync(artifactDir);
    if (!filename) throw new Error("缺少文件");
    const path = join(artifactDir, filename);
    const other = join(sandbox.cwd, "other");
    mkdirSync(other);
    const alias = join(sandbox.cwd, "alias");
    symlinkSync(artifactDir, alias, "junction");
    expect(() => readArtifact(alias, ref)).toThrow(/物理目录/u);
    expect(Buffer.from(readArtifact(artifactDir, ref))).toEqual(original);
    expect(() => readArtifact(other, ref)).toThrow();
    expect(() =>
      readArtifact(artifactDir, { ...ref, artifactId: `../${ref.artifactId}` }),
    ).toThrow();
    expect(() => readArtifact(artifactDir, { ...ref, channel: "image_payload" })).toThrow();
    expect(() => readArtifact(artifactDir, { ...ref, byteLength: ref.byteLength + 1 })).toThrow();
    writeFileSync(path, Buffer.alloc(original.byteLength, 1));
    expect(() => readArtifact(artifactDir, ref)).toThrow(/SHA-256/u);
    writeFileSync(path, original);
    linkSync(path, join(other, filename));
    expect(() => readArtifact(artifactDir, ref)).toThrow(/会话范围/u);
  });

  it("拒绝超预算且不可外置的标识，不创建工件或目录", () => {
    const path = join(sandbox.cwd, "unallocated");
    const project = createProjection(path);
    expect(() =>
      project(
        {
          type: "tool_execution_end",
          ...tool,
          toolCallId: "\x00".repeat(12_000),
          result: { content: "短" },
        },
        header,
      ),
    ).toThrow(/元数据/u);
    expect(() => writeArtifact(path, "ui_prompt", Buffer.from("审批"))).toThrow();
    expect(readdirSync(sandbox.cwd)).not.toContain("unallocated");
  });
});
