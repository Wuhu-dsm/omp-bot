/** 以受限 SDK 的真实回环请求及持久化会话验证计划审批和目标续跑。 */
import { expect } from "bun:test";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { EventBody } from "@omp-bot/protocol";
import { isolatedSession } from "../__tests__/isolated-session.ts";
import { OmpSdkAdapter } from "./sdk-adapter.ts";

const scenario = isolatedSession(import.meta.path);
const model = { provider: "mode-loopback", modelId: "mode-test" };
const planTitle = "本地回环计划";
const planDraft = "# 验证不自动派发\n\n保留这份已批准编辑稿。";

/** 回环只响应标准补全请求，模型事件真实通过 SDK 解析与授权。 */
interface Outbound {
  /** 本次请求选择的模型。 */ model: string;
  /** 模型收到的会话内容。 */ messages: Array<{ role: string; content: unknown }>;
  /** 按当前模式投影的工具。 */ tools?: Array<{ function: { name: string } }>;
}

function completion(body: Outbound, index: number, tool?: { name: string; args: object }): Response {
  const delta = tool
    ? { tool_calls: [{ index: 0, id: `mode_call_${index}`, type: "function", function: { name: tool.name, arguments: JSON.stringify(tool.args) } }] }
    : { content: `回环答复 ${index}：本轮已检查上下文，保留计划所需的前置记录。` };
  const frame = (part: object, finish_reason: string | null) => `data: ${JSON.stringify({
    id: `mode-reply-${index}`, object: "chat.completion.chunk", created: 1, model: body.model,
    choices: [{ index: 0, delta: part, finish_reason }],
  })}\n\n`;
  return new Response(frame({ role: "assistant" }, null) + frame(delta, null) + frame({}, tool ? "tool_calls" : "stop") + "data: [DONE]\n\n",
    { headers: { "Content-Type": "text/event-stream" } });
}

async function fixture(root: string, respond: (body: Outbound, index: number) => Response | Promise<Response>) {
  const cwd = join(root, "ws");
  const agentDir = join(root, "agent");
  await Promise.all([mkdir(cwd), mkdir(agentDir, { recursive: true })]);
  const requests: Outbound[] = [];
  const events: EventBody[] = [];
  let nextEvent = Promise.withResolvers<void>();
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    if (req.method !== "POST" || new URL(req.url).pathname !== "/v1/chat/completions") return new Response(null, { status: 404 });
    const body = await req.json() as Outbound;
    // 启动和清空后的能力探测没有桌面工具目录或原生摘要系统指令，不计为模型轮。
    const chat = body.tools?.some(tool => tool.function.name === "read");
    const summary = body.messages.some(message => message.role !== "user" &&
      JSON.stringify(message.content).includes("Summarize user–AI coding-assistant conversations"));
    if (!chat && !summary) return completion(body, 0);
    requests.push(body);
    return respond(body, requests.length);
  } });
  const sdk = new OmpSdkAdapter({ cwd, agentDir, requireS2: true, onEvent(event) {
    events.push(event);
    nextEvent.resolve();
    nextEvent = Promise.withResolvers<void>();
  }, onUiRequest: async () => ({ cancelled: true }) });
  const close = async () => {
    try { await sdk.dispose(); } finally { await server.stop(true); }
  };
  try {
    await Bun.write(join(agentDir, "models.yml"), JSON.stringify({ providers: { [model.provider]: {
      api: "openai-completions", baseUrl: `${server.url.origin}/v1`, apiKey: "local-mode-fixture-only",
      models: [{ id: model.modelId, name: model.modelId, contextWindow: 128_000, maxTokens: 4096, supportsTools: true }],
    } } }));
    await Bun.write(join(agentDir, "config.yml"), JSON.stringify({
      compaction: { keepRecentTokens: 128, methodOrder: ["soft"] }, retry: { enabled: false },
      eval: { py: false }, rules: { enabled: false }, skills: { enabled: false },
    }));
    await sdk.initSession({ ...model, ephemeral: false, localOnly: true });
    const send = (message: string) => sdk.prompt({ message, startedAt: Date.now(), permission: "yolo" });
    const until = async <T>(description: string, read: () => T | undefined): Promise<T> => {
      const timeout = AbortSignal.timeout(5_000);
      const expired = once(timeout, "abort");
      while (true) {
        const result = read();
        if (result !== undefined) return result;
        if (timeout.aborted) throw new Error(`等待超时：${description}；事件=${events.map(e => e.type).join(",")}；请求=${JSON.stringify(trace())}`);
        await Promise.race([nextEvent.promise, expired]);
      }
    };
    const trace = () => requests.map(request => ({
      roles: request.messages?.map(message => message.role),
      tools: request.tools?.map(tool => tool.function.name),
    }));
    return { sdk, requests, events, send, until, close, trace };
  } catch (error) { await close(); throw error; }
}

