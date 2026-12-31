import { expect } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { childEnv, type Options, type Profile } from "../profile.ts";
import { until, type Peer } from "./fixture.ts";
import type { ToolSnapshot } from "../protocol.ts";
import type { Grant } from "../project.ts";
import { attach, instance, launch, preloadSdk, stopPrivateService, streamReply, withPrivateProfile } from "./host.ts";
import { comparePair, lastStop, terminal, type Sample } from "./paired.ts";
import { hash } from "./rich-input.ts";
import { callTools, type ToolCall, type WirePost } from "./tool-scenario.ts";
import { openTUI } from "./tui.ts";
import { windowCase } from "./shell.ts";
import { responseText } from "./project-reply.ts";

export type Step = {
  prompt: string; reply: string; model?: string; effort?: string; calls?: ToolCall[][];
  approvals?: boolean[]; image?: string; conversation?: string;
  classify?: "low" | "high" | "max";
};
export type Script = {
  steps: Step[];
  files?: Record<string, string>;
  config?: string;
  grant?: Grant;
  flags?: string[];
  sdkDefaultEdit?: boolean;
  roleModel?: string;
  responses?: boolean;
  inspectTools?: boolean;
  acceptRound?: (request: Body, index: number) => boolean;
  prepare?: (p: Profile, lane: Sample["lane"]) => void | Promise<void>;
  inspect?: (sample: Live, p: Profile) => void | Promise<void>;
  before?: (options: Options, lane: Sample["lane"]) => void | Promise<void>;
};
export type Body = WirePost & {
  prompt_cache_key?: string; input?: unknown[]; service_tier?: string; reasoning?: { effort: string };
  metadata: { user_id: string }; thinking?: { type: string }; output_config?: { effort: string }; stream: boolean;
  system?: { type: string; text: string }[]; max_tokens?: number; temperature?: number; top_p?: number;
};
type Wire = { source: string; body: Body; calls?: ToolCall[] };
type Entry = {
  type: string; id: string; parentId: string | null; cwd?: string; customType?: string;
  data?: { id?: string; answer?: string; reminder?: string };
  message?: { role: string; content: { type: string; text?: string }[]; model?: string;
    provider?: string; stopReason?: string; toolCallId?: string; isError?: boolean };
};
type Window = {
  pid: number; runs: string[]; drafts: string[]; replies: string[]; visible: boolean; models: string[]; levels: string[];
};
export type Live = Omit<Sample, "requests"> & { requests: Wire[]; rows: Entry[]; view?: Window; session: string;
  directory?: string[]; inventory?: ToolSnapshot["inventory"]; };
export type SDKRow = {
  customType?: string;
  data?: { toolCallId?: string; toolName?: string; args?: unknown; approved?: boolean; approvalMode?: string };
  message?: { role: string; toolCallId?: string; toolName?: string; isError?: boolean;
    details?: { wallTimeMs?: number; wallTimeNoticeEmitted?: boolean; exitCode?: number; diff?: string; firstChangedLine?: number;
      meta?: { truncation?: { artifactId?: string } }; toolCommands?: unknown[] } };
};

export function execution(sample: Live) {
  const events: unknown[] = [];
  const rows = sample.rows as SDKRow[];
  for (const row of rows) {
    const { toolCallId, toolName, args, approved, approvalMode } = row.data ?? {};
    if (row.customType === "tool_execution_start" || row.customType === "tool_approval_requested" ||
        row.customType === "tool_approval_resolved") {
      events.push({ type: row.customType, toolCallId, toolName, args, approved, approvalMode });
    }
    const msg = row.message;
    if (msg?.role === "toolResult") {
      events.push({ type: msg.role, toolCallId: msg.toolCallId, toolName: msg.toolName,
        isError: msg.isError, code: msg.details?.exitCode, diff: msg.details?.diff });
    }
  }
  sample.events.unshift(...events);
  return rows.filter(row => row.message?.role === "toolResult").map(row => row.message!);
}

const endpoint = "https://api.kimi.com/coding/v1/messages";
const openai = "https://api.openai.com/v1/responses";
const settings = [
  "composer:", "  predictions: false", "tools:", "  approvalMode: always-ask", "  commands: false",
  "launch:", "  enabled: false", "models:", "  offline: true", "  noJudge: true", "  noSpotlight: true",
  "tui:", "  renderMermaid: false", "  renderSvg: false", "  autoGraph: off", "  renderEmbeds: false", "retry:", "  enabled: false", "",
].join("\n");

