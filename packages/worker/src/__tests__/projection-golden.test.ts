import { readdirSync, readFileSync } from "node:fs";
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session-events";
import type { ProjectedSessionEvent, SessionLeaseHeader } from "@omp-bot/contracts";
import { validateUiEventEnvelope, validateWorkerToDaemonFrame } from "@omp-bot/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createProjection, readArtifact } from "../projection.js";
import { createSandbox } from "./managed-bun.js";

const header = {
  direction: "worker_to_daemon",
  sessionId: "会话-🙂",
  leaseEpoch: 1,
  workerInstanceId: "工作进程",
  seq: Number.MAX_SAFE_INTEGER,
} as const satisfies SessionLeaseHeader;

const golden = JSON.parse(
  readFileSync(
    new URL("../../../../docs/codespec/specs/v19.6.1-golden-snapshot.json", import.meta.url),
    "utf8",
  ),
) as Record<string, { events: { type: string }[] }>;

const assistant = { role: "assistant", timestamp: 3, content: [{ type: "text", text: "已处理" }] };
const user = { role: "user", timestamp: 2, content: "你好" };
const toolResult = { role: "toolResult", toolCallId: "调用", content: "结果" };
const tool = { toolCallId: "调用", toolName: "read" };
const toolCall = { id: "调用", name: "read", arguments: { path: "样本.txt" } };
const compact = {
  summary: "摘要",
  shortSummary: "短摘要",
  tokensBefore: 42,
  firstKeptEntryId: "节点",
};
const compactSummary = { summary: "短摘要", tokensBefore: 42, firstKeptEntryId: "节点" };
const startCache = { phase: "idle", method: "prewarm", provider: "供应商", model: "模型" };
const usage = {
  input: 8,
  output: 5,
  cacheRead: 2,
  cacheWrite: 0,
  totalTokens: 15,
  cost: { total: 0.5 },
};
const goal = {
  id: "目标-1",
  objective: "目标",
  status: "active",
  tokenBudget: 90,
  tokensUsed: 3,
  timeUsedSeconds: 2,
  createdAt: 1,
  updatedAt: 2,
};
const todo = { content: "任务", status: "pending", details: "详情", notes: ["备注"] };
const wakeSources = { jobs: ["后台任务"], agents: ["子助手"], queued: true };
const sessionUsage = { contextTokens: 13, contextLimit: 64, totalTokens: 108, totalCostUsd: 0.5 };
const telemetry = { input: 51, output: 12, cacheRead: 41, cacheWrite: 4, subagentCostUsd: 0.1 };
const privateValue = "私有值不应出现";

