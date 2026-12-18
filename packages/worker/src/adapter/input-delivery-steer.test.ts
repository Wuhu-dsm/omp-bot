/** Worker 真会话：原生准备、入队、送达与请求失败使用不同信号。 */
import { expect } from "bun:test";
import { join } from "node:path";
import type { EventBody, SessionPromptParams } from "@omp-bot/protocol";
import { isolatedSession } from "../__tests__/isolated-session.ts";
import { OmpSdkAdapter } from "./sdk-adapter.ts";
import { textContent } from "./session-events.ts";

const test = isolatedSession(import.meta.path);

test("B1", "准备期间停止或旧轮结束会归还附件，真实入队后不会因晚到错误重放", async root => {
  const provider = "steer-fixture", modelId = "loopback";
  const events: EventBody[] = [];
  const requests: { text: string; images: number }[] = [];
  let wire = { started: Promise.withResolvers<void>(), release: Promise.withResolvers<void>() };
  let head = "等待首轮";
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    if (request.method !== "POST") return Response.json({ data: [{ id: modelId }] });
    const body = await request.json() as { messages: { role: string; content: unknown }[] };
    const content = body.messages.findLast(item => item.role === "user")?.content;
    const text = textContent(content)?.replace(/^<system-reminder>[\s\S]*?<\/system-reminder>/u, "") ?? "";
    if (text.startsWith(head) || text.includes("原附件插话")) requests.push({ text,
      images: Array.isArray(content) ? content.filter(part => part.type === "image_url").length : 0 });
    if (text.startsWith(head)) {
      wire.started.resolve();
      await wire.release.promise;
    }
    const chunk = { id: "steer", object: "chat.completion.chunk", created: 1, model: modelId,
      choices: [{ index: 0, delta: { role: "assistant", content: "已回复" }, finish_reason: "stop" }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } });
  } });
  await Bun.write(join(root, "models.yml"), JSON.stringify({ providers: { [provider]: {
    api: "openai-completions", apiKey: "fixture-key", baseUrl: `${server.url.origin}/v1`, models: [{ id: modelId, name: modelId, input: ["text", "image"] }],
  } } }));
  await Bun.write(join(root, "config.yml"), JSON.stringify({ secrets: { enabled: "auto" }, retry: { enabled: false },
    rules: { enabled: false }, skills: { enabled: false } }));
  const pixel = join(root, "原图.png");
  await Bun.write(pixel, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==", "base64"));
  const steer: SessionPromptParams = { message: "原附件插话 chillax @s:hold", streamingBehavior: "steer",
    attachments: [{ kind: "image", path: pixel, name: "原图.png" }], imagePositions: [{ index: 0, offset: 5 }] };
  const adapter = new OmpSdkAdapter({ cwd: root, agentDir: root, requireS2: true, onUiRequest: async () => ({ cancelled: true }),
    onEvent: event => events.push(event) });
  let nativeGate: ReturnType<typeof Promise.withResolvers<void>> | undefined;
  try {
    await adapter.initSession({ provider, modelId, ephemeral: false, deferProviderRefresh: false });
    const session = adapter["session"]!;
    const actualPrompt = session.prompt.bind(session);
    await expect(adapter.prompt(steer)).rejects.toThrow("本轮已结束");
    expect(requests).toEqual([]);

    let expiredId: string | undefined;
    for (const stopped of [true, false]) {
      head = stopped ? "等待停止" : "等待正常结束";
      wire = { started: Promise.withResolvers<void>(), release: Promise.withResolvers<void>() };
      const primary = adapter.prompt({ message: head, startedAt: Date.now() });
      await Promise.race([wire.started.promise, primary.then(() => { throw new Error("首轮未发送到回环模型"); })]);
      expiredId = events.findLast(event => event.type === "agent_start")?.turnId;
      const nativeEntered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
      nativeGate = release;
      // 只延迟 SDK 在原生预处理中的一个 await，不提供值、不替换 prompt 或队列实现。
      session.activateNamedSecret = async () => { nativeEntered.resolve(); await release.promise; return undefined; };
      const rejected = adapter.prompt({ ...steer, steerTurnId: expiredId }).then(() => undefined, (error: Error) => error);
      await Promise.race([nativeEntered.promise, rejected.then(error => { throw error ?? new Error("未作预处理即受理"); })]);
      const stopping = stopped ? adapter.abort() : undefined;
      wire.release.resolve();
      // 原生在预处理未返回时保留运行槽，但模型流及首轮提交已经可以收尾。
      await session.waitForStreamEnd();
      release.resolve();
      const [, , error] = await Promise.all([primary, stopping, rejected]);
      expect(error?.message).toContain(stopped ? "消息已被取消" : "本轮已结束");
      expect(requests.filter(item => item.text.includes("原附件插话"))).toEqual([]);
      expect(session.getQueuedMessages().steering).toEqual([]);
    }

    head = "等待正式接收";
    wire = { started: Promise.withResolvers<void>(), release: Promise.withResolvers<void>() };
    const primary = adapter.prompt({ message: head, startedAt: Date.now() });
    await Promise.race([wire.started.promise, primary.then(() => { throw new Error("首轮未发送到回环模型"); })]);
    const steerTurnId = events.findLast(event => event.type === "agent_start")?.turnId;
    // 磁盘快照或 IPC 延迟到下一轮：相同模型、同一会话也不得把附件投给当前新轮。
    await expect(adapter.prompt({ ...steer, steerTurnId: expiredId })).rejects.toThrow("本轮已结束");
    expect(session.getQueuedMessages().steering).toEqual([]);
    session.prompt = async (text, options) => {
      const forwarded = await actualPrompt(text, options);
      if (options?.streamingBehavior === "steer") throw new Error("入队后的回执故障");
      return forwarded;
    };
    await expect(adapter.prompt({ ...steer, steerTurnId, message: "原附件插话 chillax" })).resolves.toBe(false);
    expect(events.some(event => event.message?.includes("插话已入队，后续处理出错"))).toBe(true);
    wire.release.resolve();
    await expect(primary).resolves.toBe(true);
    const delivered = requests.filter(item => item.text.includes("原附件插话"));
    expect(delivered).toEqual([{ text: expect.stringMatching(/原附件插话.*chillax/su), images: 1 }]);
    expect(session.messages.filter(message => message.role === "custom" && message.customType === "chillax-notice")).toHaveLength(1);
    const settled = events.findLast(event => event.type === "agent_end")?.settlement;
    const inserted = settled?.userEntryIds?.[1];
    expect(inserted).toBeString();
    expect(settled?.inputs).toMatchObject([{ entryId: inserted,
      items: [{ kind: "image", name: "原图.png", delivery: "original", offset: 5 }] }]);
  } finally {
    nativeGate?.resolve();
    wire.release.resolve();
    try { await adapter.dispose(); } finally { await server.stop(true); }
  }
});