export function seed(options: Options, script: Script) {
  const { p } = options;
  const init = Bun.spawnSync(["/usr/bin/git", "init", "--quiet", "--template=", "--initial-branch=main"], {
    cwd: p.workspace, env: childEnv(options),
  });
  if (init.exitCode !== 0) throw Error("cannot initialize fixture repository");
  const config = script.sdkDefaultEdit ? settings : "edit:\n  mode: replace\n" + settings;
  const base = script.grant?.commands ? config.replace("  commands: false", "  commands: true") +
    "dev:\n  autoqa: false\nastEdit:\n  enabled: true\n" : config;
  const render = script.grant?.render ? base.replace("renderMermaid: false", "renderMermaid: true")
    .replace("renderSvg: false", "renderSvg: true") : base;
  const files = { ...script.files, "agent/config.yml": render + (script.config ?? "") };
  for (const [name, data] of Object.entries(files)) {
    const path = join(p.root, name);
    if (!path.startsWith(p.root + "/")) throw Error("outside fixture");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data, { mode: 0o600 });
  }
  if (script.grant) writeFileSync(join(p.root, "project.json"), JSON.stringify(script.grant), { mode: 0o600 });
  return Object.entries(files).map(([name]) => [name, hash(readFileSync(join(p.root, name)))]);
}

export function observeWorkspace(root: string) {
  const files = new Map<string, string>();
  function walk(path: string) {
    for (const entry of readdirSync(join(root, path), { withFileTypes: true })) {
      const name = join(path, entry.name);
      if (name === ".git") continue;
      if (entry.isDirectory()) { files.set(name, "directory"); walk(name); }
      else if (entry.isFile()) files.set(name, hash(readFileSync(join(root, name))));
      else throw Error("unexpected non-file");
    }
  }
  walk("");
  return files;
}

export function changes(before: Map<string, string>, after: Map<string, string>) {
  return [...new Set([...before.keys(), ...after.keys()])].sort().filter(name => before.get(name) !== after.get(name))
    .map(name => [name, before.get(name), after.get(name)]);
}

export function interceptProject(options: Options, local: URL, recall = false) {
  // Only replace transport outside the upstream CLI. Never inject expected requests.
  return preloadSdk(options, [
    "const send = globalThis.fetch;",
    "globalThis.fetch = (input, init) => {",
    "  const req = new Request(input, init);",
    '  if (req.method !== "POST") return Promise.resolve(new Response(null, {status: 403}));',
    recall ? "  if (req.url.startsWith(" + JSON.stringify(local.origin + "/v1/default/banks/") +
      ")) return send(req, {redirect: 'error'});" : "",
    "  const endpoint = req.url === " + JSON.stringify(openai) + " ? '/v1/responses' : '/v1/messages';",
    "  return send(" + JSON.stringify(local.origin) + " + endpoint, {",
    '    method: "POST", redirect: "error", body: req.body, signal: req.signal,',
    '    headers: {source: req.url, "content-type": "application/json"}',
    "  });",
    "};",
  ].join("\n"));
}