scenario("目标实际续轮", "普通空轮可续一次，空续轮停止；用户介入后工具进展仍可继续", async root => {
  const fx = await fixture(root, (body, index) => completion(body, index,
    index === 4 ? { name: "read", args: { path: "progress.txt" } } : undefined));
  try {
    await Bun.write(join(root, "ws", "progress.txt"), "可核对的真实工具进展");
    await fx.sdk.goalAction({ op: "create", objective: "核对内部续跑提示不作为用户消息展示" });
    for (const { text, turns, requests } of [
      { text: "用户第一轮", turns: 2, requests: 2 },
      { text: "用户介入轮", turns: 5, requests: 6 },
    ]) {
      await fx.send(text);
      await fx.until("原生续轮结束", () => fx.events.filter(e => e.type === "agent_end").length >= turns ? true : undefined);
      // 这里检验真实时钟没有再派发；仅等任意一个事件不能证明下一次请求不会出现。
      await Bun.sleep(450);
      expect({ count: fx.requests.length, trace: JSON.stringify(fx.trace()) }).toMatchObject({ count: requests });
      expect(fx.sdk.getState().goal).toMatchObject({ turns, status: "active" });
    }
    const visibleUsers = fx.events.filter(e => e.type === "message_end" && e.role === "user");
    expect(visibleUsers).toHaveLength(2);
    expect(fx.events.filter(e => e.type === "tool_end" && e.toolName === "read").map(e => e.isError === true)).toEqual([false]);
    expect(fx.requests.every(request => request.tools?.some(tool => tool.function.name === "goal"))).toBe(true);
  } finally { await fx.close(); }
});

scenario("计划保留与清空", "真实执行请求接收最新批准稿，忙态不清空，成功后恢复工具并保留会话", async root => {
  const busy = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let writeRequested = false;
  const fx = await fixture(root, async (body, index) => {
    if (index === 4) {
      busy.resolve();
      await release.promise;
    }
    if (index === 1 || index === 3) return completion(body, index, { name: "propose", args: { title: planTitle } });
    if (!writeRequested && JSON.stringify(body.messages).includes("本次独有稿 execute") &&
        !body.tools?.some(tool => tool.function.name === "propose")) {
      writeRequested = true;
      return completion(body, index, { name: "write", args: { path: "executed.txt", content: "已通过执行工具写入" } });
    }
    return completion(body, index);
  });
  try {
    const original = fx.sdk.getState();
    for (const [index, choice] of (["keep", "execute"] as const).entries()) {
      const editedContent = `# 本次独有稿 ${choice}\n\n这是实际发给模型的最新批准内容。`;
      await fx.sdk.planEnter();
      await fx.sdk.planUpdateDraft({ content: "# 已过时稿" });
      await fx.send(`审阅前第 ${index + 1} 轮`);
      const review = await fx.until("收到真实计划提案", () => fx.sdk.getState().plan?.review);
      const confirmation = { reviewId: review.reviewId, choice, editedContent };
      if (choice === "execute") {
        const active = fx.send("阻塞清空的在途轮次");
        await Promise.race([busy.promise, active.then(() => { throw new Error("在途请求未抵达回环"); })]);
        expect(await fx.sdk.planReviewResolve(confirmation)).toMatchObject({
          accepted: false, dispatched: false, plan: { status: "reviewing", review: { reviewId: review.reviewId, planContent: editedContent } },
        });
        expect(fx.requests).toHaveLength(4);
        release.resolve();
        await active;
      }
      expect(await fx.sdk.planReviewResolve(confirmation)).toMatchObject({ accepted: true, dispatched: true });
      expect(await fx.sdk.planReviewResolve(confirmation)).toMatchObject({ accepted: false, dispatched: false });
      const request = await fx.until("实际执行轮结束", () =>
        fx.events.filter(e => e.type === "agent_end").length >= (choice === "keep" ? 2 : 5) ? fx.requests.at(-1) : undefined);
      const transcript = JSON.stringify(request.messages);
      expect(transcript).toContain(`本次独有稿 ${choice}`);
      if (choice === "keep") expect(transcript).toContain("审阅前第 1 轮");
      else expect(transcript).not.toContain("审阅前第 2 轮");
      expect(request.tools?.map(tool => tool.function.name)).not.toContain("propose");
      expect(fx.sdk.getState()).toMatchObject({ sessionId: original.sessionId, sessionFile: original.sessionFile });
    }
    expect(fx.events.filter(e => e.type === "tool_end" && e.toolName === "write")).toMatchObject([{ isError: false }]);
    expect(await Bun.file(join(root, "ws", "executed.txt")).text()).toBe("已通过执行工具写入");
    expect(fx.events.filter(e => e.type === "agent_end")).toHaveLength(5);
  } finally { release.resolve(); await fx.close(); }
});

