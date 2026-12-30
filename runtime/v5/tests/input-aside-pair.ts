import { expect } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Options } from "../profile.ts";
import { until } from "./fixture.ts";
import { withPrivateProfile, heldReply, streamReply, stopPrivateService, instance } from "./host.ts";
import { nonce, rows, startProject } from "./tool-scenario.ts";
import { changes, observeWorkspace, seed, interceptProject, type Body } from "./project-pair.ts";
import { openTUI } from "./tui.ts";
import { windowCase } from "./shell.ts";
import { pasteImage } from "./input-pty.ts";
import { readEntries } from "./input-tui.ts";
import { photo } from "./photo.ts";
import { hash, interjection } from "./rich-input.ts";
import { lastStop, type Sample } from "./paired.ts";

type Script = { input: string[]; replies: string[]; prefix: string; pic?: Buffer };
type Visible = { pid: number; input: string[]; events: string[]; conversation?: string; topics?: string[] };
type Context = { options: Options; script: Script; release(): void };
type Record = { createdAt: number; question: string; answer: string; status: string; images?: { data: string }[]; followUps?: Record[] };

async function terminal({ options, script, release }: Context, config: string): Promise<Visible> {
  const tty = await openTUI(options, config);
  const input: string[] = [], events: string[] = [];
  try {
    for (const [i, draft] of script.input.entries()) {
      if (i > 1) {
        tty.write(i === 2 ? "f" : "\x1b");
        await Bun.sleep(180);
      }
      tty.clear();
      tty.write(draft);
      input.push(await tty.paint(draft, "typed side draft " + i));
      if (i === 1 && script.pic) {
        await pasteImage(tty, script.pic);
        await tty.paint("17x17", "side photo");
      }
      tty.clear();
      tty.write("\r");
      if (i === 0) events.push(await tty.paint(script.prefix, "streaming main"));
      else if (i === 6) {
        await tty.paint("Steering", "double question queued");
        await tty.paint(draft, "double question visible");
        release();
        events.push(await tty.paint(script.prefix + script.replies[0]!, "original answer"));
        events.push(await tty.paint(script.replies[i]!, "main continued"));
      } else {
        events.push(await tty.paint(script.replies[i]!, "topic " + i));
        if (i === 5) { tty.write("\x1b"); await Bun.sleep(230); }
      }
      await Bun.sleep(130);
    }
    await tty.close();
    expect(existsSync(options.p.db)).toBe(false);
    return { pid: tty.pid, input, events };
  } catch (error) { await tty.dispose(); throw error; }
}

async function desktop({ options, script, release }: Context): Promise<Visible> {
  const { p } = options;
  await startProject(options);
  try {
    writeFileSync(join(p.root, "input.json"), JSON.stringify(script.input));
    if (script.pic) writeFileSync(join(p.root, "side photo.png"), script.pic);
    const [view] = await Promise.all([
      windowCase<Visible>("input-aside", p.root),
      until(() => existsSync(join(p.root, "release-parent")), 25000, "active main").then(release),
    ]);
    expect(new Set([view.pid, instance(options).pid, instance(options, "runner").pid]).size).toBe(3);
    expect(new Set(view.topics).size).toBe(4);
    return view;
  } finally { await stopPrivateService(options); }
}

function inspect(options: Options, view: Visible, script: Script, bodies: Body[]) {
  const { p } = options;
  const entries = view.conversation ? rows(p, view.conversation) : readEntries(p);
  const main = entries.filter(r => r.message?.role === "user" || r.message?.role === "assistant")
    .map(row => [row.message!.role, row.message!.content[0]?.text]);
  expect(main).toEqual([["user", script.input[0]], ["assistant", script.prefix + script.replies[0]!],
    ["user", script.input[6]], ["assistant", script.replies[6]]]);
  const session = entries.find(row => row.type === "session")?.id;
  expect(session).toBeTruthy();
  for (const body of bodies) expect(JSON.parse(body.metadata.user_id).session_id).toEqual(session);
  const sources = readdirSync(p.sessions, { recursive: true, encoding: "utf8" }).filter(name =>
    name.includes("/btw-history/") && name.endsWith(".json")).map(path =>
      JSON.parse(readFileSync(join(p.sessions, path), "utf8")) as Record);
  expect(sources).toHaveLength(4);
  sources.sort((a, b) => a.createdAt - b.createdAt);
  const topics = sources.map(topic => [topic, ...topic.followUps ?? []].map(turn => ({
    question: turn.question, answer: turn.answer, status: turn.status,
    images: (turn.images ?? []).map(image => hash(Buffer.from(image.data, "base64"))),
  })));
  expect(topics.map(turns => turns.length)).toEqual([2, 1, 1, 1]);
  const all = topics.flat();
  expect(all.map(t => t.status)).toEqual(["complete", "complete", "complete", "complete", "cancelled"]);
  for (const [index, turn] of all.entries()) {
    const i = index + 1, body = bodies[i]!, original = script.input[i]!.split(" ").at(-1)!;
    expect(turn.question.includes(original)).toBe(true);
    expect(turn.answer).toBe(script.replies[i]!);
    const context = JSON.stringify(body.messages);
    expect(context).toContain(script.input[0]!);
    expect(context).toContain(script.prefix);
    expect(context.includes(script.replies[0]!)).toBe(false);
    if (i === 2) expect(context).toContain(script.replies[1]!);
    if (i > 2) expect(context.includes(script.replies[1]!)).toBe(false);
    const last = body.messages.at(-1)!.content;
    expect(last.find(b => b.type === "text")?.text?.endsWith("Question:\n" + turn.question + "\n</btw>")).toBe(true);
    const images = last.filter(b => b.type === "image").map(b => hash(Buffer.from(
      (b as {source?: {data: string}}).source?.data ?? "", "base64")));
    expect(images).toEqual(i === 1 && script.pic ? [hash(script.pic)] : []);
    expect(turn.images).toEqual(images);
  }
  expect(bodies[6]!.messages.at(-1)!.content.find(b=>b.type==="text")?.text).toBe(interjection(script.input[6]!));
  expect(JSON.stringify(bodies[6]).includes(script.replies[1]!)).toBe(false);
  return { history: { main, topics }, stops: [lastStop(entries)] };
}

