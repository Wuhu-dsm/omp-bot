import { Database } from "bun:sqlite";
import { expect } from "bun:test";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Options, Profile } from "../profile.ts";
import { until } from "./fixture.ts";
import { attach, heldReply, instance, launch, stopPrivateService, streamReply, withPrivateProfile, seedCredentials } from "./host.ts";
import { intercept } from "./parity.ts";
import { interjection } from "./rich-input.ts";
import { windowCase } from "./shell.ts";
import { openTUI } from "./tui.ts";
import { lastStop } from "./paired.ts";

type Lane = "desktop" | "tui";
type Block = { type: string; text?: string; source?: { data: string } };
type Message = { role: string; content: Block[] };
type Body = { model: string; metadata: { user_id: string }; messages: Message[]; system?: unknown[]; tools: unknown[] };
type Post = { source: string; body: Body };
type Scenario = { inputs: string[]; replies: string[] };
type Window = { pid: number; owners: string[]; roles: string[]; lines: string[]; deltas: boolean[]; advanced: string };
type Entry = { type: string; id: string; parentId: string | null; customType?: string;
  message?: { role: string; content: Block[]; stopReason?: string; steering?: boolean; richText?: unknown[] } };
type Row = { id: string; receipt: string | null; state: string; worker: string | null; attempt: string | null; cleared: number };
const settings = "composer:\n  predictions: false\nimages:\n  noAutoResize: true\nsteeringTarget: steer\n";
const modes = ["beforeDelta", "afterDelta", "advance", "followUp"] as const;
const marker = () => crypto.randomUUID().replaceAll("-", "").slice(0, 14);
const endpoint = "https://api.kimi.com/coding/v1/messages";
export const scenario = (count: number): Scenario => ({
  inputs: Array.from({ length: count }, () => "q" + marker()),
  replies: Array.from({ length: count }, () => "a" + marker() + " z" + marker()),
});

function cut(reply: string) { return reply.slice(0, reply.indexOf(" ") + 1); }

// Hold the HTTP request itself for the first case, the final delta for
// the others. No timing assumptions about PTY or AppKit redraws.
async function withInput<T>(lane: Lane, script: Scenario, drive: (source: Wire) => Promise<T>) {
  const posts: Post[] = [];
  const key = crypto.randomUUID();
  let issue = "", attempts = 0;
  const releases = script.inputs.map(() => Promise.withResolvers<void>());
  const local = Bun.serve({
    hostname: "127.0.0.1", port: 0, idleTimeout: 60,
    async fetch(req) {
      const i = attempts++;
      const fail = (why: string) => {
        issue ||= why + " #" + i;
        return new Response(null, { status: 403 });
      };
      const source = req.headers.get("source");
      if (source !== endpoint || req.method !== "POST" || req.headers.has("authorization") || req.headers.has("x-api-key"))
        return fail("unexpected transport");
      const raw = await req.text();
      if (raw.includes(key) || raw.includes("isolated-placeholder") || raw.includes("/private/tmp/ob-host-") ||
          raw.includes("ompBotPromptChips")) return fail("private data in request");
      const body: Body = JSON.parse(raw);
      const reply = script.replies[i], lease = releases[i];
      if (!lease || !reply || body.model !== "k3.2-flash" || body.tools.length || body.system?.length ||
          body.messages.length !== 2 * i + 1 || raw.includes(reply)) return fail("unexpected model input");
      const tail = body.messages.at(-1)!;
      const input = script.inputs[i]!;
      const expected = i % 2 && i !== 7 ? interjection(input) : input;
      if (tail.role !== "user" || tail.content.length !== 1 || tail.content[0]?.text !== expected)
        return fail("wrong user or steering envelope");
      posts.push({ source, body });
      if (i === 0 || i % 2) {
        await lease.promise;
        return streamReply(reply);
      }
      const first = cut(reply);
      return heldReply(first, reply.slice(first.length), () => lease.promise);
    },
  });
  try {
    const result = await withPrivateProfile(async opts => {
      const { p } = opts;
      writeFileSync(join(p.agent, "config.yml"), settings, { mode: 0o600 });
      const sdkRoot = intercept(opts, local.url);
      const options = { ...opts, port: 0, sdkRoot, idleMs: 60000 };
      if (lane === "desktop") {
        await seedCredentials(options, [{ provider: "kimi-code", key }]);
        writeFileSync(join(p.root, "input.json"), JSON.stringify(script.inputs));
        expect(await launch(options).exited).toBe(0);
      }
      const wait = (i: number) => until(() => {
        if (issue) throw Error(issue);
        return posts[i];
      }, 18000, "Kimi request " + i);
      const release = (i: number) => {
        expect(posts).toHaveLength(i + 1);
        releases[i]!.resolve();
      };
      try {
        return await drive({ options, posts, wait, release, sdk: opts.sdkRoot, script });
      } finally { for (const lease of releases) lease.resolve(); }
    });
    if (issue) throw Error(issue);
    expect(attempts).toBe(script.inputs.length);
    return result;
  } catch (error) {
    if (issue) throw Error(issue);
    throw error;
  } finally { local.stop(true); }
}