/** 每条变体都检查具有消费意义的字段，并对照独立的永久快照做双向覆盖。 */
const events = {
  agent_start: [{ resumedToolCallIds: ["遗留"] }],
  agent_end: [{ messages: [] }, { messages: [], sessionUsage, telemetry }],
  turn_start: [{}],
  turn_end: [
    { message: assistant, toolResults: [toolResult] },
    {
      message: { messageId: "assistant:3", role: "assistant", text: "已处理" },
      toolResults: [{ messageId: "toolResult:调用", role: "toolResult", text: "结果" }],
    },
  ],
  message_start: [{ message: user }, { message: { messageId: "user:2", role: "user" } }],
  message_update: [
    { message: assistant, assistantMessageEvent: { type: "start" } },
    { assistantMessageEvent: { type: "start" }, messageId: "assistant:3" },
  ],
  message_end: [
    { message: user },
    { message: { messageId: "user:2", role: "user", text: "你好" } },
  ],
  tool_execution_start: [{ ...tool, args: { path: "样本.txt" }, intent: "读样本" }],
  tool_execution_update: [
    {
      ...tool,
      args: { path: "样本.txt" },
      partialResult: { content: "进度", details: { count: 1 } },
    },
  ],
  tool_stream_update: [{ ...tool, update: { progress: 0.5 } }],
  tool_execution_end: [
    { ...tool, result: { content: "正文", details: { lines: 12 } }, isError: false },
  ],
  agent_pause: [
    { messages: [], yielded: false, awaiting: true },
    { messages: [], yielded: false, awaiting: true, wakeSources },
  ],
  auto_compaction_start: [{ reason: "overflow", action: "context-full" }],
  auto_compaction_end: [
    {
      action: "handoff",
      aborted: false,
      willRetry: true,
      result: { ...compact, preserveData: { apiKey: privateValue } },
    },
    { action: "handoff", aborted: false, willRetry: true, result: compactSummary },
  ],
  manual_compaction_start: [{ mode: "spotlight" }],
  manual_compaction_end: [
    { aborted: false, skipped: true, errorMessage: "无变化", result: compact },
    { aborted: false, skipped: true, errorMessage: "无变化", result: compactSummary },
  ],
  auto_retry_start: [
    { attempt: 1, maxAttempts: 2, delayMs: 100, errorMessage: "暂时失败", errorId: 10 },
  ],
  auto_retry_end: [
    {
      success: true,
      attempt: 2,
      retryErrors: [
        {
          entryId: "节点",
          persistenceKey: privateValue,
          note: "已恢复",
          retryRecovery: {
            kind: "auto-retry",
            status: "recovered",
            attempt: 2,
            recovery: "model",
            supersededBy: { responseId: privateValue },
          },
        },
      ],
    },
    {
      success: true,
      attempt: 2,
      retryErrors: [
        {
          entryId: "节点",
          note: "已恢复",
          retryRecovery: { kind: "auto-retry", status: "recovered", attempt: 2, recovery: "model" },
        },
      ],
    },
  ],
  cache_warming_start: [startCache],
  cache_warming_end: [
    {
      ...startCache,
      outcome: "hit",
      usage: { ...usage, credits: { privateValue } },
      warmingStopReason: "停止预热",
    },
    { ...startCache, outcome: "hit", usage, warmingStopReason: "停止预热" },
  ],
  retry_fallback_applied: [{ from: "主模型", to: "后备模型", role: "default", reason: "容量不足" }],
  retry_fallback_succeeded: [{ model: "后备模型", role: "default" }],
  model_changed: [{ payload: privateValue }, {}],
  config_warnings_changed: [{ warnings: [privateValue] }, {}],
  advisor_cost_changed: [{ advisorMetadata: privateValue }, {}],
  advisor_yielded: [{}],
  advisor_catchup_start: [{ advisors: ["顾问甲", "顾问乙"] }],
  advisor_catchup_end: [{}],
  ttsr_triggered: [
    {
      rules: [
        {
          name: "规则",
          description: "说明",
          interruptMode: "always",
          path: privateValue,
          get content() {
            throw Error(privateValue);
          },
        },
      ],
    },
    { rules: [{ name: "规则", description: "说明", interruptMode: "always" }] },
  ],
  todo_reminder: [
    { attempt: 1, maxAttempts: 2, todos: [{ ...todo, extra: privateValue }] },
    { attempt: 1, maxAttempts: 2, todos: [todo] },
  ],
  todo_auto_clear: [{}],
  irc_message: [
    { message: { role: "custom", content: "收到消息", display: true, details: { privateValue } } },
    { message: { messageId: expect.any(String), role: "custom", text: "收到消息" } },
  ],
  notice: [{ level: "warning", source: "缓存", message: "更新失败" }],
  thinking_level_changed: [{ thinkingLevel: "high", configured: "auto", resolved: "high" }],
  goal_updated: [
    {
      goal: { ...goal, details: privateValue },
      state: { enabled: true, mode: "active", goal, details: privateValue },
    },
    { goal, state: { enabled: true, mode: "active", goal } },
  ],
  queue_update: [{ steering: ["已采纳", "等待"], followUp: ["追问"], liveSteered: 1 }],
} satisfies Record<AgentSessionEvent["type"], [object, object?]>;

