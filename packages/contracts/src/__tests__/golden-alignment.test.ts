import { describe, expect, it } from "vitest";
import golden from "../../../../docs/codespec/specs/v19.6.1-golden-snapshot.json" with {
  type: "json",
};
import type { ArtifactRef, ExtensionUIRequest, ProjectedSessionEvent } from "../index.js";
import {
  AGENT_EVENT_TYPES,
  AGENT_SESSION_EXTRA_EVENT_TYPES,
  ALL_SESSION_EVENT_TYPES,
  ASSISTANT_MESSAGE_SUBEVENT_TYPES,
  EXTENSION_UI_BLOCKING_PRIMITIVES,
  EXTENSION_UI_ONE_WAY_SIGNALS,
  EXTENSION_UI_OPTIONAL_OMITTED_S1,
  EXTENSION_UI_SYNC_MIRRORED_GETTERS,
  EXTENSION_UI_TUI_OUT_OF_SCOPE,
  validateAssistantMessageDelta,
  validateExtensionUIRequest,
  validateExtensionUIResponse,
  validateProjectedSessionEvent,
} from "../index.js";

const agentNames = golden.agentEvents.events.map(({ type }) => type);
const sessionNames = golden.agentSessionExtraEvents.events.map(({ type }) => type);
const assistantNames = golden.assistantMessageSubEvents.events.map(({ type }) => type);
const extension = golden.extensionUIContext;

const groups = [
  ["核心代理事件", AGENT_EVENT_TYPES, agentNames, 11],
  ["会话扩展事件", AGENT_SESSION_EXTRA_EVENT_TYPES, sessionNames, 25],
  ["会话事件全集", ALL_SESSION_EVENT_TYPES, [...agentNames, ...sessionNames], 36],
  ["消息增量", ASSISTANT_MESSAGE_SUBEVENT_TYPES, assistantNames, 13],
  [
    "阻塞原语",
    EXTENSION_UI_BLOCKING_PRIMITIVES,
    extension.blockingInteractive.map(({ method }) => method),
    8,
  ],
  [
    "单向信号",
    EXTENSION_UI_ONE_WAY_SIGNALS,
    extension.oneWaySignals.map(({ method }) => method),
    8,
  ],
  [
    "同步镜像",
    EXTENSION_UI_SYNC_MIRRORED_GETTERS,
    extension.syncMirroredGetters.map(({ method }) => method),
    2,
  ],
  [
    "可选且不直接实现",
    EXTENSION_UI_OPTIONAL_OMITTED_S1,
    extension.optionalOmittedInS1.map(({ method }) => method),
    2,
  ],
  [
    "划出项",
    EXTENSION_UI_TUI_OUT_OF_SCOPE,
    extension.tuiOnlyOutOfScope.map(({ method }) => method),
    13,
  ],
] as const;

