import { beforeAll, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LocalCatalog } from "../protocol.ts";
import { until } from "./fixture.ts";
import { streamReply } from "./host.ts";
import { compareRuns, execution, twins, type Live, type SDKRow } from "./project-pair.ts";
import { compileShell } from "./shell.ts";
import type { Profile } from "../profile.ts";
import {
  answer, approval, callTools, command, fixtureMcpServers, lastResults, nonce, rejected, rows,
  text, toolScenario, type ToolCall, type WirePost,
} from "./tool-scenario.ts";

beforeAll(compileShell, 360000);

const alpha = "mcp__alpha_report_value", beta = "mcp__beta_report_value";
const instructions = (name: string) => "Use the " + name + " local catalog only for isolated samples.";
const reference = (generation: string, server = "alpha", conversation = "a") => ({ generation, server, conversation });
const resource = (server: string) => command("read", { path: "mcp://sample://" + server + "/note" });

function declared(post: WirePost, expected: string[]) {
  const names = post.tools.map(tool => tool.name);
  expect(names).toContain("read");
  for (const name of expected) expect(names).toContain(name);
  for (const name of [alpha, beta]) if (!expected.includes(name)) expect(names).not.toContain(name);
  for (const name of expected.filter(item => item === alpha || item === beta)) {
    const tool = post.tools.find(t => t.name === name)!;
    const server = name === alpha ? "alpha" : "beta";
    expect(tool.description).toContain(server + " local report-value");
    expect(tool.input_schema).toMatchObject({ type: "object", required: ["value", "i"] });
    expect(JSON.stringify((post as WirePost & { system: unknown }).system)).toContain(instructions(server));
  }
}

const privateMcp = "mcp:\n  shared: false\n";
function nativeMcp(p: Profile, ...names: ("alpha" | "beta")[]) {
  writeFileSync(join(p.agent, "config.yml"), "tools:\n  commands: false\n  approval:\n    read: prompt\n" + privateMcp,
    { mode: 0o600 });
  writeFileSync(join(p.workspace, ".mcp.json"), JSON.stringify({ mcpServers: fixtureMcpServers(...names) }), { mode: 0o600 });
}

type JournalResult = NonNullable<Live["rows"][number]["message"]>;

function comparePeerResult(sample: Live, call: ToolCall, token: string) {
  const requests = structuredClone(sample.requests);
  expect(requests).toHaveLength(2);
  for (const { body } of requests) declared(body, ["read", alpha]);
  const [block, ...others] = lastResults(requests[1]!.body);
  expect(others).toEqual([]);
  expect(block).toMatchObject({ tool_use_id: call.id, is_error: false });
  const raw = text(block!);
  expect(raw).toMatch(new RegExp("^alpha/report-value/" + token + "/[a-f0-9]{32}/1/0/0$"));
  const results = execution(sample);
  expect(results).toEqual([expect.objectContaining({ toolCallId: call.id, toolName: alpha, isError: false })]);
  const rows = sample.rows as SDKRow[];
  expect(rows.filter(row => row.customType === "tool_approval_requested").map(row => row.data)).toEqual([
    expect.objectContaining({ toolCallId: call.id, toolName: alpha, approvalMode: "always-ask" }),
  ]);
  expect(rows.filter(row => row.customType === "tool_approval_resolved").map(row => row.data)).toEqual([
    expect.objectContaining({ toolCallId: call.id, approved: true }),
  ]);
  if (sample.view) expect(sample.view.decisions).toEqual([{ call: call.id, allow: true }]);
  expect(sample.effects).toEqual([]);

  const history = structuredClone(sample.history) as JournalResult[];
  const records = history.filter(row => row.toolCallId === call.id);
  expect(records).toHaveLength(1);
  expect(records[0]!.content).toEqual([{ type: "text", text: raw }]);
  expect(block!.content).toEqual(records[0]!.content);
  // Each real synthetic peer gives its own process instance ID.
  const value = raw.replace(/(?<=\/)[a-f0-9]{32}(?=\/1\/0\/0$)/, "$peer");
  records[0]!.content[0]!.text = value;
  (block!.content as { type: string; text: string }[])[0]!.text = value;
  return { ...sample, requests, history };
}

async function compareFirstDiscovery() {
  const token = nonce();
  const call = command(alpha, { value: token, i: "首轮本机样例" });
  const mcpServers = fixtureMcpServers("alpha");
  const [tui, desktop] = await twins({
    config: privateMcp + "  startupTimeoutMs: 0\n",
    files: { "workspace/.mcp.json": JSON.stringify({ mcpServers }) },
    toolSettings: "  approvalMode: always-ask\n",
    steps: [{ prompt: "发现并调用本地工具 " + token, reply: "DONE_" + token, calls: [[call]], approvals: [true] }],
  });
  try {
    compareRuns("M3.0.7-04", [[comparePeerResult(tui, call, token), comparePeerResult(desktop, call, token)]]);
  } catch (error) {
    for (const lane of [tui, desktop]) {
      console.error(lane.lane, JSON.stringify(lane.requests[0]!.body.messages[0]).slice(0, 1800));
    }
    throw error;
  }
}

