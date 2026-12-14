/** 仅替换模型传输：主流可控完成，压缩支流在真实请求边界等待 AbortSignal。 */
import assert from "node:assert/strict";
import type { StreamFn } from "@oh-my-pi/pi-agent-core";
import { createAssistantMessageEventStream } from "@oh-my-pi/pi-ai";
import { offlineAssistant, offlineReply } from "./offline-stream.js";

export const historyPrompt = "先保存一轮隔离历史";
export const activePrompt = "当前一轮应先结束，再处理队列";
export const queuedPrompt = "独立的队列验收标记";
export const compactionUrl = "https://queue-compaction.invalid/v1";

/** 提取模型上下文、SDK 事件与 JSONL 中共同的用户文本。 */
export function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  assert(Array.isArray(content));
  return content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("");
}

/** 离线主流记录真实请求；压缩的 HTTP 调用单独计数，不充当用户投递。 */
export function queueTransport() {
  const mainEntered = Promise.withResolvers<void>();
  const mainReleased = Promise.withResolvers<void>();
  const compactionEntered = Promise.withResolvers<void>();
  const requests: string[][] = [];
  const compactions: string[] = [];
  const unexpected: string[] = [];
  let abortedCompactions = 0;
  const now = Date.now;
  const fetchOnline = globalThis.fetch;
  globalThis.fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url !== `${compactionUrl}/chat/completions`) {
        unexpected.push(url);
        throw new Error(`队列验收禁止联网：${url}`);
      }
      Date.now = now;
      const body = init?.body;
      assert(typeof body === "string", "原生压缩必须构建实际请求");
      compactions.push(body);
      const signal = init?.signal;
      assert(signal && !signal.aborted);
      const { promise, reject } = Promise.withResolvers<Response>();
      signal.addEventListener(
        "abort",
        () => {
          abortedCompactions++;
          reject(signal.reason);
        },
        { once: true },
      );
      compactionEntered.resolve();
      return promise;
    },
    { preconnect: () => {} },
  );

  const streamFn: StreamFn = async (model, context, options) => {
    const users = context.messages.flatMap((message) =>
      message.role === "user" ? [messageText(message.content)] : [],
    );
    const secondRequest = requests.length === 1;
    requests.push(users);
    if (!secondRequest) return offlineReply(model, context, options);
    assert.equal(users.at(-1), activePrompt);
    const reply = offlineAssistant(model, "stop");
    reply.content.push({ type: "text", text: "当前轮离线完成。" });
    mainEntered.resolve();
    await mainReleased.promise;
    const stream = createAssistantMessageEventStream();
    stream.push({ type: "start", partial: reply });
    stream.push({ type: "done", reason: "stop", message: reply });
    return stream;
  };

  return {
    streamFn,
    requests,
    compactions,
    unexpected,
    mainEntered: mainEntered.promise,
    compactionEntered: compactionEntered.promise,
    assertDelivery: (expectedRequests: number) => {
      assert.equal(requests.length, expectedRequests, JSON.stringify(requests));
      assert.equal(
        requests.filter((users) => users.some((text) => text.endsWith(queuedPrompt))).length,
        1,
        JSON.stringify(requests),
      );
      assert(requests.at(-1)?.at(-1)?.endsWith(queuedPrompt));
      assert.equal(compactions.length, 1);
      assert.equal(abortedCompactions, 1);
      assert.deepEqual(unexpected, []);
    },
    releaseWithExpiredContext: () => {
      // 无需实际等待缓存到期；进入压缩传输后立即恢复真实时钟。
      Date.now = () => now() + 86_400_000;
      mainReleased.resolve();
    },
    releaseMain: mainReleased.resolve,
    restore: () => {
      Date.now = now;
      globalThis.fetch = fetchOnline;
    },
  };
}