for (const action of ["失败", "取消"] as const) scenario(`计划压缩${action}`, "保留批准引用，不启动执行轮，真实停止入口可取消摘要请求", async root => {
  const summarize = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const fx = await fixture(root, async (body, index) => {
    if (index === 3) return completion(body, index, { name: "propose", args: { title: planTitle } });
    if (index >= 4 && !body.tools?.length) {
      summarize.resolve();
      if (action === "取消") await release.promise;
      return Response.json({ error: { message: "本地摘要供应商拒绝请求" } }, { status: 400 });
    }
    return completion(body, index);
  });
  try {
    const seed = (round: string) => `${round}检查记录：\n${Array.from({ length: 60 }, (_, i) => `${round}检查项 ${i + 1}：列出该项的范围、边界和验收指标。`).join("\n")}`;
    await fx.send(seed("第一轮"));
    await fx.send(seed("第二轮"));
    await fx.sdk.planEnter();
    await fx.sdk.planUpdateDraft({ content: "# 初稿" });
    await fx.send("请提交当前计划");
    const review = await fx.until("模型通过 propose 提交审阅", () => fx.sdk.getState().plan?.review);
    const confirmation = { reviewId: review.reviewId, choice: "compact" as const, editedContent: planDraft };
    const result = fx.sdk.planReviewResolve(confirmation);
    await Promise.race([summarize.promise, result.then(value => { throw new Error(`未发摘要请求：${JSON.stringify(value)}`); })]);
    if (action === "取消") expect(await fx.sdk.abort()).toBe(true);
    expect(await result).toMatchObject({
      accepted: true, dispatched: false, notice: expect.stringContaining(action === "取消" ? "压缩已取消" : "压缩失败"),
      plan: { status: "inactive", approvedPlanFilePath: review.planFilePath },
    });
    expect(await fx.sdk.planReviewResolve(confirmation)).toMatchObject({ accepted: false, dispatched: false });
    // 原生摘要可在供应商兼容路径内尝试多次，不能把摘要请求当成批准后的执行轮。
    expect(fx.requests.filter(request => request.tools?.length)).toHaveLength(3);
    const file = fx.sdk.getState().sessionFile!;
    await fx.sdk.initSession({ ...model, ephemeral: false, localOnly: true, sessionPath: file });
    expect(fx.sdk.getState().plan).toMatchObject({ status: "inactive", approvedPlanFilePath: review.planFilePath });
    expect(await fx.sdk.planSave({ targetPath: "approved.md" })).toMatchObject({ bytes: Buffer.byteLength(planDraft) });
  } finally { release.resolve(); await fx.close(); }
});
