import { expect } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { attach, fixtureSdkRoot, instance, launch, loopbackModelRole, seedLoopbackModels, stopPrivateService, withPrivateProfile, type FixtureOptions } from "./host.ts";
import type { Options, Profile, Role } from "../profile.ts";
import { childEnv } from "../profile.ts";
import { Peer, until, type Cut } from "./fixture.ts";

export const nonce = () => crypto.randomUUID().replaceAll("-", "").slice(0, 16);
export type ToolCall = { id: string; name: string; input: Record<string, unknown> };
export type WireBlock = {
  type: string; text?: string; id?: string; name?: string; tool_use_id?: string; is_error?: boolean;
  content?: WireBlock[] | string; input?: Record<string, unknown>;
};
export type WirePost = {
  model: string;
  messages: { role: string; content: WireBlock[] }[];
  tools: { name: string; description: string; input_schema: unknown }[];
};
type Reply = Response | Promise<Response>;
export const command = (name: string, input: ToolCall["input"]): ToolCall => ({ id: "toolu_" + nonce(), name, input });

// Only the provider is simulated. Keep the model's input_json_delta events
// separate so the SDK parser and the actual progress bridge see partial args.
export function callTools(...calls: ToolCall[]) {
  const message = { id: "msg_" + nonce(), type: "message", role: "assistant", model: "k3.2-flash", content: [],
    stop_reason: null, usage: { input_tokens: 32, output_tokens: 0 } };
  const events: { type: string; [key: string]: unknown }[] = [{ type: "message_start", message }];
  for (const [index, { id, name, input }] of calls.entries()) {
    events.push({ type: "content_block_start", index, content_block: { type: "tool_use", id, name, input: {} } });
    const raw = JSON.stringify(input), mid = Math.floor(raw.length / 2);
    for (const part of [raw.slice(0, mid), raw.slice(mid)])
      events.push({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: part } });
    events.push({ type: "content_block_stop", index });
  }
  events.push({ type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 8 } },
    { type: "message_stop" });
  return new Response(events.map(e => "event: " + e.type + "\ndata: " + JSON.stringify(e) + "\n\n").join(""),
    { headers: { "content-type": "text/event-stream" } });
}

export function lastResults(post: WirePost) {
  return post.messages.at(-1)!.content.filter(block => block.type === "tool_result");
}

export function text(block: WireBlock) {
  return typeof block.content === "string" ? block.content : (block.content ?? []).map(b => b.text ?? "").join("\n");
}

export function journal(p: Profile, conversation = "a") {
  const connection = new Database(p.db, { readonly: true });
  try {
    const source = connection.query<{ file: string },[string]>("SELECT file FROM conversations WHERE id=?").get(conversation);
    if (!source || !readdirSync(p.sessions).includes(source.file)) throw Error("missing SDK session");
    return join(p.sessions, source.file);
  } finally { connection.close(); }
}

export function rows(p: Profile, conversation = "a") {
  return readFileSync(journal(p, conversation), "utf8").trimEnd().split("\n").map(r => JSON.parse(r)) as {
    type: string; id: string; parentId: string | null; customType?: string;
    data?: { answer?: string; id?: string; toolCallId?: string };
    message?: { role: string; toolCallId?: string; isError?: boolean; stopReason?: string; content: WireBlock[];
      details?: { exitCode?: number } };
  }[];
}

export async function approval(peer: Peer, toolCallId: string, previous?: unknown) {
  const request = await peer.event("approval.request",
    f => f.params?.toolCallId === toolCallId && f.id !== previous);
  expect(request.params?.conversation).toBe("a");
  expect(request.id).toBeString();
  return request;
}

export async function rejected(peer: Peer, id: unknown) {
  await peer.event("approval.rejected", f => f.params?.token === id);
}

export async function answer(peer: Peer, id: unknown, decision: "once" | "deny" | "session") {
  if (decision !== "deny") await Bun.sleep(520);
  peer.send({ jsonrpc: "2.0", id, result: { decision } });
  await peer.event("approval.closed", f => f.params?.token === id);
}

// Inspect only direct children of the endpoint bound to this test profile.
export function serviceChild(options: Options, role: Role, command: string) {
  const parent = instance(options, role).pid;
  const child = Bun.spawnSync(["/usr/bin/pgrep", "-P", String(parent), "-f", "--", command],
    { env: childEnv(options), cwd: options.p.root });
  if (child.exitCode !== 0 && child.exitCode !== 1) throw Error(role + " process query failed");
  const pid = Number(child.stdout.toString().trim());
  if (!Number.isSafeInteger(pid)) throw Error("unexpected duplicate service");
  return pid;
}

export const runnerChild = (options: Options, command: string) => serviceChild(options, "runner", command);