const deltas = {
  start: [{}],
  text_start: [{ contentIndex: 1 }],
  text_delta: [{ contentIndex: 1, delta: "新增" }],
  text_end: [{ contentIndex: 1, content: "终态" }],
  thinking_start: [{ contentIndex: 2 }],
  thinking_delta: [{ contentIndex: 2, delta: "推理" }],
  thinking_end: [{ contentIndex: 2, content: "推理结束" }],
  image_end: [
    { contentIndex: 3, content: { type: "image", mimeType: "image/png", data: "AQID" } },
    {
      contentIndex: 3,
      imageRef: expect.objectContaining({ channel: "image_payload", byteLength: 3 }),
    },
  ],
  toolcall_start: [{ contentIndex: 4 }],
  toolcall_delta: [{ contentIndex: 4, delta: '{"path":' }],
  toolcall_end: [
    { contentIndex: 4, toolCall: { ...toolCall, providerMetadata: privateValue } },
    { contentIndex: 4, toolCall },
  ],
  done: [
    { reason: "stop", message: assistant },
    {
      reason: "stop",
      messageSummary: { messageId: "assistant:3", role: "assistant", text: "已处理" },
    },
  ],
  error: [
    {
      reason: "error",
      error: { ...assistant, errorMessage: "处理失败", providerMetadata: privateValue },
    },
    { reason: "error", errorMessage: "处理失败" },
  ],
} satisfies Record<
  Extract<AgentSessionEvent, { type: "message_update" }>["assistantMessageEvent"]["type"],
  [object, object?]
>;

let sandbox: ReturnType<typeof createSandbox>;
let project: ReturnType<typeof createProjection>;
beforeEach(() => {
  sandbox = createSandbox();
  project = createProjection(sandbox.cwd, () => ({ wakeSources, sessionUsage, telemetry }));
});
afterEach(() => sandbox.cleanup());

function onWire(event: ProjectedSessionEvent | undefined): ProjectedSessionEvent {
  if (!event) throw new Error("缺少投影事件");
  const raw: unknown = JSON.parse(JSON.stringify({ ...header, type: "session_event", event }));
  const frame = validateWorkerToDaemonFrame(raw);
  if (!frame.ok || frame.value.type !== "session_event") throw Error("Worker 信封校验失败");
  const payload = { type: "session_event", event: frame.value.event };
  expect(
    validateUiEventEnvelope({
      sessionId: header.sessionId,
      eventCursor: header.seq,
      emittedAt: "2026-01-01T00:00:00.000Z",
      payload,
    }).ok,
  ).toBe(true);
  expect(JSON.stringify(event)).not.toContain(privateValue);
  return frame.value.event;
}

it("固定上游 36 个顶层及 13 个助手增量类型逐一覆盖", () => {
  const types = (section: string) => golden[section]?.events.map(({ type }) => type) ?? [];
  expect(Object.keys(events).sort()).toEqual(
    [...types("agentEvents"), ...types("agentSessionExtraEvents")].sort(),
  );
  expect(Object.keys(deltas).sort()).toEqual(types("assistantMessageSubEvents").sort());
});

describe("上游顶层事件", () => {
  it.each(Object.entries(events))("%s", (type, [raw, projected = raw]) => {
    expect(onWire(project({ type, ...raw }, header))).toEqual({ type, ...projected });
  });
});

describe("上游助手消息增量", () => {
  it.each(Object.entries(deltas))("%s", (type, [raw, projected = raw]) => {
    const event = onWire(
      project(
        {
          type: "message_update",
          message: assistant,
          assistantMessageEvent: {
            type,
            ...raw,
            get partial() {
              throw Error(privateValue);
            },
          },
        },
        header,
      ),
    );
    expect(event).toEqual({
      type: "message_update",
      messageId: "assistant:3",
      assistantMessageEvent: { type, ...projected },
    });
  });
});