export async function sideLane(lane: Sample["lane"], script: Script): Promise<Sample> {
  const requests: { source: string; body: Body }[] = [];
  const parent = Promise.withResolvers<void>(), cancelled = Promise.withResolvers<void>();
  let denied = false;
  const local = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 45, async fetch(req) {
    const source = req.headers.get("source");
    if (req.method !== "POST" || req.headers.has("authorization") || req.headers.has("x-api-key") ||
        source !== "https://api.kimi.com/coding/v1/messages" || new URL(req.url).pathname !== "/v1/messages") {
      denied = true;
      return new Response(null, { status: 403 });
    }
    const raw = await req.text();
    const i = requests.length, answer = script.replies[i];
    if (!answer || raw.includes(answer) || raw.includes("side photo.png") || raw.includes("ompBotPromptChips")) {
      denied = true;
      return new Response(null, { status: 403 });
    }
    requests.push({ source, body: JSON.parse(raw) as Body });
    if (i === 0) return heldReply(script.prefix, answer, () => parent.promise);
    if (i === 5) {
      req.signal.addEventListener("abort", () => cancelled.resolve(), { once: true });
      return heldReply(answer, nonce(), () => cancelled.promise);
    }
    return streamReply(answer);
  } });
  try {
    return await withPrivateProfile(async base => {
      const options = { ...base, project: true as const, port: local.port!, idleMs: 60000 }, { p } = options;
      const files = seed(options, { files: {
        "workspace/.omp/commands/remark.md": "---\nside: true\n---\nremark $1\n",
      }, steps: [], config: "images:\n  noAutoResize: true\n" });
      const before = observeWorkspace(p.workspace);
      const args = { options, script, release: () => parent.resolve() };
      const view = await (lane === "tui" ? terminal(args, interceptProject(options, local.url)) : desktop(args));
      expect(denied).toBe(false);
      expect(requests).toHaveLength(7);
      expect(view.input).toEqual(script.input);
      expect(view.events).toEqual([script.prefix, ...script.replies.slice(1, 6),
        script.prefix + script.replies[0]!, script.replies[6]!]);
      const effects = changes(before, observeWorkspace(p.workspace));
      expect(effects).toEqual([]);
      const outcome = inspect(options, view, script, requests.map(row => row.body));
      return { lane, pid: view.pid, roots: [p.root], requests, events: view.events, input: view.input, ...outcome, effects,
        fixture: { files, replies: script.replies, prefix: script.prefix, picture: script.pic && hash(script.pic) } };
    });
  } finally { parent.resolve(); cancelled.resolve(); local.stop(true); }
}

export function asideScript(picture: boolean): Script {
  return { input: ["parent ", "? ", "", "/btw ", "/remark ", "/btw ", "?? "].map(prefix => prefix + nonce()),
    prefix: nonce(), replies: Array.from({ length: 7 }, nonce), pic: picture ? photo(17) : undefined };
}

export async function pairAside(picture = false) {
  const script = asideScript(picture);
  const [tui, desktop] = await Promise.allSettled([sideLane("tui", script), sideLane("desktop", script)]);
  if (tui.status === "rejected") throw tui.reason;
  if (desktop.status === "rejected") throw desktop.reason;
  return [tui.value, desktop.value] as const;
}