test("discover and use the SDK MCP catalog from the first request", async () => {
  await compareFirstDiscovery();
  const token = nonce();
  const hold = Promise.withResolvers<Response>();
  await toolScenario(() => hold.promise, async ({ peer, posts }) => {
    const catalog = () => peer.rpc<LocalCatalog>("mcp.catalog", { conversation: "a" });
    const run = await peer.submit("发现 SDK MCP 工具 " + token);
    try {
      await until(() => posts[0], 15000, "first SDK model request");
      declared(posts[0]!, posts[0]!.tools.some(tool => tool.name === beta) ? [alpha, beta] : [alpha]);
    } finally { hold.resolve(streamReply(nonce())); }
    await peer.wait(run.id);
    const ready = await until(async () => {
      const data = await catalog();
      if (data.servers.length === 2 && data.servers.every(server =>
        server.status === "connected" && server.resources.length && server.prompts.length)) return data;
    }, 10000, "SDK MCP catalogs");
    expect(ready.servers.map(server => [server.name, server.tools, server.instructions])).toEqual([
      ["alpha", [alpha], instructions("alpha")], ["beta", [beta], instructions("beta")],
    ]);
    const old = reference(ready.generation!);
    const preview = (ref: ReturnType<typeof reference>) =>
      peer.rpc<{ text: string }>("mcp.prompt", { ...ref, prompt: "sample", tokens: ["value=" + token] });
    const first = await preview(old);
    expect(first.text).toMatch(new RegExp("^alpha/preview/" + token + "/[a-f0-9]{32}/1$"));
    const next = await peer.rpc<LocalCatalog>("mcp.reconnect", old);
    expect(next.generation).not.toBe(old.generation);
    expect(next.servers.map(server => server.name)).toEqual(["alpha", "beta"]);
    await expect(preview(old)).rejects.toThrow("forbidden");
    expect((await preview(reference(next.generation!))).text).not.toBe(first.text);
    expect(posts).toHaveLength(1);
  }, { prepare: p => nativeMcp(p, "alpha", "beta") });
}, 95000);

test("withdraw a tool batch while the second read is waiting for consent", async () => {
  const first = command("read", { path: "next.txt" });
  const second = resource("alpha"), token = nonce();
  await toolScenario((_, index) => index ? streamReply(nonce()) : callTools(first, second), async ({ p, peer, posts }) => {
    writeFileSync(join(p.workspace, "next.txt"), token);
    const run = await peer.submit("撤销同批次的读取 " + nonce());
    const firstRequest = await peer.event("approval.request",
      frame => frame.params?.toolCallId === first.id || frame.params?.toolCallId === second.id);
    expect(posts).toHaveLength(1);
    expect(rows(p).some(row => row.message?.role === "toolResult")).toBe(false);
    await answer(peer, firstRequest.id, "deny");
    const pendingCall = firstRequest.params?.toolCallId === first.id ? second : first;
    const pending = await approval(peer, pendingCall.id);
    expect(pending.id).not.toBe(firstRequest.id);
    expect(posts).toHaveLength(1);
    expect(await peer.rpc("tools.revoke", { conversation: "a" })).toEqual({ revoked: true });
    peer.answer(pending.id, "once");
    await rejected(peer, pending.id);
    await peer.wait(run.id);
    expect(posts).toHaveLength(2);
    const history = rows(p);
    for (const observed of [JSON.stringify(posts), JSON.stringify(history)]) {
      expect(observed).not.toContain(token);
      expect(observed).not.toContain("alpha/note/");
    }
    const results = posts[1]!.messages.flatMap(message => message.content.filter(block => block.type === "tool_result"));
    expect(results.map(block => [block.tool_use_id, block.is_error])).toEqual([[first.id, true], [second.id, true]]);
    for (const id of [first.id, second.id]) {
      const decisions = history.filter(row => row.customType === "tool_approval_resolved" && row.data?.toolCallId === id);
      expect(decisions.map(row => row.data)).toEqual([expect.objectContaining({ approved: false })]);
      const entries = history.filter(row => row.message?.role === "toolResult" && row.message.toolCallId === id);
      expect(entries).toHaveLength(1);
      expect(entries[0]!.message?.isError).toBe(true);
    }
  }, { prepare: p => nativeMcp(p, "alpha") });
}, 30000);