type Wire = { options: Options; posts: Post[]; sdk: string; script: Scenario;
  wait(i: number): Promise<Post>; release(i: number): void };

export function readEntries(p: Profile, file?: string): Entry[] {
  if (!file) {
    const names = readdirSync(p.sessions).filter(name => name.endsWith(".jsonl"));
    expect(names).toHaveLength(1);
    file = names[0]!;
  }
  return readFileSync(join(p.sessions, file), "utf8").trimEnd().split("\n").map(row => JSON.parse(row));
}

function readTurns(p: Profile, posts: Post[], script: Scenario) {
  const entries = readEntries(p);
  const id = entries.find(e => e.type === "session")!.id;
  for (const { body } of posts) expect(body.metadata.user_id).toBe(JSON.stringify({ session_id: id }));
  let previous: string | null = null;
  const ids = new Set<string>(), history = [];
  for (const row of entries) {
    if (row.type === "session" || row.type === "title") continue;
    expect(row.parentId === previous && !ids.has(row.id)).toBe(true);
    ids.add(row.id);
    previous = row.id;
    if (row.type !== "message") continue;
    const msg = row.message!;
    const i = history.length >> 1, reply = Boolean(history.length % 2);
    expect(msg.role).toBe(reply ? "assistant" : "user");
    expect(msg.content.length).toBe(1);
    const text = msg.content[0]?.text;
    expect(text === (reply ? script.replies[i] : script.inputs[i])).toBe(true);
    if (reply) expect(msg.stopReason).toBe("stop");
    else expect(!!msg.steering).toBe(Boolean(i % 2 && i !== 7));
    history.push([msg.role, text, !!msg.steering]);
  }
  expect(history).toHaveLength(script.inputs.length * 2);
  return { history, stops: [lastStop(entries)] };
}

async function upstream({ options, wait, release, posts, sdk, script }: Wire) {
  const tty = await openTUI({ ...options, sdkRoot: sdk }, options.sdkRoot);
  const events: string[] = [], input: string[] = [];
  try {
    for (let i = 0; i < 8; i += 2) {
      const parent = script.inputs[i]!, next = script.inputs[i + 1]!, answer = script.replies[i]!;
      tty.clear();
      tty.write(parent);
      input.push(await tty.paint(parent, "parent draft"));
      tty.write("\r");
      await wait(i);
      if (i) await tty.paint(cut(answer).trim(), "first delta");
      else expect(tty.screen().includes(cut(answer).trim())).toBe(false);
      tty.clear();
      tty.write(next);
      input.push(await tty.paint(next, "next draft"));
      tty.clear();
      tty.write(i >= 4 ? "\x11" : "\r");
      await tty.paint(i >= 4 ? "After yield" : "Steering", "queue disposition");
      await tty.paint(next, "queued content");
      if (i === 4) {
        // The interactive controller restores a follow-up as "=> text".
        // Dequeue that exact draft, remove its prefix, then send with Enter.
        tty.clear();
        tty.write("\x1b[1;2A");
        await tty.paint("Queueing", "dequeued follow-up");
        await tty.paint(next, "restored draft");
        tty.clear();
        tty.write("\x01\x1b[3~\x1b[3~\x1b[3~");
        await tty.paint(next, "steering draft");
        tty.clear();
        tty.write("\r");
        await tty.paint("Steering", "promoted message");
        await tty.paint(next, "promoted draft");
      }
      release(i);
      await wait(i + 1);
      events.push(await tty.paint(answer, "settled parent"));
      release(i + 1);
      events.push(await tty.paint(script.replies[i + 1]!, "settled child"));
    }
    await tty.close();
    expect(existsSync(options.p.db)).toBe(false);
    return { pid: tty.pid, events, input, ...readTurns(options.p, posts, script) };
  } catch (error) {
    await tty.dispose();
    throw error;
  }
}