export const authorized = ["desktop", "tools"];
export const connected = (opts: Options, conversation = "a") => attach(opts, conversation, authorized);

export async function startProject(opts: Options) {
  const child = launch(opts);
  if ((await child.exited) !== 0) throw Error(await new Response(child.stderr).text());
}

export async function reopenProject(options: Options) {
  await stopPrivateService(options);
  await startProject(options);
  return connected(options);
}

export async function faultProject(options: FixtureOptions, cut: Cut) {
  const child = Bun.spawn([process.execPath,
    "--no-env-file", "--no-install", join(import.meta.dir, "fault.ts"), cut], {
    cwd: options.p.workspace, env: childEnv({ ...options, sdkRoot: fixtureSdkRoot(options) }), stdout: "ignore", stderr: "pipe",
  });
  try {
    await until(() => existsSync(options.p.api), 4000, "project server");
    return child;
  } catch (error) {
    child.kill("SIGKILL");
    await child.exited;
    throw error;
  }
}

// The TUI and desktop read this native SDK file using the same precedence.
export function configureToolApproval(p: Profile, approval: Record<string, string>) {
  const root = join(p.workspace, ".omp"), file = join(root, "config.yml");
  mkdirSync(root, { recursive: true, mode: 0o700 });
  type Config = { tools?: Record<string, unknown> };
  const config = existsSync(file) ? Bun.YAML.parse(readFileSync(file, "utf8")) as Config : {};
  writeFileSync(file, JSON.stringify({ ...config, tools: { ...config.tools, approval } }), { mode: 0o600 });
}

export function fixtureMcpServers(...names: ("alpha" | "beta")[]) {
  return Object.fromEntries(names.map(name => [name, {
    type: "stdio", command: process.execPath, timeout: 8000, envPolicy: "literal",
    args: ["--no-env-file", "--no-install", join(import.meta.dir, "mcp-fixture.ts"), name],
  }]));
}

type Scenario = {
  options: FixtureOptions;
  p: Profile;
  peer: Peer;
  posts: WirePost[];
  paths: string[];
  faultPid?: number;
};
type Script = (post: WirePost, index: number) => Reply;
type Setup = {
  commands?: boolean;
  approval?: Record<string, string>;
  approvalMs?: number;
  prepare?: (p: Profile) => void;
  fault?: Cut;
};
export async function toolScenario(answer: Script, run: (scenario: Scenario) => Promise<void>, setup: Setup = {}) {
  const posts: WirePost[] = [], paths: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0, idleTimeout: 45,
    async fetch(req) {
      if (req.method !== "POST" || req.headers.get("source") !== "https://api.kimi.com/coding/v1/messages" ||
          req.headers.has("authorization") || req.headers.has("x-api-key") || new URL(req.url).pathname !== "/v1/messages")
        return new Response(null, { status: 403 });
      const post = await req.json() as WirePost;
      paths.push(new URL(req.url).pathname);
      posts.push(post);
      if (posts.length > 64) return new Response(null, { status: 400 });
      return answer(post, posts.length - 1);
    },
  });
  try {
    await withPrivateProfile(async base => {
      const options = { ...base, port: server.port!, approvalMs: setup.approvalMs ?? 10000, idleMs: 60000 };
      const p = base.p;
      // These fixture journeys exercise approval routing using an explicit SDK policy.
      const config = join(p.agent, "config.yml");
      writeFileSync(config, "tools:\n  approvalMode: always-ask\n  commands: " + (setup.commands ?? false) + "\n", { mode: 0o600 });
      if (setup.approval) configureToolApproval(p, setup.approval);
      setup.prepare?.(p);
      const settings = readFileSync(config, "utf8");
      if (!/^modelRoles:/m.test(settings)) writeFileSync(config, loopbackModelRole + settings);
      seedLoopbackModels(p);
      let fault;
      if (setup.fault) fault = await faultProject(options, setup.fault);
      else await startProject(options);
      const peer = await connected(options);
      try {
        await run({ options, p, peer, posts, paths, faultPid: fault?.pid });
        expect(posts.length).toBeGreaterThan(0);
        expect(posts.every(post => post.model === "k3.2-flash")).toBe(true);
        expect(paths.every(path => path.endsWith("/messages"))).toBe(true);
      } catch (error) {
        const log = join(p.bot, "runner.log");
        if (existsSync(log)) console.error(readFileSync(log, "utf8").slice(-1600));
        throw error;
      } finally {
        peer.close();
        if (fault && fault.exitCode === null) fault.kill("SIGKILL");
        if (fault) await fault.exited;
        if (existsSync(p.api)) await stopPrivateService(options);
      }
    });
  } finally { server.stop(true); }
}