function review(p: Profile, requests: Wire[], steps: Step[], view?: Window) {
  const files = readdirSync(p.sessions).filter(f => f.endsWith(".jsonl"));
  expect(files).toHaveLength(1);
  const bytes = readFileSync(join(p.sessions, files[0]!), "utf8");
  expect(bytes.includes("isolated-placeholder")).toBe(false);
  const rows: Entry[] = bytes.trimEnd().split("\n").map(line => JSON.parse(line));
  const headers = rows.filter(row => row.type === "session");
  expect(headers).toHaveLength(1);
  const session = headers[0]!.id;
  expect(realpathSync(headers[0]!.cwd!)).toBe(p.workspace);
  const history: unknown[] = [];
  const seen = new Set<string>();
  let last: string | null = null;
  for (const row of rows) {
    if (row.type === "session" || row.type === "title") continue;
    expect(row.parentId === last && !!row.id && !seen.has(row.id), "journal ancestry").toBe(true);
    seen.add(row.id);
    last = row.id;
    if (row.type !== "message") continue;
    const { role, content, model, provider, stopReason, toolCallId, isError } = row.message!;
    history.push({ role, content, model, provider, stopReason, toolCallId, isError });
  }
  const users = rows.filter(r => r.message?.role === "user");
  const answers = rows.filter(r => r.message?.role === "assistant" && r.message.stopReason === "stop");
  expect(users.length).toBe(steps.length);
  expect(answers.length).toBe(steps.length);
  for (const [i, step] of steps.entries()) {
    expect(answers[i]!.message!.content.some(block => block.text === step.reply)).toBe(true);
  }
  const receipts = rows.filter(r => r.customType === "omp-bot.v5.completed");
  expect(receipts.length).toBe(view ? steps.length : 0);
  if (view) {
    expect(receipts.map(r => r.data?.id)).toEqual(view.runs);
    expect(receipts.map(r => r.data?.answer)).toEqual(answers.map(r => r.id));
  }
  for (const { body, source } of requests)
    expect((source === openai ? body.prompt_cache_key : JSON.parse(body.metadata.user_id).session_id) === session).toBe(true);
  return { session, history, rows, stops: [lastStop(rows)] };
}

// /tools shows the live SDK active set followed by the mounted commands.
// It is a scrolling native TUI panel, so capture each page before continuing.
async function toolDirectory(tty: Awaited<ReturnType<typeof openTUI>>) {
  tty.clear();
  tty.write("/tools");
  await tty.paint("/tools", "tool directory command");
  tty.write("\r");
  await tty.paint("Available Tools", "live tool directory");
  for (let page = 0; page < 5; page++) {
    tty.write("\x1b[6~");
    await Bun.sleep(130);
  }
  const screen = tty.screen();
  const page = tty.hasOsc("\x1b[?1049h");
  const names = new Set(Array.from(screen.matchAll(/(?:^|[\r\n])│\s*│\s*([a-z][a-z0-9_.-]*)\s*│/g), m => m[1]!));
  if (!names.size && !screen.includes("No tools are currently visible")) throw Error("empty TUI tool capture");
  tty.clear();
  // CSI-u encodes an unambiguous Escape even when PTY writes coalesce.
  // A full-page report must actually leave the terminal's alternate screen.
  tty.write("\x1b[27u");
  if (page) await until(() => tty.hasOsc("\x1b[?1049l"), 5000, "close TUI tool directory");
  const probe = "TOOLS_" + crypto.randomUUID().slice(0, 8);
  tty.write(probe);
  await tty.paint(probe, "editor restored after /tools");
  tty.write("\x15"); // tui.editor.deleteToLineStart, never submit this draft
  await Bun.sleep(110);
  return [...names];
}

export async function chooseEffort(tty: Awaited<ReturnType<typeof openTUI>>, level: string, initial?: string) {
  const selector = level === "default" ? initial : level;
  if (!selector) throw Error("no initial effort to restore");
  tty.clear();
  tty.write("/effort " + selector);
  await tty.paint(selector, "effort input");
  tty.write("\r");
  await tty.paint("Thinking set to " + selector, "confirmed effort");
}

export async function approveCalls(tty: Awaited<ReturnType<typeof openTUI>>, approvals: boolean[] = []) {
  for (const approve of approvals) {
    await tty.paint("Allow tool:", "approval dialog");
    if (approve) await Bun.sleep(620);
    tty.clear();
    tty.write(approve ? "\x1b[13;5u" : "\x1b");
    await Bun.sleep(110);
  }
}

