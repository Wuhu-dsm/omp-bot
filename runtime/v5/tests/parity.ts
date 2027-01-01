import { Database } from "bun:sqlite";
import { expect } from "bun:test";
import {
  existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, watch, writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { childEnv, type Options, type Profile } from "../profile.ts";
import { until } from "./fixture.ts";
import { heldReply, instance, launch, preloadSdk, stopPrivateService, streamReply, withPrivateProfile } from "./host.ts";
import { hash } from "./rich-input.ts";
import { windowCase } from "./shell.ts";
import { tuiTurn } from "./tui.ts";
import { lastStop, terminal } from "./paired.ts";

function digest(value: unknown): string {
  const json = JSON.stringify(value, (_, v) => v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  return hash(Buffer.from(json));
}

const cache_control = z.strictObject({ type: z.literal("ephemeral"), ttl: z.enum(["5m", "1h"]).optional() }).optional();
const textBlock = z.strictObject({
  type: z.literal("text"), text: z.string(), cache_control,
});
const imageBlock = z.strictObject({
  type: z.literal("image"), source: z.strictObject({
    type: z.literal("base64"), media_type: z.literal("image/png"), data: z.string(),
  }), cache_control,
});
const messages = z.strictObject({
  model: z.literal("k3.2-flash"), thinking: z.strictObject({ type: z.literal("adaptive") }),
  output_config: z.strictObject({ effort: z.literal("high") }), stream: z.literal(true),
  metadata: z.strictObject({ user_id: z.string() }),
  max_tokens: z.literal(131072), context_management: z.strictObject({
    edits: z.tuple([z.strictObject({ type: z.literal("clear_thinking_20251015"), keep: z.literal("all") })]),
  }),
  system: z.array(textBlock).optional(), tools: z.array(z.object({ name: z.string() }).passthrough()),
  messages: z.array(z.strictObject({
    role: z.enum(["user", "assistant"]), content: z.array(z.union([textBlock, imageBlock])).nonempty(),
  })).nonempty(),
});
type MessageRequest = z.infer<typeof messages>;
type Lane = "tui" | "desktop";
type Scenario = { inputs: string[]; replies: string[]; sentinel: string; image?: Buffer; first?: string };
type View = { pid: number; roles: string[]; lines: string[]; runs: string[] };
const endpoint = "https://api.kimi.com/coding/v1/messages";
const settings = "composer:\n  predictions: false\n";

// Only the transport leaves the two processes. Strip ALL auth and other headers.
// Background discovery is offline and an unexpected POST cannot receive a reply.
export function intercept(options: Options, url: URL) {
  return preloadSdk(options, `
    const send = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      const request = new Request(input, init);
      if (request.method !== "POST") return Promise.resolve(new Response(null, { status: 403 }));
      const source = request.url;
      const allowed = source === "${endpoint}";
      return send("${url}", { method: "POST", redirect: "error", body: allowed ? request.body : null,
        headers: { source: allowed ? source : "unexpected" } });
    };
  `);
}

type Capture = {
  options: Options & { port: number }; sdkRoot: string; received: { source: string; body: MessageRequest }[];
  secrets: string[]; port: number;
};

export async function withCapture<T>(fixture: Scenario, body: (value: Capture) => Promise<T>) {
  const received: Capture["received"] = [];
  const secrets = ["isolated-placeholder"];
  let count = 0, issue = "", displayed = "", done = false;
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(req) {
      const index = count++;
      const fail = (reason: string) => {
        issue ||= reason;
        return new Response(null, { status: 403 });
      };
      const source = req.headers.get("source");
      if (source !== endpoint || req.method !== "POST" ||
          req.headers.has("authorization") || req.headers.has("x-api-key")) return fail("wrong transport");
      const raw = await req.text();
      if (secrets.some(s => raw.includes(s))) return fail("private data reached the wire");
      let json: unknown;
      try { json = JSON.parse(raw); } catch { return fail("invalid JSON on model wire"); }
      const request = messages.safeParse(json);
      if (!request.success) return fail("wrong message shape at " + request.error.issues[0]?.path.join("."));
      const body = request.data;
      const input = fixture.inputs[index], reply = fixture.replies[index];
      const last = body.messages.at(-1);
      if (!input || !reply || last?.role !== "user" || body.messages.length !== 2 * index + 1 ||
          !last.content.some(part => part.type === "text" && part.text.startsWith(input)) ||
          raw.includes(reply) || (fixture.first && raw.includes(fixture.first))) return fail("unexpected or duplicate turn");
      received.push({ source, body });
      if (fixture.first) {
        const first = fixture.first;
        // Upstream holds the trailing word until the next whitespace boundary
        // to avoid disclosing an incomplete secret. Deliver the separator too.
        const prefix = first + " ";
        return heldReply(prefix, reply.slice(prefix.length), async () => {
          await until(() => done || existsSync(displayed), 12000, "first delta not displayed");
          if (done) return;
          if (readFileSync(displayed, "utf8") !== first) throw Error("wrong first visible word");
        });
      }
      return streamReply(reply);
    },
  });
  try {
    const result = await withPrivateProfile(async opts => {
      const options = { ...opts, port: 0, idleMs: 60000 };
      displayed = join(opts.p.root, "displayed");
      const sdkRoot = intercept(options, server.url);
      return body({ options, sdkRoot, received, secrets, port: server.port! });
    });
    // Count through graceful shutdown, including unexpected background inference.
    if (issue) throw Error(issue);
    expect(count).toBe(fixture.inputs.length);
    expect(received.length).toBe(count);
    return result;
  } catch (error) {
    if (issue) throw Error(issue);
    throw error;
  } finally {
    done = true;
    server.stop(true);
  }
}