it("暂停继承 SDK 唤醒来源，终态在消息外置后仍报告用量", () => {
  const readContext = () => ({
    wakeSources,
    sessionUsage,
    telemetry: { output: telemetry.output, advisorCostUsd: -1, providerResponse: privateValue },
  });
  const run = createProjection(sandbox.cwd, readContext);
  const messages = [{ role: "user", content: "汉🙂".repeat(20_000) }];
  const paused = onWire(
    run({ type: "agent_pause", yielded: true, awaiting: false, messages }, header),
  );
  expect(paused).toMatchObject({
    yielded: true,
    awaiting: false,
    wakeSources,
    messagesRef: { channel: "message_payload" },
  });
  expect(onWire(run({ type: "agent_start" }, header))).toEqual({ type: "agent_start" });
  const end = onWire(
    run({ type: "agent_end", messages, telemetry: { secret: privateValue } }, header),
  );
  expect(end).toEqual({
    type: "agent_end",
    messagesRef: expect.objectContaining({ channel: "message_payload" }),
    sessionUsage,
    telemetry: { output: telemetry.output },
  });
  const withoutContext = createProjection(sandbox.cwd);
  expect(onWire(withoutContext({ type: "agent_end", messages: [] }, header))).toEqual({
    type: "agent_end",
    messages: [],
  });
});

it("诊断与列表裁剪后仍可读，超长内部消息可完整回读", () => {
  const message = "\x00🙂".repeat(30_000);
  const notice = onWire(project({ type: "notice", level: "error", message }, header));
  expect(notice.type).toBe("notice");
  if (notice.type !== "notice") throw Error("缺少通知");
  expect(notice.message.endsWith("…")).toBe(true);
  expect(message.startsWith(notice.message.slice(0, -1))).toBe(true);
  const advisors = Array.from({ length: 200 }, (_, i) => `${i}${"汉".repeat(600)}`);
  const catchup = onWire(project({ type: "advisor_catchup_start", advisors }, header));
  if (catchup.type !== "advisor_catchup_start") throw Error("缺少顾问等待");
  expect(catchup.advisors[0]).toMatch(/^0汉+…$/u);
  expect(catchup.advisors.length).toBeLessThan(advisors.length);
  const irc = onWire(
    project(
      { type: "irc_message", message: { role: "custom", display: true, content: message } },
      header,
    ),
  );
  if (irc.type !== "irc_message" || !irc.message?.payloadRef) throw Error("缺少通信工件");
  expect(Buffer.from(readArtifact(sandbox.cwd, irc.message.payloadRef)).toString()).toBe(message);
});

it("畸形已知事件显式拒绝，不产生不必要的工件", () => {
  const cyclic: Record<string, unknown> = {};
  cyclic.content = cyclic;
  const cases = [
    { type: "auto_compaction_start", action: "invalid", reason: "idle" },
    { type: "auto_retry_start", attempt: 4, maxAttempts: 2, delayMs: 1, errorMessage: "重试" },
    { type: "tool_execution_start", ...tool, args: cyclic },
    {
      type: "tool_execution_end",
      ...tool,
      result: { content: "大".repeat(50_000) },
      isError: "wrong",
    },
    {
      type: "message_update",
      message: assistant,
      assistantMessageEvent: {
        type: "image_end",
        contentIndex: -1,
        content: { data: "AQID", type: "image" },
      },
    },
    { type: "message_update", message: assistant, assistantMessageEvent: { type: "unsupported" } },
    { type: "queue_update", steering: ["长".repeat(30_000), 7], followUp: [], liveSteered: 1 },
  ];
  for (const raw of cases) expect(() => project(raw, header)).toThrow(TypeError);
  expect(readdirSync(sandbox.cwd)).toEqual([]);
  expect(project({ type: "future_unrecognized" }, header)).toBeUndefined();
});