export async function laneRun(lane: Sample["lane"], script: Script): Promise<Live> {
  const { steps, grant } = script;
  const requests: Wire[] = [];
  let observer: Peer | undefined, directory: string[] | undefined, inventory: ToolSnapshot["inventory"];
  const rounds = steps.flatMap(step => [
    ...(step.classify ? [{ step, calls: undefined, judge: true }] : []),
    ...(step.calls ?? []).map(calls => ({ step, calls, judge: false })), { step, calls: undefined, judge: false },
  ]);
  let problem = "";
  const wire = Bun.serve({
    hostname: "127.0.0.1", port: 0, idleTimeout: 45,
    async fetch(req) {
      const source = req.headers.get("source"), address = new URL(req.url);
      const deny = (what: string) => { problem ||= what; return new Response(null, { status: 403 }); };
      if (req.method !== "POST" || source !== (script.responses ? openai : endpoint) ||
          address.pathname !== (script.responses ? "/v1/responses" : "/v1/messages") ||
          req.headers.has("authorization") || req.headers.has("x-api-key")) return deny("unexpected target or credentials");
      const raw = await req.text(), round = rounds[requests.length];
      if (!round || raw.includes(round.step.reply) || raw.includes("isolated-placeholder")) return deny("unscripted post");
      const body = JSON.parse(raw) as Body;
      const { calls, step } = round;
      if (!(script.responses ? body.input : body.messages)?.length || !body.stream || !body.model) return deny("missing fields");
      if (round.judge) {
        if (body.tools || !step.classify || !raw.includes("<request>") || body.messages.length !== 1)
          return deny("missing classifier request");
        requests.push({ body, source });
        return streamReply(step.classify);
      }
      if (!Array.isArray(body.tools)) return deny("missing tools");
      if (script.acceptRound && !script.acceptRound(body, requests.length)) return deny("tool feedback did not match");
      if (observer && !inventory) {
        const conversation = step.conversation ?? "a";
        inventory = (await observer.rpc<ToolSnapshot>("tools.list", { conversation })).inventory;
        if (!inventory) return deny("missing live tool inventory");
      }
      requests.push({ body, source, calls });
      // The SDK retains the output item identity in its text signature. Both
      // mock providers receive the same random reply and stable item ID.
      return calls ? callTools(...calls) : script.responses ?
        responseText(step.reply, hash(Buffer.from(step.reply)).slice(0, 20)) : streamReply(step.reply);
    },
  });
  try {
    return await withPrivateProfile(async base => {
      const options = { ...base, port: wire.port!, project: true as const, idleMs: 90000, approvalMs: 20000 };
      const { p } = options;
      const files = seed(options, script);
      await script.prepare?.(p, lane);
      const before = observeWorkspace(p.workspace);
      const fixture = { files, before: [...before], grant, steps };
      let pid: number, drafts: string[], replies: string[], view: Window | undefined;
      if (lane === "tui") {
        const config = interceptProject(options, wire.url);
        await script.before?.(options, lane);
        const flags = [...grant?.tools?.length ? ["--tools", grant.tools.join(",")] : [],
          ...grant?.system ? ["--system-prompt", grant.system] : [], ...script.flags ?? []];
        const tty = await openTUI(options, config, flags, false, {
          none: grant?.tools?.length === 0, commands: grant?.commands, roleModel: script.roleModel,
        });
        pid = tty.pid; drafts = []; replies = [];
        try {
          for (const step of steps) {
            if (step.effort) await chooseEffort(tty, step.effort, requests[0]?.body.output_config?.effort);
            tty.clear();
            tty.write(step.prompt);
            drafts.push(await tty.paint(step.prompt, "typed question"));
            expect(tty.screen().includes(step.reply)).toBe(false);
            tty.clear();
            tty.write("\r");
            await approveCalls(tty, step.approvals);
            replies.push(await tty.paint(step.reply, "answer"));
          }
          if (script.inspectTools) directory = await toolDirectory(tty);
          await tty.close();
        } catch (e) { await tty.dispose(); throw e; }
        expect(existsSync(p.db)).toBe(false);
      } else {
        const host = launch(options, ["--loopback", "--project"]);
        if (await host.exited !== 0) throw Error("project service unavailable");
        await script.before?.(options, lane);
        if (script.inspectTools) observer = await attach(options, undefined, ["desktop", "tools"]);
        writeFileSync(join(p.root, "steps.json"), JSON.stringify(steps.map(({ prompt, image, conversation, model, effort, approvals }) =>
          ({ prompt, image, conversation, model, effort, approvals }))));
        view = await windowCase<Window>("paired", p.root);
        ({ pid, drafts, replies } = view);
        expect(view.visible).toBe(false);
        expect(new Set([pid, instance(options).pid, instance(options, "runner").pid]).size).toBe(3);
        observer?.close();
        await stopPrivateService(options);
      }
      if (problem) throw Error(problem);
      expect(requests.length).toBe(rounds.length);
      expect(drafts).toEqual(steps.map(step => step.prompt));
      expect(replies).toEqual(steps.map(step => step.reply));
      const effects = changes(before, observeWorkspace(p.workspace));
      const sample = { lane, fixture, input: drafts, events: replies, requests, effects, pid, roots: [p.root],
        ...review(p, requests, steps, view), view, directory, inventory };
      await script.inspect?.(sample, p);
      return sample;
    });
  } catch (error) {
    if (problem) throw Error(lane + " " + problem);
    throw error;
  } finally { observer?.close(); wire.stop(true); }
}