export async function withoutRunner<T>(p: Profile, read: () => Promise<T>) {
  // A stopped Runner leaves an unlocked SQLite file. Fresh browsing must
  // never create it, and cold reads must preserve the existing one.
  function stamp(name: string) {
    const st = statSync(join(p.bot, name), { bigint: true, throwIfNoEntry: false });
    return st && [st.ino, st.size, st.mtimeNs];
  }
  const files = ["runner.lock", "runner.log"];
  const before = files.map(stamp);
  let started = false;
  const observer = watch(p.bot, (_, name) => { if (name === "runner.instance") started = true; });
  try {
    const result = await read();
    expect(started).toBe(false);
    expect(files.map(stamp)).toEqual(before);
    for (const file of [p.internal, join(p.bot, "runner.instance")]) {
      expect(existsSync(file)).toBe(false);
    }
    return result;
  } finally { observer.close(); }
}

type Entry = {
  id: string; type: string; cwd?: string; parentId: string | null; customType?: string;
  data?: { reminder?: string; id?: string; sdk?: string; attempt?: string; answer?: string };
  message?: { role: string; content: { type: string; text?: string; data?: string }[]; richText?: unknown[];
    stopReason?: string; provider?: string; model?: string };
};

// Inspect the independent on-disk artifacts, not the app's own projection of them.
function journal(p: Profile, fixture: Scenario, view: View | undefined, posts: MessageRequest[], secrets: string[]) {
  const files = readdirSync(p.sessions).filter(name => name.endsWith(".jsonl"));
  expect(files).toHaveLength(1);
  const bytes = readFileSync(join(p.sessions, files[0]!));
  // A local journal necessarily contains its own cwd, never the credentials or the bait file.
  expect(secrets.some(s => s !== p.root && bytes.includes(s))).toBe(false);
  const rows: Entry[] = bytes.toString("utf8").trimEnd().split("\n").map(s => JSON.parse(s));
  const headers = rows.filter(row => row.type === "session");
  expect(headers.length).toBe(1);
  const header = headers[0]!;
  // The SDK reserves the optional title slot ahead of the session header.
  const start = rows[0]?.type === "title" ? 1 : 0;
  expect(rows[start] === header && !!header.id).toBe(true);
  expect(realpathSync(header.cwd!) === p.workspace).toBe(true);
  for (const post of posts) {
    expect(post.metadata.user_id === JSON.stringify({ session_id: header.id })).toBe(true);
  }
  const ids = new Set<string>();
  let previous: string | null = null;
  for (const row of rows.slice(start + 1)) {
    expect(row.parentId === previous && !!row.id && !ids.has(row.id), "broken or forked SDK chain").toBe(true);
    ids.add(row.id);
    previous = row.id;
  }
  const turns = rows.filter(row => row.type === "message");
  expect(turns.length).toBe(2 * posts.length);
  const history = turns.map(({ message: m }, index) => {
    const i = index >> 1, reply = index % 2 === 1;
    expect(m?.role).toBe(reply ? "assistant" : "user");
    if (!m || !Array.isArray(m.content)) throw Error("missing SDK content");
    if (reply) {
      expect(m.stopReason).toBe("stop");
      expect(m.provider).toBe("kimi-code");
      expect(m.model).toBe(posts[i]!.model);
    }
    const text = m.content[0]?.text;
    const image = !reply && fixture.image && i === posts.length - 1;
    expect(m.content.length).toBe(image ? 2 : 1);
    expect(m.content[0]?.type).toBe("text");
    if (image) {
      expect(text === fixture.inputs[i] + " ").toBe(true);
      expect(Bun.deepEquals(m.richText, [fixture.inputs[i],
        { type: "image", n: 1, ref: 1, dims: { w: 32, h: 32 } }, " "])).toBe(true);
      expect(m.content[1]?.type).toBe("image");
      expect(m.content[1]?.data === "blob:sha256:" + hash(fixture.image!)).toBe(true);
    } else expect(text === (reply ? fixture.replies[i] : fixture.inputs[i])).toBe(true);
    return [m.role, text];
  });
  const commits = rows.filter(row => row.customType === "omp-bot.v5.completed");
  expect(commits.length).toBe(view ? posts.length : 0);
  if (view) {
    const db = new Database(p.db, { readonly: true });
    try {
      expect(db.query("SELECT sdk,file FROM conversations").all()).toEqual([{ sdk: header.id, file: files[0] }]);
      const runs = db.query("SELECT id,attempt,state,receipt,input IS NULL AS cleared FROM runs ORDER BY seq").all();
      expect(runs).toEqual(commits.map((row, i) => {
        expect(row.data?.id).toBe(view.runs[i]);
        expect(row.data?.sdk).toBe(header.id);
        expect(row.data?.answer).toBe(turns[i * 2 + 1]!.id);
        return { id: view.runs[i], attempt: row.data!.attempt, state: "completed", receipt: row.id, cleared: 1 };
      }));
    } finally { db.close(); }
  }
  const reminders = rows.filter(r => r.customType === "date-cwd-reminder").map(r => r.data?.reminder);
  // The PTY can spell /private/tmp as /tmp. Its journaled spelling resolves to this workspace above.
  for (const reminder of reminders) expect(reminder?.includes(header.cwd!)).toBe(true);
  return { history, session: header.id, reminders, fileHash: hash(bytes), stop: lastStop(rows) };
}