function roundTrip(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

const image: ArtifactRef = {
  artifactId: "image-1",
  sha256: "a".repeat(64),
  byteLength: 1024,
  channel: "image_payload",
  truncated: true,
  previewText: "图片",
};

const lease = {
  sessionId: "session",
  leaseEpoch: 3,
  workerInstanceId: "worker",
  requestId: "request",
};
const noConsumedIds = new Set<string>();

const answer = {
  id: "q",
  question: "要继续吗？",
  options: ["是", "否"],
  multi: false,
  selectedOptions: ["是"],
};
const ask: ExtensionUIRequest = {
  ...lease,
  primitive: "askDialog",
  questions: [
    {
      id: answer.id,
      question: answer.question,
      options: answer.options.map((label) => ({ label })),
      recommended: 0,
    },
  ],
};

describe("v19.6.1 黄金契约", () => {
  it.each(groups)("%s与快照双向零差集", (_name, actual, expected, count) => {
    const actualSet = new Set<string>(actual);
    const expectedSet = new Set<string>(expected);
    expect(actual.filter((name) => !expectedSet.has(name))).toEqual([]);
    expect(expected.filter((name) => !actualSet.has(name))).toEqual([]);
    expect(actual).toHaveLength(count);
    expect(expectedSet.size).toBe(count);
    expect(Object.isFrozen(actual)).toBe(true);
  });

  it.each([undefined, null, { summary: "压缩概要", tokensBefore: 20 }])(
    "自动压缩结果经 JSON 往返：%j",
    (result) => {
      const event = {
        type: "auto_compaction_end",
        action: "snapcompact",
        aborted: false,
        willRetry: true,
        result,
      } satisfies ProjectedSessionEvent;
      expect(validateProjectedSessionEvent(event).ok).toBe(true);
      expect(validateProjectedSessionEvent(roundTrip(event)).ok).toBe(true);
      expect(validateProjectedSessionEvent({ ...event, result: { summary: 1 } }).ok).toBe(false);
    },
  );

  it.each([undefined, null, "medium"])("思考等级经 JSON 往返：%s", (thinkingLevel) => {
    const event = { type: "thinking_level_changed", thinkingLevel } satisfies ProjectedSessionEvent;
    expect(validateProjectedSessionEvent(event).ok).toBe(true);
    expect(validateProjectedSessionEvent(roundTrip(event)).ok).toBe(true);
    expect(validateProjectedSessionEvent({ ...event, thinkingLevel: 1 }).ok).toBe(false);
  });

  it.each([
    [false, false],
    [true, false],
    [true, true],
    [false, true],
  ])("保留 agent_pause 的 yielded=%s / awaiting=%s", (yielded, awaiting) => {
    const event = {
      type: "agent_pause",
      yielded,
      awaiting,
      messages: [],
      wakeSources: { jobs: ["job"], agents: [], queued: false },
    };
    expect(validateProjectedSessionEvent(roundTrip(event)).ok).toBe(true);
    expect(validateProjectedSessionEvent({ ...event, awaiting: "等待" }).ok).toBe(false);
    expect(
      validateProjectedSessionEvent({
        ...event,
        wakeSources: { agents: [], jobs: [false], queued: true },
      }).ok,
    ).toBe(false);
  });

  it("代理暂停必须有内联消息或有效的外置消息引用", () => {
    const paused = { type: "agent_pause", yielded: false, awaiting: true };
    expect(validateProjectedSessionEvent(paused)).toMatchObject({
      ok: false,
      error: { code: "invalid_payload" },
    });
    expect(validateProjectedSessionEvent({ ...paused, messages: [] }).ok).toBe(true);
    expect(
      validateProjectedSessionEvent({
        ...paused,
        messagesRef: { ...image, channel: "message_payload" },
      }).ok,
    ).toBe(true);
    expect(validateProjectedSessionEvent({ ...paused, messagesRef: image }).ok).toBe(false);
  });

  it("验证已采纳插话的边界", () => {
    const queue = { type: "queue_update", steering: ["插话"], followUp: ["追问"] };
    for (const liveSteered of [0, 1])
      expect(validateProjectedSessionEvent(roundTrip({ ...queue, liveSteered })).ok).toBe(true);
    for (const liveSteered of [-1, 2, 0.5, undefined])
      expect(validateProjectedSessionEvent({ ...queue, liveSteered }).ok).toBe(false);
    expect(validateProjectedSessionEvent({ ...queue, liveSteered: 1, steering: [1] }).ok).toBe(
      false,
    );
    expect(
      validateProjectedSessionEvent({ ...queue, liveSteered: 2, steeringTruncated: true }),
    ).toMatchObject({ ok: false, error: { code: "invalid_payload" } });
    expect(
      validateProjectedSessionEvent({
        ...queue,
        liveSteered: 2,
        steeringTruncated: true,
        payloadRef: { ...image, channel: "queue_payload" },
      }).ok,
    ).toBe(true);
    expect(
      validateProjectedSessionEvent({ ...queue, liveSteered: 2, steeringTruncated: false }).ok,
    ).toBe(false);
    expect(
      validateProjectedSessionEvent({ ...queue, liveSteered: 1, steeringTruncated: "true" }).ok,
    ).toBe(false);
    expect(
      validateProjectedSessionEvent({
        ...queue,
        liveSteered: 2,
        payloadRef: { ...image, channel: "queue_payload" },
      }).ok,
    ).toBe(true);
    expect(
      validateProjectedSessionEvent({
        ...queue,
        liveSteered: 2,
        steeringTruncated: true,
        payloadRef: image,
      }).ok,
    ).toBe(false);
  });

  it("区分切换后备模型与后备模型成功", () => {
    const applied = {
      type: "retry_fallback_applied",
      from: "a",
      to: "b",
      role: "default",
      reason: "需要重试",
    };
    const succeeded = { type: "retry_fallback_succeeded", model: "b", role: "default" };
    expect(validateProjectedSessionEvent(roundTrip(applied)).ok).toBe(true);
    expect(validateProjectedSessionEvent(roundTrip(succeeded)).ok).toBe(true);
    expect(validateProjectedSessionEvent({ ...applied, type: succeeded.type }).ok).toBe(false);
    expect(validateProjectedSessionEvent({ ...succeeded, type: applied.type }).ok).toBe(false);
    expect(validateProjectedSessionEvent({ ...succeeded, model: 1, to: "b" }).ok).toBe(false);
  });

  it("校验缓存预热开始和所有合法结束结果", () => {
    const details = { phase: "idle", method: "replay", provider: "provider", model: "model" };
    expect(
      validateProjectedSessionEvent(roundTrip({ ...details, type: "cache_warming_start" })).ok,
    ).toBe(true);
    for (const outcome of ["hit", "miss", "error", "aborted"]) {
      expect(
        validateProjectedSessionEvent(roundTrip({ ...details, type: "cache_warming_end", outcome }))
          .ok,
      ).toBe(true);
    }
    expect(
      validateProjectedSessionEvent({
        ...details,
        type: "cache_warming_start",
        provider: undefined,
      }).ok,
    ).toBe(false);
    expect(
      validateProjectedSessionEvent({ ...details, type: "cache_warming_end", outcome: "success" })
        .ok,
    ).toBe(false);
  });

  it("代理结束可携带有类型的会话用量，拒绝无效数值", () => {
    const sessionUsage = {
      contextTokens: 512,
      contextLimit: 100_000,
      totalTokens: 924,
      totalCostUsd: 0.42,
    };
    const end = { type: "agent_end", messages: [], sessionUsage } satisfies ProjectedSessionEvent;
    expect(validateProjectedSessionEvent(roundTrip(end))).toEqual({ ok: true, value: end });
    for (const invalid of [
      { contextTokens: -1 },
      { contextLimit: undefined },
      { totalTokens: 1.5 },
      { totalCostUsd: "0.42" },
      { totalCostUsd: Infinity },
    ]) {
      expect(
        validateProjectedSessionEvent({ ...end, sessionUsage: { ...sessionUsage, ...invalid } }),
      ).toMatchObject({ ok: false, error: { code: "invalid_payload" } });
    }
  });

  it("有界校验 JSON 工具参数，拒绝深层、循环和稀疏数组", () => {
    const event = { type: "tool_execution_start", toolCallId: "call", toolName: "tool" };
    let args: unknown = null;
    for (let i = 0; i < 64; i++) args = [args];
    expect(validateProjectedSessionEvent({ ...event, args }).ok).toBe(true);
    expect(validateProjectedSessionEvent({ ...event, args: [args] })).toMatchObject({
      ok: false,
      error: { code: "invalid_payload" },
    });
    for (let i = 64; i < 5000; i++) args = [args];
    const circular = { self: {} };
    circular.self = circular;
    for (const invalid of [args, circular, Array<unknown>(3)]) {
      expect(validateProjectedSessionEvent({ ...event, args: invalid })).toMatchObject({
        ok: false,
        error: { code: "invalid_payload" },
      });
    }
    const shared = { key: ["值"] };
    expect(validateProjectedSessionEvent({ ...event, args: [shared, shared] }).ok).toBe(true);
  });

  it("只接受消息增量，拒绝外层消息快照及内层 partial", () => {
    const delta = { type: "text_delta", contentIndex: 0, delta: "新" };
    const event = { type: "message_update", messageId: "m", assistantMessageEvent: delta };
    expect(validateProjectedSessionEvent(roundTrip(event))).toEqual({ ok: true, value: event });
    expect(validateProjectedSessionEvent({ ...event, message: { text: "旧全文" } }).ok).toBe(false);
    expect(validateProjectedSessionEvent({ ...event, partial: {} }).ok).toBe(false);
    expect(
      validateProjectedSessionEvent({ ...event, assistantMessageEvent: { ...delta, partial: {} } })
        .ok,
    ).toBe(false);
    expect(validateProjectedSessionEvent({ ...event, messageId: "" }).ok).toBe(false);
  });

  it("逐个核验 13 类消息增量及其索引要求", () => {
    const fields = {
      delta: "新增内容",
      content: "最终内容",
      imageRef: image,
      toolCall: { id: "call", name: "test", arguments: {} },
      messageSummary: { messageId: "m", role: "assistant" },
      errorMessage: "已取消",
    };
    for (const entry of golden.assistantMessageSubEvents.events) {
      const delta: Record<string, unknown> = { type: entry.type };
      for (const field of entry.wireDeltaFields) {
        if (field === "contentIndex") delta[field] = 0;
        else if (field === "reason") delta[field] = entry.type === "done" ? "stop" : "aborted";
        else delta[field] = Reflect.get(fields, field);
      }
      expect(validateAssistantMessageDelta(roundTrip(delta)).ok, entry.type).toBe(true);
      expect(validateAssistantMessageDelta({ ...delta, contentIndex: -1 }).ok, entry.type).toBe(
        false,
      );
      if (entry.hasContentIndex) {
        expect(
          validateAssistantMessageDelta({ ...delta, contentIndex: undefined }).ok,
          entry.type,
        ).toBe(false);
      }
    }
  });
});

describe("扩展交互语义", () => {
  it("搜索助手只使用已有原语，不接受独立的搜索选择请求", () => {
    const title = "选择候选";
    expect(
      validateExtensionUIRequest({ ...lease, primitive: "searchSelect", title }),
    ).toMatchObject({
      ok: false,
      error: { code: "invalid_payload" },
    });
  });

  it("问答转聊天没有载荷；超时仍能提交推荐答案", () => {
    expect(validateExtensionUIRequest(roundTrip(ask)).ok).toBe(true);
    for (const result of [
      { kind: "chat" },
      { kind: "submit", answers: [answer], timedOut: true },
    ]) {
      const response = { ...lease, primitive: "askDialog", result };
      expect(validateExtensionUIResponse(ask, roundTrip(response), noConsumedIds)).toEqual({
        ok: true,
        value: response,
      });
    }
    for (const result of [
      { kind: "chat", message: "不能通过问答发送" },
      { kind: "submit", timedOut: true },
    ]) {
      expect(
        validateExtensionUIResponse(
          ask,
          { ...lease, primitive: "askDialog", result },
          noConsumedIds,
        ).ok,
      ).toBe(false);
    }
  });

  it.each(["formDialog", "declinableFormDialog"] as const)(
    "%s 提交含说明和字段图片的当前表单",
    (primitive) => {
      const request = { ...lease, primitive, html: "<form></form>" } as const;
      const notes = [
        {
          name: "field",
          question: "上传图片？",
          option: "是",
          value: true,
          text: "图示",
          images: [image],
        },
      ];
      const result = {
        kind: "submit",
        data: { field: true },
        notes,
        images: { field: [image] },
        timedOut: true,
      };
      const response = { ...lease, primitive, result };
      expect(validateExtensionUIRequest(roundTrip(request)).ok).toBe(true);
      expect(validateExtensionUIResponse(request, roundTrip(response), noConsumedIds)).toEqual({
        ok: true,
        value: response,
      });
      expect(
        validateExtensionUIResponse(
          request,
          { ...response, result: { ...result, notes: [{ ...notes[0], value: 1 }] } },
          noConsumedIds,
        ).ok,
      ).toBe(false);
      expect(
        validateExtensionUIResponse(
          request,
          {
            ...response,
            result: { ...result, images: { field: [{ ...image, channel: "details" }] } },
          },
          noConsumedIds,
        ).ok,
      ).toBe(false);
      expect(
        validateExtensionUIResponse(
          request,
          { ...response, result: { kind: "declined" } },
          noConsumedIds,
        ).ok,
      ).toBe(primitive === "declinableFormDialog");
    },
  );

  it("审批默认拒绝越权、异租约及已消费回复", () => {
    const request = {
      ...lease,
      primitive: "approve",
      prompt: { full: "审批详情", compact: "审批" },
    } as const;
    const sessionAndFolder = {
      ...request,
      prompt: {
        ...request.prompt,
        session: "会话批准",
        grants: [{ scope: "folder", label: "目录批准", alwaysLabel: "始终批准目录" }],
      },
    } as const;
    const response = {
      ...lease,
      primitive: "approve",
      result: { kind: "submit", answer: "once" },
    } as const;
    expect(validateExtensionUIRequest(roundTrip(sessionAndFolder)).ok).toBe(true);
    expect(validateExtensionUIResponse(request, response, noConsumedIds).ok).toBe(true);
    for (const answer of ["session", { grant: "folder", always: true }]) {
      const scoped = { ...response, result: { kind: "submit", answer } };
      expect(validateExtensionUIResponse(request, scoped, noConsumedIds)).toMatchObject({
        ok: false,
        error: { code: "approval_scope_forbidden", approvalAnswer: "deny" },
      });
      expect(
        validateExtensionUIResponse(sessionAndFolder, roundTrip(scoped), noConsumedIds),
      ).toEqual({ ok: true, value: scoped });
    }
    expect(
      validateExtensionUIResponse(
        sessionAndFolder,
        { ...response, result: { kind: "submit", answer: { grant: "target", always: false } } },
        noConsumedIds,
      ),
    ).toMatchObject({ ok: false, error: { approvalAnswer: "deny" } });
    expect(
      validateExtensionUIResponse(request, response, new Set([lease.requestId])),
    ).toMatchObject({ ok: false, error: { code: "ui_request_consumed", approvalAnswer: "deny" } });
    for (const shifted of [
      { leaseEpoch: 2 },
      { workerInstanceId: "other" },
      { requestId: "other" },
      { sessionId: "other" },
    ]) {
      expect(
        validateExtensionUIResponse(request, { ...response, ...shifted }, noConsumedIds),
      ).toMatchObject({ ok: false, error: { code: "lease_conflict", approvalAnswer: "deny" } });
    }
    expect(validateExtensionUIResponse(undefined, response, noConsumedIds)).toMatchObject({
      ok: false,
      error: { code: "lease_conflict", approvalAnswer: "deny" },
    });
    expect(
      validateExtensionUIResponse(
        request,
        { ...response, result: { kind: "cancelled" } },
        noConsumedIds,
      ),
    ).toMatchObject({ ok: true, value: { result: { kind: "submit", answer: "deny" } } });
  });
});
