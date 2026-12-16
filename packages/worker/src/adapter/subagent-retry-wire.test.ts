import { expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDesktopSession } from "./session-bootstrap.ts";

const title = "原生会话接管并发准入限流";
const provider = "retry-loopback-fixture";
const model = "retry-fixture";

it(title, async () => {
  const isolated = process.env.OMP_RETRY_WIRE_TEST_ROOT;
  if (!isolated) {
    const root = await mkdtemp(join(tmpdir(), "omp-retry-wire-"));
    try {
      const child = Bun.spawnSync([process.execPath, "--no-env-file", "test", import.meta.path, "--test-name-pattern", title], {
        env: { ...process.env, OMP_RETRY_WIRE_TEST_ROOT: root },
      });
      if (child.exitCode !== 0) throw new Error(child.stderr.toString() + child.stdout.toString());
    } finally { await rm(root, { recursive: true, force: true }); }
    return;
  }
  let failures = 1;
  const attempts: number[] = [];
  const events: string[] = [];
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/v1/models") return Response.json({ data: [{ id: model }] });
    if (path !== "/v1/chat/completions") return new Response(null, { status: 404 });
    const { messages, tools } = await request.json() as {
      /** 本轮请求的聊天记录。 */ messages: { /** 原生聊天角色。 */ role: string; /** 消息正文。 */ content: unknown }[];
      /** 主执行请求带真实的工具目录；标题等附属请求不会计入。 */ tools?: unknown[];
    };
    const prompt = JSON.stringify(messages.findLast(message => message.role === "user")?.content);
    if (!tools?.length || (!prompt?.includes("隔离端点恢复") && !prompt?.includes("隔离端点耗尽"))) {
      return Response.json({ error: { message: "隔离夹具不提供其他请求" } }, { status: 400 });
    }
    if (failures-- > 0) {
      attempts.push(429);
      return Response.json({ error: { message: "Concurrent requests limit exceeded", rate_limit_type: "max_parallel_requests" } },
        { status: 429, headers: { "retry-after": "0.05", rate_limit_type: "max_parallel_requests" } });
    }
    attempts.push(200);
    const chunk = { id: "retry-loopback", object: "chat.completion.chunk", created: 1, model,
      choices: [{ index: 0, delta: { role: "assistant", content: "测试端点已恢复" }, finish_reason: "stop" }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  } });
  try {
    await Bun.write(join(isolated, "models.yml"), JSON.stringify({ providers: { [provider]: {
      api: "openai-completions", apiKey: "local-fixture", baseUrl: `${server.url.origin}/v1`, models: [{ id: model, name: model }],
    } } }));
    await Bun.write(join(isolated, "config.yml"), JSON.stringify({ retry: { enabled: true, maxRetries: 2, baseDelayMs: 50, modelFallback: false } }));
    const { session, toolPolicy } = await openDesktopSession({ cwd: isolated, agentDir: isolated,
      onUiRequest: async () => ({ cancelled: true }), onEvent() {} }, { ephemeral: true, provider, modelId: model });
    const off = session.subscribe(event => {
      if (event.type === "auto_retry_start") events.push(`等待:${event.attempt}:${event.maxAttempts}:${attempts.length}:${event.delayMs > 0}`);
      if (event.type === "auto_retry_end") events.push(`结束:${event.success}:${attempts.length}`);
    });
    try {
      await session.prompt("隔离端点恢复", { runCommands: false });
      await session.waitForIdle();
      expect({ attempts, events }).toEqual({ attempts: [429, 200], events: ["等待:1:2:1:true", "结束:true:2"] });
      failures = 3;
      events.length = 0;
      attempts.length = 0;
      await session.prompt("隔离端点耗尽", { runCommands: false });
      await session.waitForIdle();
      expect({ attempts, events }).toEqual({ attempts: [429, 429, 429],
        events: ["等待:1:2:1:true", "等待:2:2:2:true", "结束:false:3"] });
    } finally { off(); toolPolicy.dispose(); await session.dispose(); }
  } finally { await server.stop(true); }
}, 15_000);
