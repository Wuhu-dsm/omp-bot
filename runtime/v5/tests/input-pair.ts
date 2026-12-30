import { expect } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Options } from "../profile.ts";
import { until } from "./fixture.ts";
import { attach, instance, stopPrivateService, streamReply, withPrivateProfile } from "./host.ts";
import { readEntries } from "./input-tui.ts";
import { pasteImage } from "./input-pty.ts";
import { comparePair, lastStop, type Sample } from "./paired.ts";
import { photo } from "./photo.ts";
import { compareRuns, changes, interceptProject, observeWorkspace, seed, type Body } from "./project-pair.ts";
import { hash } from "./rich-input.ts";
import { windowCase } from "./shell.ts";
import { nonce, startProject } from "./tool-scenario.ts";
import { history } from "./transcript.ts";
import { openTUI } from "./tui.ts";

type Step = {
  marker: string; text: string[]; images: number[];
  paste?: true; queued?: true; revision?: string; local?: true;
};
type View = { pid: number; drafts: string[]; replies: string[]; local: boolean };
type Desktop = View & { runs: string[]; selection: string };
type Script = { steps: Step[]; replies: string[]; files: Record<string, string>; pics: Map<number, Buffer> };
type Wire = { source: string; body: Body };
type Fixture = { script: Script; options: Options; config: string; releases: Map<number, PromiseWithResolvers<void>> };
type Journal = ReturnType<typeof readEntries>;
const typed = (text: string, marker = text): Step => ({ text: [text], images: [], marker });

export function inputScript(kind: "source" | "media" | "local"): Script {
  const marker = nonce(), extra = nonce(), token = nonce();
  const prompt = "/tasknote " + marker, body = marker + " /tasknote 〔粘贴 #1〕";
  const template = typed(prompt, marker);
  const natural = typed(body, marker);
  const steps: Step[] = kind === "source" ? [
    natural, { ...natural, paste: true }, { ...natural, images: [17], text: [body, ""] },
    typed(nonce()), { ...natural, queued: true }, template, typed('review @"note with spaces.md"', "review"),
  ] : kind === "media" ? [
    { text: [marker, "", "middle", "end"], images: [16, 19, 25], marker },
    { text: ["", ""], images: [25], marker: "25x25" },
    { text: [Array(100).fill("! /bin/pwd").join("\n"), extra], images: [], marker: extra, paste: true },
    typed(nonce()), { text: [token, "note"], images: [16], marker: token, queued: true, revision: " revised" },
  ] : [{ ...typed("/usage"), local: true }, template, typed(".")];
  const files = { "workspace/.omp/prompts/tasknote.md": "Task " + token + " arg $1",
    "workspace/note with spaces.md": extra };
  return { steps, files, replies: steps.filter(step => !step.local).map(() => "reply" + nonce()),
    pics: new Map([...new Set(steps.flatMap(step => step.images))].map(n => [n, photo(n)])) };
}

async function interactive({ script, options, config, releases }: Fixture): Promise<View> {
  const tty = await openTUI(options, config);
  const drafts: string[] = [], replies: string[] = [];
  const answered = async () => { replies.push(await tty.paint(script.replies[replies.length]!, "SDK answer")); };
  let local = false;
  try {
    for (const [i, step] of script.steps.entries()) {
      tty.clear();
      if (step.paste) {
        tty.write("\x1b[200~" + step.text[0]! + "\x1b[201~");
        if (step.text.length > 1) {
          await tty.paint("Pasted 100 lines", "default paste selector");
          await tty.paint("Attach as a wrapped block", "first paste action");
          tty.clear();
          tty.write("\r");
          await tty.paint("+100 lines", "wrapped paste");
          tty.write(step.text[1]!);
        }
        drafts.push(await tty.paint(step.marker, "paste"));
      } else {
        if (step.text[0]) tty.write(step.text[0]);
        if (!step.text[0]) expect(step.images.length).toBeGreaterThan(0);
        else drafts.push(await tty.paint(step.marker, "typed draft"));
        for (const [at, dimension] of step.images.entries()) {
          await pasteImage(tty, script.pics.get(dimension)!);
          const shown = await tty.paint(dimension + "x" + dimension, "clipboard image");
          if (!step.text[0]) drafts.push(shown);
          if (step.text[at + 1]) {
            tty.write(step.text[at + 1]!);
            await tty.paint(step.text[at + 1]!, "typed after image");
          }
        }
      }
      tty.clear();
      if (step.local) {
        tty.write("\r");
        await tty.paint("No usage data available", "local usage on an empty project");
        local = true;
        continue;
      }
      if (step.queued) {
        tty.write("\x11");
        await tty.paint("After yield", "pending follow-up");
        await tty.paint(step.marker, "queued draft");
        if (step.revision) {
          tty.clear();
          tty.write("\x1b[1;2A");
          await tty.paint("Queueing", "returned editable follow-up");
          await tty.paint(step.marker, "restored text");
          tty.clear();
          tty.write("\x05" + step.revision);
          await tty.paint(step.revision.trim(), "queue edit");
          tty.clear();
          tty.write("\r");
          await tty.paint("After yield", "edited follow-up");
          await tty.paint(step.revision.trim(), "edited display");
        }
        releases.get(i)!.resolve();
        await answered();
      } else tty.write("\r");
      if (script.steps[i + 1]?.queued) await until(() => releases.has(i + 1), 16000, "active parent");
      else await answered();
    }
    await tty.close();
    expect(existsSync(options.p.db)).toBe(false);
    return { pid: tty.pid, drafts, replies, local };
  } catch (e) { await tty.dispose(); throw e; }
}

