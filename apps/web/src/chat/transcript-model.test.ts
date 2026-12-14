import type {
  ArtifactRef,
  AssistantMessageDelta,
  ProjectedMessage,
  ProjectedSessionEvent,
  UiEventEnvelope,
} from "@omp-bot/contracts";
import { describe, expect, it } from "vitest";
import { TranscriptModel } from "./transcript-model.js";

const session = "会话一";
const history: readonly ProjectedMessage[] = [];
const assistant = { role: "assistant", messageId: "回答" };

function event(
  eventCursor: number,
  event: ProjectedSessionEvent,
  sessionId = session,
): UiEventEnvelope {
  return {
    eventCursor,
    sessionId,
    emittedAt: "2026-12-01T00:00:00.000Z",
    payload: { type: "session_event", event },
  };
}

function delta(cursor: number, assistantMessageEvent: AssistantMessageDelta): UiEventEnvelope {
  return event(cursor, {
    type: "message_update",
    messageId: assistant.messageId,
    assistantMessageEvent,
  });
}

function ref<C extends ArtifactRef["channel"]>(
  channel: C,
  byteLength: number,
): ArtifactRef & { channel: C } {
  return {
    channel,
    byteLength,
    artifactId: `${channel}-${byteLength}`,
    previewText: "",
    sha256: "d".repeat(64),
    truncated: true,
  };
}

describe("会话记录聚合", () => {
  it("冷历史重叠、重复游标和多层终态只产生一条回答，真实的重复片段不被吞掉", () => {
    const model = new TranscriptModel();
    const text = { ...assistant, text: "甲甲" };
    const first = delta(7, { type: "text_delta", contentIndex: 1, delta: "甲" });
    const live = [
      event(4, { type: "message_start", message: assistant }),
      delta(5, { type: "thinking_delta", contentIndex: 0, delta: "草稿" }),
      first,
      first,
      delta(8, { type: "text_delta", contentIndex: 1, delta: "甲" }),
      event(9, { type: "message_end", message: { ...assistant, text: "别的会话" } }, "会话二"),
    ];
    model.sync(session, history, live);
    expect(model.at(0)).toMatchObject({
      kind: "message",
      blocks: [{ text: "草稿" }, { text: "甲甲" }],
    });
    model.sync(
      session,
      [text],
      [
        ...live,
        delta(10, { type: "thinking_end", contentIndex: 0, content: "最终思考" }),
        delta(11, { type: "text_end", contentIndex: 1, content: "甲甲" }),
        delta(12, { type: "done", reason: "stop", messageSummary: text }),
        event(13, { type: "message_end", message: text }),
        event(14, { type: "turn_end", message: text }),
        event(15, { type: "agent_end", messages: [text] }),
      ],
    );
    expect(model.at(0)).toMatchObject({
      kind: "message",
      ended: true,
      reason: "stop",
      summary: text,
      blocks: [{ text: "最终思考" }, { text: "甲甲" }],
    });
    expect(model.at(1)).toMatchObject({ kind: "status", event: { type: "turn_end" } });
    expect(model.at(2)).toMatchObject({ kind: "status", event: { type: "agent_end" } });
    expect(model.at(3)).toBeUndefined();
  });

  it("更换快照只保留新水位以后状态，不重用失效的消息或旧游标", () => {
    const model = new TranscriptModel();
    const old = { role: "user", messageId: "旧提问", text: "旧会话正文" };
    const cold = [{ role: "user", messageId: "冷历史", text: "已提交的正文" }];
    model.sync(session, cold, [event(4, { type: "message_end", message: old })]);
    const restored = [
      event(20, { type: "agent_pause", messages: [], yielded: false, awaiting: false }),
    ];
    model.sync(session, cold, restored);
    expect(model.indexOf(`message:${old.messageId}`)).toBe(-1);
    expect(model.at(0)).toMatchObject({ summary: cold[0] });
    expect(model.at(1)).toMatchObject({ kind: "status", event: { type: "agent_pause" } });
  });

  it("调用参数、流、中间工件和两个独立终态通道合在一张工具卡", () => {
    const model = new TranscriptModel();
    const call = { toolCallId: "工具甲", toolName: "read" };
    const content = ref("content", 400);
    const details = ref("details", 400);
    const before = ref("content", 100);
    const receipt = {
      role: "toolResult",
      messageId: `toolResult:${call.toolCallId}`,
      text: "工具回执",
    };
    const plan: AssistantMessageDelta = {
      type: "toolcall_end",
      contentIndex: 0,
      toolCall: { id: call.toolCallId, name: call.toolName, arguments: { path: "夹具.txt" } },
    };
    const stream = event(3, { type: "tool_stream_update", ...call, update: "参数流" });
    model.sync(
      session,
      [receipt],
      [
        delta(1, plan),
        event(2, { type: "tool_execution_start", ...call, args: { path: "夹具.txt" } }),
        stream,
        stream,
        event(4, { type: "tool_execution_update", ...call, artifacts: [before] }),
        event(5, {
          type: "tool_execution_end",
          ...call,
          isError: false,
          artifacts: [content, details],
        }),
        event(6, {
          type: "tool_execution_update",
          ...call,
          partialResult: { content: "迟到片段" },
        }),
        event(7, { type: "tool_execution_end", ...call, isError: true }),
        event(8, { type: "message_start", message: receipt }),
        event(9, { type: "message_end", message: receipt }),
      ],
    );
    const tool = model.at(1);
    if (tool?.kind !== "tool") throw new Error("应该存在合并后的工具卡");
    expect(tool).toMatchObject({
      args: { value: { path: "夹具.txt" } },
      settled: "completed",
      stream: [{ cursor: 3, payload: { value: "参数流" } }],
      final: { content: { ref: content }, details: { ref: details } },
      receipt: { summary: receipt, started: true, ended: true },
    });
    expect(Array.from(tool.earlier?.values() ?? [])).toEqual([before]);
    expect(model.at(2)).toBeUndefined();
  });
});
