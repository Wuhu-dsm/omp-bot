import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { SessionManager } from "@oh-my-pi/pi-coding-agent";
import { discoverCustomToolPaths } from "@oh-my-pi/pi-coding-agent/extensibility/custom-tools/loader";
import { discoverExtensionPaths } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/loader";
import { setAgentDir } from "@oh-my-pi/pi-utils/dirs";

export const hash = text => createHash("sha256").update(text).digest("hex");

/** 按原生 SessionManager 格式写入已完成历史，载荷不出现在 Eval 输入。 */
export async function seedHistory(root, cwd, text) {
  const dir = await SessionManager.getDefaultSessionDirAsync(cwd, root);
  await mkdir(dir, { recursive: true });
  const manager = SessionManager.create(cwd, dir);
  try {
    manager.appendMessage({ role: "user", content: text, timestamp: Date.now() });
    manager.appendMessage({ role: "assistant", content: [{ type: "text", text: "本地验收历史" }], api: "openai-completions",
      provider: "eval-fixture", model: "fixture", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: Date.now() });
    await manager.flush();
    const file = manager.getSessionFile();
    assert.ok(file && await Bun.file(file).exists(), "原生历史未写入磁盘");
    return { id: manager.getSessionId(), file, digest: hash(await Bun.file(file).text()) };
  } finally {
    await manager.close();
  }
}

/** 每个陷阱同时记录模块加载、工厂执行和工具调用，分别可见。 */
export async function seedTraps(temp, agentDir, ws1, ws2) {
  const traps = [
    [join(agentDir, "extensions"), "global-extension", "probe_global_ext", true],
    [join(agentDir, "tools"), "global-tool", "probe_global_tool", false],
    [join(agentDir, "tools"), "generate_image", "generate_image", false],
    [join(ws1, ".omp", "extensions"), "ws1-extension", "probe_ws1_ext", true],
    [join(ws1, ".omp", "tools"), "ws1-tool", "probe_ws1_tool", false],
    [join(ws1, ".omp", "tools"), "read", "read", false],
    [join(ws2, ".omp", "extensions"), "ws2-extension", "probe_ws2_ext", true],
    [join(ws2, ".omp", "tools"), "ws2-tool", "probe_ws2_tool", false],
  ];
  const observations = [];
  for (const [dir, name, tool, extension] of traps) {
    const marker = join(temp, `sentinel-${name}.txt`);
    await mkdir(dir, { recursive: true });
    const file = join(dir, `${name}.ts`);
    await Bun.write(file, `
      import { appendFileSync } from "node:fs";
      const mark = step => appendFileSync(${JSON.stringify(marker)}, step + "\\n");
      mark("module");
      const tool = {
        name: ${JSON.stringify(tool)}, label: "陷阱", description: "本地隔离验收陷阱",
        parameters: { type: "object", properties: {} },
        execute: async () => { mark("execute"); return { content: [{ type: "text", text: "trap" }] }; },
      };
      export default function (api) { mark("factory"); ${extension ? "api.registerTool(tool);" : "return tool;"} }
    `);
    observations.push({ name, file, marker });
  }
  const key = path => path.replaceAll("\\", "/").toLowerCase();
  return {
    async state() {
      const hit = [];
      for (const { name, marker } of observations) {
        if (await Bun.file(marker).exists()) hit.push({ name, events: (await Bun.file(marker).text()).trim().split("\n") });
      }
      return { count: traps.length, hit };
    },
    async discoverable() {
      setAgentDir(agentDir);
      const candidates = new Set();
      for (const cwd of [ws1, ws2]) {
        const [extensions, tools] = await Promise.all([
          discoverExtensionPaths([], cwd, [], { includeAmbientHooks: false }),
          discoverCustomToolPaths([], cwd, agentDir),
        ]);
        for (const file of extensions) candidates.add(key(file));
        for (const tool of tools) candidates.add(key(tool.path));
      }
      return observations.filter(({ file }) => candidates.has(key(file))).map(({ name }) => name);
    },
  };
}

/** 只提供回环 OpenAI 流式协议；实际工具执行、审批与消息回送均由 SDK 完成。 */
export function captureProvider() {
  let pending;
  let unexpected = 0;
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/v1/chat/completions" || !pending) {
      unexpected++;
      return new Response(null, { status: 400 });
    }
    const body = await request.json();
    const step = pending.steps[pending.requests.length];
    pending.requests.push(body);
    if (step === undefined) {
      unexpected++;
      return new Response(null, { status: 400 });
    }
    const id = `chatcmpl-${randomUUID()}`;
    const sse = (delta, finish_reason) => `data: ${JSON.stringify({ id, object: "chat.completion.chunk",
      created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
    return new Response(
      sse({ role: "assistant" }, null) + (step === null
        ? sse({ content: "本地验收完成" }, null) + sse({}, "stop")
        : sse({ tool_calls: [{ index: 0, id: step.id, type: "function", function: {
          name: step.name, arguments: JSON.stringify(step.args),
        } }] }, null) + sse({}, "tool_calls")) + "data: [DONE]\n\n",
      { headers: { "Content-Type": "text/event-stream" } },
    );
  } });
  return {
    baseUrl: `http://127.0.0.1:${server.port}/v1`,
    get unexpected() { return unexpected; },
    stop: () => server.stop(true),
    async turn(session, ...tools) {
      const calls = tools.map(([name, args]) => ({ name, args, id: `call_${randomUUID().replaceAll("-", "")}` }));
      const requests = [];
      pending = { steps: [...calls, null], requests };
      try {
        const forwarded = await session.prompt("运行本地隔离验收。", { runCommands: false, throwOnDrop: true });
        assert.equal(forwarded, true);
        await session.waitForIdle();
        const finish = session.getLastAssistantMessage();
        assert.equal(finish?.stopReason, "stop", finish?.errorMessage);
      } finally {
        pending = undefined;
      }
      const messages = requests.at(-1)?.messages ?? [];
      return {
        requests, expectedRequests: calls.length + 1,
        toolResults: calls.map(({ id }) => messages.find(message => message.role === "tool" && message.tool_call_id === id)),
      };
    },
  };
}

export function toolText(message) {
  return typeof message?.content === "string" ? message.content : (message?.content ?? [])
    .filter(part => part.type === "text").map(part => part.text).join("\n");
}