async function desktop({ script, options, releases }: Fixture): Promise<Desktop> {
  const { p } = options;
  writeFileSync(join(p.root, "input.json"), JSON.stringify(script.steps));
  for (const [number, pic] of script.pics) {
    const filename = join(p.root, "clips", String(number), "repeat name.png");
    mkdirSync(dirname(filename), { recursive: true });
    writeFileSync(filename, pic);
  }
  await startProject(options);
  try {
    const drive = async () => {
      for (const [i, step] of script.steps.entries()) {
        if (!step.queued) continue;
        const release = await until(() => releases.get(i), 16000, "active desktop parent");
        writeFileSync(join(p.root, "hold-" + i), "");
        await until(() => existsSync(join(p.root, "release-" + i)), 16000, "desktop queue receipt");
        release.resolve();
      }
    };
    const [view] = await Promise.all([windowCase<Desktop>("input-pair", p.root), drive()]);
    expect(new Set([view.pid, instance(options).pid, instance(options, "runner").pid]).size).toBe(3);
    expect(new Set(view.runs).size).toBe(script.replies.length);
    return view;
  } finally { await stopPrivateService(options); }
}

function inspect(script: Script, requests: Wire[], entries: Journal, view?: Desktop) {
  const sdk = entries.find(e => e.type === "session")!.id;
  for (const { body } of requests) expect(JSON.parse(body.metadata.user_id).session_id).toBe(sdk);
  const records = entries.filter(e => e.type === "message");
  const replies = records.filter(e => e.message?.role === "assistant");
  expect(replies.map(e => e.message!.content[0]!.text)).toEqual(script.replies);
  expect(replies.every(e => e.message!.stopReason === "stop")).toBe(true);
  const receipts = entries.filter(e => e.customType === "omp-bot.v5.completed");
  expect(receipts).toHaveLength(view?.runs.length ?? 0);
  if (view) {
    const targets = receipts.map(r => (r as {data?: {id?: string; answer?: string}}).data);
    expect(targets.map(t => t?.id)).toEqual(view.runs);
    expect(targets.map(t => t?.answer)).toEqual(replies.map(r => r.id));
  }
  const questions = records.filter(e => ["user", "developer"].includes(e.message!.role));
  const steps = script.steps.filter(s => !s.local);
  expect(questions).toHaveLength(steps.length);
  let ref = 0;
  for (const [i, step] of steps.entries()) {
    const { role, content, richText } = questions[i]!.message!;
    const last = requests[i]!.body.messages.at(-1)!.content;
    const pure = step.marker === ".", first = step.text[0]!;
    expect(role).toBe(pure ? "developer" : "user");
    const authored = content[0]!.text;
    const template = script.files["workspace/.omp/prompts/tasknote.md"]!;
    if (pure) {
      expect(authored?.includes("continue.")).toBe(true);
      expect(last.some(block => block.text === authored)).toBe(true);
      continue;
    }
    if (first.startsWith("/tasknote ")) {
      expect(authored).toBe(template.replace("$1", step.marker));
      expect(last.some(block => block.text === authored)).toBe(true);
    } else if (first.startsWith("review ")) {
      expect(authored).toBe(first);
      expect(last.filter(b => b.text?.includes(script.files["workspace/note with spaces.md"]!))).toHaveLength(1);
    } else if (step.paste && step.text.length > 1) {
      const text = step.text[0]!, tail = step.text[1]!;
      expect(authored === text + " " + tail).toBe(true);
      expect(last.some(b => b.text?.endsWith("\n" + text + "\n</ATT> " + tail))).toBe(true);
    } else {
      expect(authored).toBe(step.text.join(" ") + (step.revision ?? ""));
      // A real edit withdrew a queued image whose reference had already been
      // allocated. It must not appear on the wire or be reused by its replacement.
      if (step.revision) ref += step.images.length;
      const rich: unknown[] = [];
      let model = "";
      for (const [at, part] of step.text.entries()) {
        const n = step.images[at], text = (at > 0 ? " " : "") + part + (!n ? step.revision ?? "" : "");
        if (text) rich.push(text);
        model += text;
        if (n) {
          rich.push({ type: "image", n: at + 1, ref: ++ref, dims: { w: n, h: n } });
          model += '<IMG id="' + ref + '" size="' + n + "x" + n + '"/>';
        }
      }
      expect(richText).toEqual(rich);
      expect(last.some(b => b.text === model)).toBe(true);
    }
    const pics = step.images.map(n => hash(script.pics.get(n)!));
    expect(content.filter(b => b.type === "image").map(b => (b as {data?: string}).data)).toEqual(
      pics.map(h => "blob:sha256:" + h));
    expect(last.filter(b => b.type === "image").map(b => {
      const data = (b as {source?: {data?: string}}).source?.data;
      if (!data) throw Error("non-inline provider image");
      return hash(Buffer.from(data, "base64"));
    })).toEqual(pics);
  }
  let parent: string | null = null;
  for (const row of entries.filter(e => !["session", "title"].includes(e.type))) {
    expect(row.parentId === parent && !!row.id).toBe(true);
    parent = row.id;
  }
  return records.map(({ message }) => {
    const { role, content, richText, stopReason, steering } = message!;
    return { role, content, richText, stopReason, steering };
  });
}

