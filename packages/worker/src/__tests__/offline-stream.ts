/** 可在受管 SDK 版本探针之间复用的确定性模型流。 */
import assert from "node:assert/strict";
import type { StreamFn } from "@oh-my-pi/pi-agent-core";
import {
  type AssistantMessage,
  createAssistantMessageEventStream,
  type Model,
} from "@oh-my-pi/pi-ai";

/** 构造 SDK 可消费的助手消息。 */
export function offlineAssistant(
  model: Model,
  stopReason: AssistantMessage["stopReason"],
): AssistantMessage {
  return {
    role: "assistant",
    content: [],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason,
    timestamp: Date.now(),
  };
}

/** 温和的默认应答，产生真实的增量并由 SDK 持久化。 */
export const offlineReply: StreamFn = (model) => {
  const stream = createAssistantMessageEventStream();
  const message = offlineAssistant(model, "stop");
  const text = "离线处理完成。";
  stream.push({ type: "start", partial: message });
  message.content.push({ type: "text", text });
  stream.push({ type: "text_start", contentIndex: 0, partial: message });
  stream.push({ type: "text_delta", contentIndex: 0, delta: text, partial: message });
  stream.push({ type: "text_end", contentIndex: 0, content: text, partial: message });
  stream.push({ type: "done", reason: "stop", message });
  return stream;
};

/** 发起一次原生读取；第二次模型请求只返回正常终态。 */
export const readTool: StreamFn = (model, context, options) => {
  assert.deepEqual(context.tools?.map((tool) => tool.name).sort(), ["ask", "glob", "grep", "read"]);
  const last = context.messages.at(-1);
  if (last?.role === "toolResult") return offlineReply(model, context, options);
  const remote = last?.role === "user" && JSON.stringify(last.content).includes("尝试远程读取");
  const message = offlineAssistant(model, "toolUse");
  const stream = createAssistantMessageEventStream();
  const call = {
    type: "toolCall" as const,
    id: remote ? "read-remote-fixture" : "read-fixture",
    name: "read",
    arguments: { path: remote ? "https://127.0.0.1:1/not-allowed" : "sample.txt" },
  };
  stream.push({ type: "start", partial: message });
  message.content.push(call);
  stream.push({ type: "toolcall_start", contentIndex: 0, partial: message });
  stream.push({ type: "toolcall_end", contentIndex: 0, toolCall: call, partial: message });
  stream.push({ type: "done", reason: "toolUse", message });
  return stream;
};
