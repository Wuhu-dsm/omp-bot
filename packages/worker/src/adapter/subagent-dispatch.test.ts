import { expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EventBody, UiRequestBody } from "@omp-bot/protocol";
import { OmpSdkAdapter } from "./sdk-adapter.ts";

const provider = "dispatch-fixture";
const rootModel = "root-model";
const childModel = "child-model";

interface FixtureTool {
  /** 模拟供应商返回的原生工具名。 */ name: string;
  /** 模拟供应商返回的工具实参。 */ args: Record<string, unknown>;
}

/** 本地供应商夹具只驱动原生执行链；不替换 SDK 派发、权限或桌面事件。 */
function modelResponse(model: string, call?: FixtureTool) {
  const chunk = { id: crypto.randomUUID(), object: "chat.completion.chunk", created: 1, model };
  const delta = call ? { role: "assistant", tool_calls: [{ index: 0, id: `call-${crypto.randomUUID()}`,
    type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) } }] }
    : { role: "assistant", content: "已结束" };
  return new Response([
    `data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta, finish_reason: null }] })}`,
    `data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta: {}, finish_reason: call ? "tool_calls" : "stop" }] })}`,
    "data: [DONE]", "",
  ].join("\n\n"), { headers: { "Content-Type": "text/event-stream" } });
}

it("原生 task、Eval agent 和 workpool 的子请求共享桌面审批而不共享授权", async () => {
  const root = process.env.OMP_BOT_TEST_DISPATCH_ROOT;
  if (!root) {
    const directory = await mkdtemp(join(tmpdir(), "omp-native-dispatch-"));
    try {
      const child = Bun.spawn([process.execPath, "--no-env-file", "test", import.meta.path], {
        env: { ...process.env, OMP_BOT_TEST_DISPATCH_ROOT: directory },
        stdout: "ignore", stderr: "pipe", timeout: 45_000, windowsHide: true,
      });
      const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
      if (code !== 0) throw new Error(stderr);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
    return;
  }
  const events: EventBody[] = [];
  const approvals: UiRequestBody[] = [];
  const childRequests: string[][] = [];
  let entry: FixtureTool | undefined;
  let wrote = false;
  let pool = false;
  let yielded = false;
  const endpoint = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    if (request.method !== "POST") return Response.json({ data: [{ id: rootModel }, { id: childModel }] });
    const body = await request.json() as { model: string; tools?: { function: { name: string } }[] };
    const tools = body.tools?.map(tool => tool.function.name) ?? [];
    if (body.model === rootModel && entry && tools.includes(entry.name)) {
      const dispatch = entry;
      entry = undefined;
      return modelResponse(body.model, dispatch);
    }
    if (body.model === childModel && tools.includes("write") && !wrote) {
      wrote = true;
      childRequests.push(tools);
      return modelResponse(body.model, { name: "write", args: { path: "denied-note.txt", content: "不可写入" } });
    }
    if (body.model === childModel && pool && tools.includes("yield") && !yielded) {
      yielded = true;
      return modelResponse(body.model, { name: "yield", args: { key: 1, data: "已结束" } });
    }
    return modelResponse(body.model);
  } });
  const cwd = join(root, "project");
  const agentDir = join(root, "agent");
  const adapter = new OmpSdkAdapter({ cwd, agentDir, requireS2: true, onEvent: event => events.push(event),
    onUiRequest: async request => {
      if (request.meta?.subagent) approvals.push(request);
      return { cancelled: false, value: request.meta?.subagent ? "拒绝" : "仅允许这一次" };
    },
  });
  try {
    await Bun.write(join(agentDir, "models.yml"), Bun.YAML.stringify({ providers: { [provider]: {
      api: "openai-completions", apiKey: "fixture-key", baseUrl: `${endpoint.url.origin}/v1`,
      models: [{ id: rootModel, name: rootModel }, { id: childModel, name: childModel }],
    } } }));
    const configureDepth = (maxRecursionDepth: number) => Bun.write(join(agentDir, "config.yml"), Bun.YAML.stringify({
      retry: { enabled: false }, task: { batch: false, maxRecursionDepth },
      eval: { py: false, js: true }, rules: { enabled: false }, skills: { enabled: false },
    }));
    await configureDepth(1);
    await Bun.write(join(cwd, ".omp", "agents", "desktop-test.md"), `---\nname: desktop-test\ndescription: 测试子任务\nmodel: ${provider}/${childModel}\ntools: [write]\nspawns: [allowed-descendant]\nblocking: true\n---\n\n执行本地测试。\n`);
    await adapter.initSession({ provider, modelId: rootModel, ephemeral: true });
    const evalEntry = (code: string): FixtureTool => ({ name: "eval", args: { language: "js", code, timeout: 6 } });
    const dispatched = [
      { name: "task", args: { agent: "desktop-test", task: "写入测试文件", solutionSpace: "" } },
      evalEntry('await agent("写入测试文件", {agent:"desktop-test"})'),
      evalEntry('await (await workpool("desktop-test", {name:"desktop-pool"})).push("写入测试文件")'),
    ];
    for (const [index, call] of dispatched.entries()) {
      if (index === 1) await configureDepth(2);
      entry = call;
      wrote = false;
      yielded = false;
      pool = index === 2;
      await adapter.prompt({ message: `测试原生入口 ${index}`, permission: "always-ask-cached" });
      const tools = childRequests[index];
      if (!tools) {
        throw new Error(`入口 ${index} 未派发：${JSON.stringify(events.filter(event =>
          event.type === "tool_end" || event.subagent?.kind === "finish"))}`);
      }
      expect(tools).toContain("write");
      expect(tools).not.toContain("bash");
      if (index === 0) expect(tools).not.toContain("task");
      else expect(tools).toContain("task");
      const approval = approvals[index];
      if (!approval) {
        throw new Error(`入口 ${index} 没有收到子审批：${JSON.stringify(events.filter(event =>
          event.type === "tool_end" || event.subagent))}`);
      }
      expect(approval.meta).toMatchObject({ toolName: "write", scopes: ["once", "deny"] });
      const origin = approval.meta?.subagent;
      expect(events.find(event => event.subagent?.agentId === origin?.agentId && event.subagent?.kind === "start")
        ?.subagent?.turnId).toBe(origin?.turnId);
      if (pool) {
        const finishes = events.flatMap(event => event.subagent?.kind === "finish" &&
          event.subagent.turnId === origin?.turnId ? [event.subagent.status] : []);
        expect(finishes).toEqual(["done"]);
      }
      expect(await Bun.file(join(cwd, "denied-note.txt")).exists()).toBe(false);
    }
    expect(new Set(approvals.map(request => request.meta?.subagent?.agentId)).size).toBe(3);
  } finally {
    try { await adapter.dispose(); } finally { await endpoint.stop(true); }
  }
}, 60_000);