async function runInputLane(lane: Sample["lane"], script: Script): Promise<Sample> {
  const requests: Wire[] = [], releases = new Map<number, PromiseWithResolvers<void>>();
  const indices = script.steps.flatMap((s, i) => s.local ? [] : [i]);
  let issue = "";
  const local = Bun.serve({
    hostname: "127.0.0.1", port: 0, idleTimeout: 45,
    async fetch(req) {
      const i = requests.length, source = req.headers.get("source"), address = new URL(req.url);
      const deny = (name: string) => { issue ||= name; return new Response(null, { status: 403 }); };
      if (req.method !== "POST" || source !== "https://api.kimi.com/coding/v1/messages" ||
          address.pathname !== "/v1/messages" || req.headers.has("authorization") || req.headers.has("x-api-key"))
        return deny("unexpected provider route");
      const reply = script.replies[i], raw = await req.text();
      if (!reply || raw.includes(reply) || /repeat name.png|missing.png|ompBotPromptChips|isolated-placeholder|imageKey/.test(raw))
        return deny("unplanned request or private marker");
      const body = JSON.parse(raw) as Body;
      if (!body.stream || !body.messages.length || !body.model || !body.tools.length) return deny("invalid agent request");
      requests.push({ source, body });
      const next = indices[i]! + 1;
      if (script.steps[next]?.queued) {
        const lock = Promise.withResolvers<void>();
        releases.set(next, lock);
        await lock.promise;
      }
      return streamReply(reply);
    },
  });
  try {
    return await withPrivateProfile(async base => {
      const options = { ...base, project: true as const, port: local.port!, idleMs: 60000 }, { p } = options;
      const files = seed(options, { files: script.files, steps: [], config: "images:\n  noAutoResize: true\n" });
      const before = observeWorkspace(p.workspace);
      const fixture = { files, steps: script.steps, replies: script.replies,
        pics: [...script.pics].map(([num, pic]) => [num, hash(pic)]) };
      const config = lane === "tui" ? interceptProject(options, local.url) : "";
      const args = { script, options, config, releases };
      const view = await (lane === "tui" ? interactive(args) : desktop(args));
      if (issue) throw Error(issue);
      expect(requests.length).toBe(script.replies.length);
      expect(view.local).toBe(script.steps.some(s => s.local));
      expect(view.drafts).toEqual(script.steps.map(s => s.marker));
      expect(view.replies).toEqual(script.replies);
      const effects = changes(before, observeWorkspace(p.workspace));
      expect(effects).toEqual([]);
      const entries = readEntries(p);
      const journal = inspect(script, requests, entries, "runs" in view ? view as Desktop : undefined);
      if ("selection" in view && script.steps.some(step => step.revision)) {
        await startProject(options);
        const reader = await attach(options);
        try {
          const page = await history(reader, String(view.selection));
          expect(page.filter(i => i.role === "user").at(-1)?.text).toBe(
            script.steps.at(-1)!.text.join("") + script.steps.at(-1)!.revision);
          expect(await reader.rpc("service.info")).toMatchObject({ running: false });
        } finally { reader.close(); await stopPrivateService(options); }
      }
      return { lane, pid: view.pid, roots: [p.root], fixture, requests, history: journal,
        effects, events: [view.local, ...view.replies], input: view.drafts, stops: [lastStop(entries)] };
    });
  } catch (error) {
    if (issue) throw Error(lane + " " + issue);
    throw error;
  } finally { for (const release of releases.values()) release.resolve(); local.stop(true); }
}

export async function pairedInput(key: string, script: Script, extra?: readonly [Sample, Sample]) {
  const pair = await Promise.allSettled([runInputLane("tui", script), runInputLane("desktop", script)]);
  if (pair[0].status === "rejected") throw pair[0].reason;
  if (pair[1].status === "rejected") throw pair[1].reason;
  if (extra) return compareRuns(key, [[pair[0].value, pair[1].value], extra]);
  return comparePair(key, pair[0].value, pair[1].value);
}