function projectFiles(root: string) {
  const files: Record<string, string> = Object.create(null);
  function walk(dir: string) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const name = join(dir, entry.name);
      if (name === ".git" && entry.isDirectory()) continue;
      if (entry.isDirectory()) {
        files[name] = "directory";
        walk(name);
      } else if (entry.isFile()) files[name] = hash(readFileSync(join(root, name)));
      else throw Error("unexpected project entry");
    }
  }
  walk("");
  return files;
}

export async function drive(lane: Lane | "tui-context", fixture: Scenario) {
  return withCapture(fixture, async ({ options, sdkRoot, received, secrets, port }) => {
    const { p } = options;
    let revision: string | undefined;
    if (fixture.first) {
      const env = { ...childEnv(options), GIT_OPTIONAL_LOCKS: "0" };
      const git = Bun.spawnSync(["/usr/bin/git", "init", "--quiet", "--template=", "--initial-branch=main"],
        { cwd: p.workspace, env });
      expect(git.exitCode).toBe(0);
      const link = Bun.spawnSync(["/usr/bin/git", "rev-parse", ":vendor/oh-my-pi"],
        { cwd: join(import.meta.dir, "../../.."), env });
      if (link.exitCode !== 0) throw Error("cannot identify upstream revision");
      revision = link.stdout.toString().trim();
    }
    const marker = join(p.workspace, "private.txt");
    writeFileSync(marker, fixture.sentinel);
    const configFile = join(p.agent, "config.yml");
    writeFileSync(configFile, settings);
    if (fixture.image) {
      const skill = join(p.workspace, ".omp/skills/probe");
      mkdirSync(skill, { recursive: true });
      writeFileSync(join(skill, "SKILL.md"), "---\nname: probe\ndescription: probe\n---\n" + fixture.sentinel);
      writeFileSync(join(p.workspace, "AGENTS.md"), fixture.sentinel);
    }
    const before = projectFiles(p.workspace);
    const config = digest([before, readFileSync(configFile, "utf8"),
      fixture.replies, fixture.first, endpoint, "k3.2-flash", "high", []]);
    let pid: number, draft: string, replies: string[], view: View | undefined;
    if (lane !== "desktop") {
      const tty = await tuiTurn(options, sdkRoot, fixture.inputs[0]!, fixture.first!, fixture.replies[0]!,
        lane === "tui-context");
      pid = tty.pid;
      draft = tty.draft;
      replies = [tty.reply];
    } else {
      const key = crypto.randomUUID();
      secrets.push(key);
      writeFileSync(join(p.root, "kimi.key"), key, { mode: 0o600 });
      writeFileSync(join(p.root, "input.json"), JSON.stringify(fixture.inputs));
      if (fixture.image) writeFileSync(join(p.root, "selected.png"), fixture.image);
      expect(await launch({ ...options, sdkRoot }, ["--personal"]).exited).toBe(0);
      view = await windowCase<View>("baseline-chat", p.root);
      pid = view.pid;
      expect(new Set([pid, instance(options).pid, instance(options, "runner").pid]).size).toBe(3);
      expect(view.roles).toEqual(fixture.inputs.flatMap(() => ["user", "assistant"]));
      expect(Bun.deepEquals(view.lines.filter((_, i) => i % 2 === 0), fixture.inputs)).toBe(true);
      draft = view.lines[0]!;
      replies = view.lines.filter((_, i) => i % 2 === 1);
      expect(view.runs.length).toBe(fixture.inputs.length);
    }
    expect(draft === fixture.inputs[0]).toBe(true);
    expect(Bun.deepEquals(replies, fixture.replies)).toBe(true);
    const posts = received.map(r => r.body);
    expect(posts.length).toBe(fixture.inputs.length);
    for (const dir of [p.workspace, p.home, p.root]) expect(existsSync(join(dir, "forbidden"))).toBe(false);
    const partial = fixture.first && readFileSync(join(p.root, "displayed"), "utf8");
    expect(partial === fixture.first).toBe(true);
    const record = journal(p, fixture, view, posts, secrets);
    if (view && fixture.image) {
      await stopPrivateService(options);
      renameSync(join(p.root, "selected.png"), join(p.root, "expected.png"));
      const lines = await withoutRunner(p, async () => {
        expect(await launch({ ...options, sdkRoot }, ["--personal"]).exited).toBe(0);
        return windowCase<string[]>("baseline-reopen", p.root);
      });
      expect(Bun.deepEquals(lines, view.lines)).toBe(true);
      expect(journal(p, fixture, view, posts, secrets).fileHash).toBe(record.fileHash);
    }
    const after = projectFiles(p.workspace);
    const effects = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
      .filter(k => before[k] !== after[k]).map(k => digest([k, before[k], after[k]]));
    expect(effects).toHaveLength(0);
    return { ...record, draft, replies, partial, posts, pid, fixture: config, port, lane, effects,
      revision, provider: received[0]!.source, workspace: p.workspace };
  });
}