async function desktop({ options, wait, release, posts, script }: Wire) {
  const { p } = options;
  const db = new Database(p.db, { readonly: true });
  const rows = () => db.query<Row, []>("SELECT id,state,attempt,worker,receipt,input IS NULL AS cleared FROM runs ORDER BY seq").all();
  const observer = await attach(options, undefined, ["desktop", "queue"]);
  const view = windowCase<Window>("input-steering", p.root);
  const delivery: Record<string, object> = {};
  try {
    const drive = async () => {
      for (let round = 0; round < modes.length; round++) {
        const mode = modes[round]!, i = 2 * round;
        await wait(i);
        writeFileSync(join(p.root, "request-" + i), "");
        const accepted = join(p.root, "accepted-" + i);
        await until(() => existsSync(accepted), 12000, "Swift accepted child");
        const before = rows();
        const owner = before[i]!, next = before[i + 1]!;
        expect(before.length).toBe(i + 2);
        expect(readFileSync(accepted, "utf8")).toBe(owner.id);
        expect(owner.state).toBe("running");
        expect(next.state).toBe("queued");
        expect(next.worker).toBe(mode === "followUp" ? null : owner.attempt);
        if (mode !== "followUp")
          await observer.event("run.changed", f => f.params?.id === next.id && f.params.reason === "steer_queued");
        const delta = observer.frames.some(f => f.method === "message.delta" && f.params?.id === owner.id);
        expect(delta).toBe(i > 0);
        release(i);
        await wait(i + 1);
        const parent = (await observer.get(owner.id)).state;
        expect(parent).toBe(mode === "followUp" ? "completed" : "running");
        expect(rows()[i]!.state).toBe(parent);
        release(i + 1);
        await observer.wait(owner.id);
        await observer.wait(next.id);
        const done = rows();
        const original = done[i]!.receipt, receipt = done[i + 1]!.receipt;
        expect(original && receipt).toBeTruthy();
        expect(original === receipt).toBe(mode !== "followUp");
        expect(done[i]!.cleared && done[i + 1]!.cleared).toBe(1);
        const answerId = mode === "followUp" ? next.id : owner.id;
        const text = observer.frames.filter(f => f.method === "message.delta" && f.params?.id === answerId)
          .map(f => f.params!.text).join("");
        expect(text.endsWith(script.replies[i + 1]!)).toBe(true);
        delivery[mode] = { at: i + 1, delta, parent, original, receipt };
      }
    };
    const [result] = await Promise.all([view, drive()]);
    expect(result.advanced).toBe(rows()[5]!.id);
    expect(result.owners).toEqual(rows().filter((_, i) => i % 2 === 0).map(r => r.id));
    expect(result.deltas).toEqual([false, true, true, true]);
    expect(result.roles).toEqual(script.inputs.flatMap(() => ["user", "assistant"]));
    expect(new Set([result.pid, instance(options).pid, instance(options, "runner").pid]).size).toBe(3);
    await stopPrivateService(options);
    const { history, stops } = readTurns(p, posts, script);
    expect(result.lines).toEqual(history.map(item => String(item[1])));
    return { pid: result.pid, input: result.lines.filter((_, i) => i % 2 === 0),
      events: result.lines.filter((_, i) => i % 2 === 1), history, delivery, stops };
  } finally {
    observer.close();
    db.close();
  }
}

export async function steeringLane(lane: Lane, script: Scenario) {
  return withInput(lane, script, async wire => {
    const value = await (lane === "tui" ? upstream(wire) : desktop(wire));
    const { p } = wire.options;
    expect(value.input).toEqual(script.inputs);
    expect(value.events).toEqual(script.replies);
    const effects = readdirSync(p.workspace);
    expect(effects).toEqual([]);
    return { ...value, lane, requests: wire.posts, effects, roots: [p.root],
      fixture: [settings, script.replies, endpoint, modes, "k3.2-flash", []] };
  });
}
