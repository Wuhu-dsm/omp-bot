import { lstatSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadOptions } from "../profile.ts";
import { instance } from "./endpoint.ts";

type Post = { model: string; messages: { role: string; content: unknown }[] };

function reply(model: string, index: number, delta: object, finish: string) {
  const chunk = (part: object, reason: string | null) => "data: " + JSON.stringify({
    id: "chatcmpl-" + index, object: "chat.completion.chunk", model,
    created: Math.floor(Date.now() / 1000),
    choices: [{ index: 0, delta: part, finish_reason: reason }],
  }) + "\n\n";
  return new Response(chunk(delta, null) + chunk({}, finish) + "data: [DONE]\n\n", {
    headers: { "content-type": "text/event-stream" },
  });
}

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    return false;
  }
}

async function selfTest() {
  const { V5_ROOT, V5_WORKSPACE } = process.env;
  if (!/^\/private\/tmp\/omp-self-[a-zA-Z0-9]+$/.test(V5_ROOT ?? "") || !V5_WORKSPACE)
    throw Error("invalid_self_test");
  const { p } = loadOptions();
  if (p.root !== V5_ROOT || p.workspace !== V5_WORKSPACE) throw Error("invalid_self_test");
  const challenge = crypto.randomUUID();
  const model = "local-" + crypto.randomUUID();
  const file = "omp-" + crypto.randomUUID() + ".txt";
  const marker = join(p.workspace, file);
  const serverPids: number[] = [];
  const runnerPids: number[] = [];
  const owned = new Set<number>();
  let requests = 0;
  let matched = false;
  const http = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request: Request) {
      const n = ++requests;
      const reject = () => new Response(null, { status: 400 });
      if (n > 2 || request.method !== "POST" || new URL(request.url).pathname !== "/v1/chat/completions" ||
          request.headers.has("authorization") || request.headers.has("x-api-key")) return reject();
      const server = instance(p, "server");
      const runner = instance(p, "runner");
      if (!server || !runner) return reject();
      serverPids.push(server.pid);
      runnerPids.push(runner.pid);
      owned.add(server.supervisor).add(server.pid).add(runner.pid);
      const body = await request.json() as Post;
      if (body.model !== model) return reject();
      const last = body.messages.at(-1);
      if (n === 1) {
        if (last?.role !== "user" || !JSON.stringify(last.content).includes(file) ||
            JSON.stringify(body).includes(challenge)) return reject();
        const tool = { name: "read", arguments: JSON.stringify({ path: file }) };
        return reply(model, n, { role: "assistant", content: null, tool_calls: [
          { index: 0, id: "call_read", type: "function", function: tool },
        ] }, "tool_calls");
      }
      if (last?.role !== "tool" || !JSON.stringify(last.content).includes(challenge)) return reject();
      matched = true;
      return reply(model, n, { role: "assistant", content: "READ_" + challenge }, "stop");
    },
  });
  try {
    const validation = {
      baseUrl: "http://127.0.0.1:" + http.port + "/v1",
      api: "openai-completions",
      auth: "none",
      models: [{
        id: model, name: "Local validation", reasoning: false, input: ["text"],
        contextWindow: 128000, maxTokens: 4096,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      }],
    };
    const create = { flag: "wx", mode: 0o600 };
    writeFileSync(join(p.agent, "models.yml"), JSON.stringify({ providers: { validation } }), create);
    writeFileSync(join(p.agent, "config.yml"), JSON.stringify({ tools: { approval: { read: "prompt" } } }), create);
    writeFileSync(marker, challenge, create);
    const before = lstatSync(marker, { bigint: true });
    try {
      console.log(JSON.stringify({ file, workspace: p.workspace }));
      for await (const _ of Bun.stdin.stream()) throw Error("invalid_control");
      const until = performance.now() + 7000;
      while ([...owned].some(alive) || instance(p, "server") || instance(p, "runner")) {
        if (performance.now() >= until) throw Error("shutdown_timeout");
        await Bun.sleep(25);
      }
    } finally {
      const after = lstatSync(marker, { bigint: true });
      if (before.dev !== after.dev || before.ino !== after.ino) throw Error("marker_changed");
      unlinkSync(marker);
    }
  } finally {
    http.stop(true);
  }
  if (requests !== 2 || !matched || serverPids[0] !== serverPids[1] || runnerPids[0] !== runnerPids[1] ||
      serverPids[0] === runnerPids[0]) throw Error("unexpected_execution");
  console.log(JSON.stringify({ requests, serverPids, runnerPids, challenge, stopped: true }));
}

if (import.meta.main) {
  await selfTest().catch(() => { process.exitCode = 1; });
}
