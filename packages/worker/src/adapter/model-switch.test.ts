/** 同一会话内切换模型的 Worker 侧复现与回归测试（覆盖空闲/跨供应商切模、不兼容参数温和回落、无鉴权与 SDK 通知中文化）。 */
import { describe, expect, test } from "bun:test";
import { createServer } from "node:http";
import { once } from "node:events";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { EventBody } from "@omp-bot/protocol";
import { isolatedSession } from "../__tests__/isolated-session.ts";
import { OmpSdkAdapter } from "./sdk-adapter.ts";
import { localizeSdkError, localizeSdkNotice } from "./sdk-messages.ts";
import { SessionEvents } from "./session-events.ts";

interface MockStep {
  /** 本次响应返回的文本片段。 */ parts?: string[];
  /** 等待外部放行后再完成流式响应，用于复现运行中切模。 */ waitFor?: Promise<void>;
}

/** 启动可控的多供应商 OpenAI Completions 测试桩，记录每个请求实际命中的路径、模型与参数。 */
async function startMultiProviderStub(agentDir: string) {
  const queue: MockStep[] = [];
  const calls: Array<{ url: string; model: string; reasoningEffort?: unknown; auth?: string }> = [];
  const server = createServer(async (req, res) => {
    if (req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "alpha-think" }, { id: "alpha-fast" }, { id: "beta-plain" }, { id: "beta-think" }] }));
      return;
    }
    let raw = "";
    req.setEncoding("utf8");
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw) as {
      model: string;
      reasoning_effort?: unknown;
      tools?: unknown[];
      messages?: Array<{ role: string; content: unknown }>;
    };
    const lastContent = JSON.stringify(body.messages?.at(-1)?.content ?? "");
    const isTitle = lastContent.includes("<title-request>")
      || (!body.tools?.length && body.messages?.some(m => m.role === "system" && JSON.stringify(m.content).includes("<title>")));
    const isProbe = !body.tools?.length && body.messages?.length === 1 && body.messages[0]?.role === "user";
    let step: MockStep | undefined;
    if (isTitle) {
      step = { parts: ["<title>模型切换测试</title>"] };
    } else if (isProbe) {
      step = { parts: ["ok"] };
    } else {
      calls.push({
        url: req.url ?? "",
        model: body.model,
        reasoningEffort: body.reasoning_effort,
        auth: req.headers.authorization,
      });
      step = queue.shift() ?? { parts: [`来自 ${body.model} 的回复`] };
    }
    if (step.waitFor) await step.waitFor;
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
    const id = `chatcmpl-${calls.length}`;
    const send = (delta: Record<string, unknown>, finishReason: string | null = null) => {
      res.write(`data: ${JSON.stringify({
        id,
        model: body.model,
        created: Math.floor(Date.now() / 1000),
        object: "chat.completion.chunk",
        choices: [{ index: 0, finish_reason: finishReason, delta }],
        ...(finishReason ? { usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 } } : {}),
      })}\n\n`);
    };
    send({ role: "assistant" });
    for (const part of step.parts ?? ["ok"]) send({ content: part });
    send({}, "stop");
    res.end("data: [DONE]\n\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as { port: number }).port;
  await fs.writeFile(path.join(agentDir, "config.yml"), "retry:\n  enabled: false\ntitle:\n  icons: boring\n");
  await fs.writeFile(path.join(agentDir, "models.yml"), JSON.stringify({
    providers: {
      providerA: {
        api: "openai-completions",
        baseUrl: `http://127.0.0.1:${port}/a/v1`,
        apiKey: "key-provider-a",
        authHeader: true,
        models: [
          {
            id: "alpha-think",
            name: "Alpha Think",
            reasoning: true,
            contextWindow: 64000,
            maxTokens: 4096,
            thinking: { mode: "effort", efforts: ["low", "high", "max"], defaultLevel: "high" },
            compat: { supportsReasoningEffort: true, reasoningEffortMap: { low: "low", high: "high", max: "max" } },
          },
          {
            id: "alpha-fast",
            name: "Alpha Fast",
            reasoning: false,
            contextWindow: 32000,
            maxTokens: 4096,
          },
        ],
      },
      providerB: {
        api: "openai-completions",
        baseUrl: `http://127.0.0.1:${port}/b/v1`,
        apiKey: "key-provider-b",
        authHeader: true,
        models: [
          {
            id: "beta-plain",
            name: "Beta Plain",
            reasoning: false,
            contextWindow: 128000,
            maxTokens: 4096,
          },
          {
            id: "beta-think",
            name: "Beta Think",
            reasoning: true,
            contextWindow: 128000,
            maxTokens: 4096,
            thinking: { mode: "effort", efforts: ["low", "medium"], defaultLevel: "medium" },
            compat: { supportsReasoningEffort: true, reasoningEffortMap: { low: "low", medium: "medium" } },
          },
        ],
      },
    },
  }));
  return {
    queue,
    calls,
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}

describe("同一会话切换模型 Worker 集成测试", () => {
  const scenario = isolatedSession(import.meta.path);
  scenario("空闲切模", "同供应商与跨供应商切模（思考↔非思考），不兼容旧思考/速度参数温和回落并在下轮立即生效", async root => {
    const cwd = path.join(root, "ws");
    const agentDir = path.join(root, "agent");
    await fs.mkdir(cwd, { recursive: true });
    await fs.mkdir(agentDir, { recursive: true });
    const stub = await startMultiProviderStub(agentDir);
    const events: EventBody[] = [];
    const adapter = new OmpSdkAdapter({
      cwd,
      agentDir,
      requireS15: true,
      onEvent: (event) => events.push(event),
      onUiRequest: async () => ({ cancelled: true }),
    });
    try {
      await adapter.initSession({ provider: "providerA", modelId: "alpha-think", ephemeral: false });
      stub.queue.push({ parts: ["第一轮完成"] }, { parts: ["第二轮完成"] }, { parts: ["第三轮完成"] }, { parts: ["第四轮完成"] });

      // Turn 1: providerA / alpha-think (high)
      expect(await adapter.prompt({
        provider: "providerA", modelId: "alpha-think", thinkingLevel: "high", message: "第一轮", startedAt: Date.now(),
      })).toBe(true);
      expect(stub.calls.at(-1)).toMatchObject({ url: "/a/v1/chat/completions", model: "alpha-think", reasoningEffort: "high" });

      // Turn 2: 同供应商切到非思考模型 alpha-fast，且携带过期的 thinkingLevel / modelSpeed -> 不得抛错，温和回落并生效
      expect(await adapter.prompt({
        provider: "providerA", modelId: "alpha-fast", thinkingLevel: "max", modelSpeed: "fast", message: "第二轮", startedAt: Date.now(),
      })).toBe(true);
      expect(stub.calls.at(-1)).toMatchObject({ url: "/a/v1/chat/completions", model: "alpha-fast" });
      expect(stub.calls.at(-1)?.reasoningEffort).toBeUndefined();
      expect(adapter.getState()).toMatchObject({ provider: "providerA", modelId: "alpha-fast" });
      expect(events.some((e) => e.type === "notice" && e.message?.includes("已按模型默认档位继续"))).toBe(true);

      // Turn 3: 跨供应商切到 providerB / beta-think (medium)
      expect(await adapter.prompt({
        provider: "providerB", modelId: "beta-think", thinkingLevel: "medium", message: "第三轮", startedAt: Date.now(),
      })).toBe(true);
      expect(stub.calls.at(-1)).toMatchObject({ url: "/b/v1/chat/completions", model: "beta-think", reasoningEffort: "medium" });
      expect(adapter.getState()).toMatchObject({ provider: "providerB", modelId: "beta-think" });

      // Turn 4: 跨供应商切到不支持思考的 beta-plain
      expect(await adapter.prompt({
        provider: "providerB", modelId: "beta-plain", message: "第四轮", startedAt: Date.now(),
      })).toBe(true);
      expect(stub.calls.at(-1)).toMatchObject({ url: "/b/v1/chat/completions", model: "beta-plain" });
      expect(adapter.getState()).toMatchObject({ provider: "providerB", modelId: "beta-plain" });

      // 全程不得向界面透出任何英文 notice
      const notices = events.filter((e) => e.type === "notice" && e.message);
      for (const n of notices) {
        expect(n.message).not.toMatch(/[A-Za-z]{4,}/);
      }
    } finally {
      await adapter.dispose();
      stub.close();
    }
  });

  scenario("切模缺凭据", "普通和计划内手动切换都保留原选择，不写错误模型记录，不向模型发送原文", async root => {
    const cwd = path.join(root, "ws");
    const agentDir = path.join(root, "agent");
    await fs.mkdir(cwd, { recursive: true });
    await fs.mkdir(agentDir, { recursive: true });
    const stub = await startMultiProviderStub(agentDir);
    const adapter = new OmpSdkAdapter({
      cwd,
      agentDir,
      requireS2: true,
      onEvent: () => {},
      onUiRequest: async () => ({ cancelled: true }),
    });
    try {
      const original = { provider: "providerA", modelId: "alpha-think" };
      const { sessionFile } = await adapter.initSession({ ...original, localOnly: true, ephemeral: false });
      await adapter.prompt({ message: "此前已完成的一轮", startedAt: Date.now() });
      for (const plan of [false, true]) {
        if (plan) await adapter.planEnter();
        await expect(adapter.prompt({
          provider: "openai", modelId: "gpt-4o", message: "尝试切到无鉴权内置模型", startedAt: Date.now(),
        })).rejects.toThrow("模型 openai/gpt-4o 未配置鉴权或凭证已失效，请检查供应商设置后重试");
        expect(adapter.getState()).toMatchObject(original);
      }
      await adapter.planExit();
      expect(stub.calls.map(call => call.model)).toEqual(["alpha-think"]);
      await adapter.dispose();
      const journal = await Bun.file(sessionFile!).text();
      expect(journal).not.toContain("openai/gpt-4o");
      expect(journal).not.toContain("尝试切到无鉴权内置模型");
    } finally {
      await adapter.dispose();
      stub.close();
    }
  });

  test("场景 C：SDK 英文 notice 与英文错误本地化为简体中文且保留模型标识", () => {
    const mapper = new SessionEvents(process.cwd());
    const fastRefused = mapper.map({
      type: "notice",
      level: "warning",
      message: "Priority/fast mode rejected for this model; retried without it. Fast mode is now off.",
      source: "priority",
    } as never);
    expect(fastRefused?.type).toBe("notice");
    expect(fastRefused?.message).toBe("当前模型暂不支持快速模式，已自动切回标准速度");

    expect(localizeSdkNotice("No available account offers the selected service tier for this model; running at standard speed until one does."))
      .toBe("暂无支持所选响应速度的账号，当前以标准速度运行");
    expect(localizeSdkError("No API key for anthropic/claude-sonnet-4-5"))
      .toBe("模型 anthropic/claude-sonnet-4-5 未配置鉴权或凭证已失效，请检查供应商设置后重试");
    expect(localizeSdkError("Agent is already processing a prompt"))
      .toBe("当前轮次尚未结束，请稍候或选择排队发送");
  });
});