// Only write digests of the values observed on this lane.
export function observeChat(sample: Awaited<ReturnType<typeof drive>>) {
  const { lane } = sample;
  if (lane === "tui-context" || !sample.partial || !sample.revision) throw Error("expected a matched live entry");
  const { OMP_M30_DIR: directory, OMP_M30_NONCE: nonce, OMP_M30_RUN: run } = process.env;
  const { model, thinking, output_config, metadata, system, tools, messages: context, ...rest } = sample.posts[0]!;
  // Isolated twins cannot share a workspace path. Compare the reminder after
  // substituting this lane's own cwd, including the PTY spelling of /tmp.
  const roots = [sample.workspace, sample.workspace.replace(/^\/private\/tmp\//, "/tmp/")];
  const local = (value: unknown) => {
    let text = JSON.stringify(value);
    for (const root of roots) text = text.replaceAll(root, "$workspace");
    return JSON.parse(text);
  };
  const request = {
    provider: digest(sample.provider), model: digest(model), effort: digest([thinking, output_config]),
    // The provider-side ID was matched to this lane's single SDK session in journal().
    parameters: digest({ ...rest, metadata: { user_id: metadata.user_id.replace(sample.session, "$session") } }),
    system: (system ?? []).map(block => digest(local(block))), tools: tools.map(tool => digest(local(tool))),
    context: context.flatMap(m => m.content.map(block => digest([m.role, local(block)]))),
    attachments: [], calls: [], results: [],
  };
  if (directory === undefined && nonce === undefined && run === undefined) return request;
  if (!directory || !nonce || !run) throw Error("missing comparison challenge");
  const key = "M3.0.1-05";
  const record = {
    case: key, lane, nonce, run, revision: sample.revision, pid: sample.pid,
    fixture: sample.fixture, input: digest(sample.draft), requests: [request],
    events: [sample.partial, ...sample.replies].map(digest), effects: sample.effects,
    history: digest(sample.history), terminal: terminal([sample.stop]),
  };
  writeFileSync(join(directory, key + "." + lane + ".json"), JSON.stringify(record), { mode: 0o600, flag: "wx" });
  return request;
}