export async function twins(script: Script) {
  const [a, b] = await Promise.allSettled([laneRun("tui", script), laneRun("desktop", script)]);
  if (a.status === "rejected") throw a.reason;
  if (b.status === "rejected") throw b.reason;
  expect(a.value.session).not.toBe(b.value.session);
  return [a.value, b.value] as const;
}

// Only the SDK's clock is variable. Never strip a matching line from unmarked stdout.
export async function bashText(raw: string, details: { wallTimeMs?: number; wallTimeNoticeEmitted?: boolean }) {
  const root = join(process.env.V5_SDK_ROOT!, "packages/coding-agent/src/tools");
  const { WALL_TIME_NOTICE_MIN_MS, formatWallTimeNotice } = await import(join(root, "details/bash.ts"));
  const { wallTimeMs, wallTimeNoticeEmitted } = details;
  if (wallTimeMs === undefined || wallTimeNoticeEmitted !== (wallTimeMs >= WALL_TIME_NOTICE_MIN_MS))
    throw Error("inconsistent SDK timing");
  if (!wallTimeNoticeEmitted) return raw;
  const suffix = "\n\n" + formatWallTimeNotice(wallTimeMs);
  if (!raw.endsWith(suffix)) throw Error("missing SDK duration");
  const { stripTrailingNotice } = await import(join(root, "output-meta-format.ts"));
  return stripTrailingNotice(raw, suffix, false) as string;
}

export async function mountedComparison(pair: readonly [Live, Live], id: string) {
  async function project(sample: Live) {
    const records = sample.rows.filter(r => r.message?.toolCallId === id);
    expect(records).toHaveLength(1);
    const message = records[0]!.message!;
    const sdk: NonNullable<SDKRow["message"]> = message;
    expect(sdk).toMatchObject({ role: "toolResult", toolName: "bash", isError: false });
    expect(message.content).toHaveLength(1);
    const raw = message.content[0]!.text!;
    const value = await bashText(raw, sdk.details!);
    const requests = structuredClone(sample.requests);
    const history = structuredClone(sample.history) as NonNullable<Entry["message"]>[];
    const result = history.filter(m => m.toolCallId === id);
    expect(result).toHaveLength(1);
    expect(result[0]!.content).toEqual(message.content);
    result[0]!.content[0]!.text = value;
    const index = requests.findIndex(r => r.calls?.some(c => c.id === id && c.name === "bash"));
    expect(index).toBeGreaterThanOrEqual(0);
    for (const { body } of requests.slice(index + 1)) {
      const blocks = body.messages.flatMap(m => m.content).filter(b => b.type === "tool_result" && b.tool_use_id === id);
      expect(blocks).toHaveLength(1);
      const content = blocks[0]!.content;
      expect(content).toEqual(message.content);
      if (Array.isArray(content)) content[0]!.text = value;
    }
    return { ...sample, requests, history };
  }
  return [await project(pair[0]), await project(pair[1])] as const;
}

export function compareRuns(key: string, pairs: readonly (readonly [Sample, Sample])[]) {
  function aggregate(index: 0 | 1): Sample {
    const list = pairs.map(pair => pair[index]);
    for (const sample of list) terminal(sample.stops);
    return {
      pid: list[0]!.pid, lane: list[0]!.lane,
      fixture: list.map(s => s.fixture), input: list.map(s => s.input), roots: list.flatMap(s => s.roots),
      requests: list.flatMap(s => s.requests), events: list.flatMap(s => s.events),
      history: list.map(s => s.history), effects: list.flatMap(s => s.effects), stops: list.flatMap(s => s.stops),
    };
  }
  return comparePair(key, aggregate(0), aggregate(1));
}
