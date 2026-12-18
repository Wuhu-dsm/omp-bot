import { expect, test } from "bun:test";
import type { AssistantMessage } from "@oh-my-pi/pi-ai";
import { setStreamingPartialJson } from "@oh-my-pi/pi-ai/utils/block-symbols";
import { WriteDraft } from "./write-draft.ts";

function frame(draft: WriteDraft, id: string, json: string, name = "write") {
  const call = { type: "toolCall" as const, id, name, arguments: {} };
  setStreamingPartialJson(call, json);
  const message: AssistantMessage = {
    role: "assistant", content: [call], api: "openai-completions", provider: "openai", model: "fixture",
    timestamp: 1, stopReason: "toolUse", usage: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 3,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
  return draft.observe({ type: "message_update", message,
    assistantMessageEvent: { type: "toolcall_delta", contentIndex: 0, partial: message, delta: json.slice(-1) } });
}

test("短 Write 增量不等待完整 JSON，跨块转义、CRLF 和尾换行不多计，IPC 不含路径或草稿", () => {
  const draft = new WriteDraft();
  const start = '{"path":"private.txt","content":"';
  expect(frame(draft, "a", start)).toBeUndefined();
  const first = start + 'secret\\\\n';
  expect(frame(draft, "a", first)).toEqual({ type: "message_delta", role: "assistant", deltaKind: "tool_call",
    toolName: "write", toolCallId: "a", writeLines: 1 });
  expect(frame(draft, "a", first + '\\r\\')).toBeUndefined();
  expect(frame(draft, "a", first + '\\r\\n')).toBeUndefined();
  expect(frame(draft, "a", first + '\\r\\n\\n新行\\n')).toMatchObject({ writeLines: 3 });
  expect(frame(draft, "a", start + '修订')).toMatchObject({ writeLines: 1 });
});

test("交错调用分别解码，内部消息和其他工具不报文件进度，中止后不沿用旧计数", () => {
  const draft = new WriteDraft();
  const json = '{"path":"a.txt","content":"甲\\n乙';
  expect(frame(draft, "a", json)?.writeLines).toBe(2);
  expect(frame(draft, "b", json)?.writeLines).toBe(2);
  expect(frame(draft, "a", json + '\\n丙')?.writeLines).toBe(3);
  expect(frame(draft, "c", json.replace('a.txt', 'agent://peer'))).toBeUndefined();
  expect(frame(draft, "d", json, "edit")).toBeUndefined();
  draft.observe({ type: "agent_end", messages: [] });
  expect(frame(draft, "a", json + '\\n丙')?.writeLines).toBe(3);
});
