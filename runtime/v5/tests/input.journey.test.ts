import { beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { until, type Lab } from "./fixture.ts";
import { attach, instance, start, stopPrivateService, streamReply, withModel } from "./host.ts";
import { rawTurns } from "./rich-input.ts";
import { photo, upload } from "./photo.ts";
import { compileShell, windowCase } from "./shell.ts";
import { history } from "./transcript.ts";

beforeAll(compileShell, 360000);

const key = (prefix = "") => "V5_" + prefix + crypto.randomUUID().slice(0, 8).toUpperCase();
const prepare = (lab: Lab) => { lab.options.idleMs = 60000; };
async function reopen(lab: Lab) {
  await stopPrivateService(lab.options);
  await start(lab.options, true);
  const reader = await attach(lab.options);
  expect(await reader.rpc("service.info")).toMatchObject({ running: false });
  return reader;
}

function submitted(lab: Lab, i: number) {
  const content = lab.model.posts[i]?.messages.findLast(m => m.role === "user")?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) throw Error("missing user content");
  const text = content.filter(m => m.type === "text" && !m.text.startsWith("<system-reminder>"));
  expect(text.length).toBe(1);
  return text[0].text as string;
}

test("deliver exactly one committed composition across a window switch", () =>
  withModel(async lab => {
    const { p } = lab;
    const marker = key("HOLD"), draft = key("DRAFT");
    writeFileSync(join(p.root, "input.json"), JSON.stringify([marker, draft]));
    const peer = await lab.connect();
    const flow = async () => {
      await until(() => existsSync(join(p.root, "switched")), 15000, "draft switch");
      const rows = lab.sql<{ id: string }>("SELECT id FROM runs");
      expect(rows).toHaveLength(1);
      lab.model.release(marker);
      await peer.wait(rows[0]!.id);
      writeFileSync(join(p.root, "completed"), "");
    };
    const [[id, original, arrived]] = await Promise.all([windowCase<[string, string, string]>("input-edit", p.root), flow()]);
    expect(original).toBe("前中\n" + marker + "尾");
    expect(arrived).toBe(draft);
    expect(lab.model.posts).toHaveLength(1);
    expect(submitted(lab, 0)).toBe(original);
    expect(rawTurns(lab, id).map(m => m.content[0]?.text)).toEqual([original]);
    const reader = await reopen(lab);
    expect((await history(reader, id)).map(m => m.text)).toEqual([original, "REPLY_" + marker + " FINISH_" + marker]);
    expect(lab.sql("SELECT state FROM runs")).toEqual([{ state: "completed" }]);
    expect(await reader.rpc("service.info")).toMatchObject({ running: false });
    reader.close();
  }, prepare), 45000);

test("preserve six paste boundaries through both windows and cold SDK history", () =>
  withModel(async lab => {
    const tags = Array.from({ length: 12 }, () => key("PASTE"));
    writeFileSync(join(lab.p.root, "input.json"), JSON.stringify(tags));
    const owners = await windowCase<[string, string]>("input-paste", lab.p.root);
    expect(new Set(owners).size).toBe(2);
    const reader = await reopen(lab);
    expect(lab.model.posts.length).toBe(12);
    const samples = [...[99, 100, 999, 1000].map(n => "行\n".repeat(n)), ...[1000, 1001].map(n => "字".repeat(n))];
    for (const [channel, id] of owners.entries()) {
      const raw = rawTurns(lab, id), shown = (await history(reader, id)).filter(m => m.role === "user");
      expect(raw).toHaveLength(6);
      expect(shown).toHaveLength(6);
      let ref = 0;
      for (const [i, sample] of samples.entries()) {
        const j = i + channel * 6;
        const prefix = tags[j]! + "🐈〔粘贴 #1〕", tagged = ![0, 4].includes(i);
        const chip = shown[i]?.chips;
        expect(shown[i]?.text === prefix + sample + "末").toBe(true);
        expect(chip?.length ?? 0).toBe(tagged ? 1 : 0);
        if (tagged) {
          expect(chip![0]).toMatchObject({ offset: prefix.length, length: sample.length });
          expect(raw[i]?.richText).toEqual([prefix, { type: "paste", n: 1, ref: ++ref, wrapped: true, content: [sample] }, " 末"]);
        } else expect(raw[i]?.richText).toBeUndefined();
        expect(raw[i]?.content[0]?.text === prefix + sample + (tagged ? " 末" : "末")).toBe(true);
        const wire = submitted(lab, j);
        const expected = prefix + (tagged ? '<ATT id="' + ref + '">\n' + sample + '\n</ATT> ' : sample) + "末";
        expect(channel ? wire.endsWith("Question:\n" + expected + "\n</btw>") : wire === expected).toBe(true);
        expect(wire.includes("local://paste/") || wire.includes(lab.p.root)).toBe(false);
      }
    }
    expect(await reader.rpc("service.info")).toMatchObject({ running: false });
    reader.close();
  }, prepare), 60000);

test("restore older image names across a queued copy and two conversations", () =>
  withModel(async lab => {
    const { p } = lab;
    const one = photo(18), two = photo(19);
    for (const dir of ["first", "second", "third"]) mkdirSync(join(p.root, dir));
    for (const [name, bytes] of [["first/同名.png", one], ["first/原图.png", two], ["second/同名.png", two],
      ["second/副本.png", one], ["third/副本.png", two]] as const) writeFileSync(join(p.root, name), bytes);
    const tags = [key("HOLD"), ...Array.from({ length: 6 }, () => key("TITLE"))];
    writeFileSync(join(p.root, "input.json"), JSON.stringify(tags));
    const drive = async () => {
      await until(() => existsSync(join(p.root, "held")), 15000, "image follow-up");
      expect(lab.model.posts.length).toBe(1);
      lab.model.release(tags[0]!);
    };
    const [owners] = await Promise.all([windowCase<[string, string]>("input-titles", p.root), drive()]);
    const legacy = await attach(lab.options, "legacy");
    try {
      const data = upload(two, "legacy");
      await legacy.rpc("attachments.put", data);
      const added = await legacy.rpc<{ id: string }>("runs.submit", {
        request: data.request, conversation: data.conversation, images: [data.sha256], text: tags[1],
      });
      await legacy.wait(added.id);
    } finally { legacy.close(); }
    const conversations = [...owners, "legacy"];
    writeFileSync(join(p.root, "input.json"), JSON.stringify(conversations));
    for (let i = 0; i < 2; i++) {
      const reader = await reopen(lab);
      const result = await windowCase("input-titles-cold", p.root);
      expect(result).toEqual([[["同名.png", "原图.png"], ["同名.png", "副本.png"]], [["副本.png"]], [[]]]);
      expect(await reader.rpc("service.info")).toMatchObject({ running: false });
      reader.close();
    }
    expect(lab.model.posts.length).toBe(9);
    const wire = JSON.stringify(lab.model.posts);
    const keys = new Set<string>();
    for (const id of conversations) {
      const turns = rawTurns(lab, id);
      const stored = JSON.stringify(turns);
      for (const secret of [p.root, "同名.png", "副本.png", "原图.png"])
        expect(wire.includes(secret) || stored.includes(secret)).toBe(false);
      for (const turn of turns) for (const chip of turn.ompBotPromptChips ?? []) {
        expect(chip.imageKey).toMatch(/^[0-9a-f-]{36}$/i);
        expect(wire.includes(chip.imageKey!)).toBe(false);
        keys.add(chip.imageKey!);
      }
    }
    expect(keys.size).toBe(5);
    expect(wire.includes("imageKey")).toBe(false);
  }, prepare), 60000);

import { nonce, rows, toolScenario } from "./tool-scenario.ts";

test("reject typed interpreter commands but submit pasted sigils and shell variables as text", () =>
  toolScenario(() => streamReply(nonce()), async ({ peer, p, posts }) => {
    const commands = ["! /bin/pwd", "!! /bin/pwd", "$ print(1)", "$$ print(2)"];
    const values = [...commands, "$HOME " + nonce(), "/usage", "/btw " + nonce(), "? " + nonce()];
    writeFileSync(join(p.root, "input.json"), JSON.stringify(values));
    const [sent, ids] = await windowCase<[string[], string[]]>("input-sigils", p.root);
    expect(sent).toEqual(values);
    expect(new Set(ids).size).toBe(values.length);
    expect(posts).toHaveLength(values.length);
    for (const [index, text] of values.entries()) {
      const blocks = posts[index]!.messages.at(-1)!.content;
      expect(blocks.filter(b => b.text === text)).toHaveLength(1);
      expect(blocks.some(b => b.type === "tool_result")).toBe(false);
    }
    for (const text of commands) {
      const run = await peer.rpc<{ id: string }>("runs.submit", { conversation: "a", request: nonce(), text });
      const result = await peer.wait(run.id, "failed");
      expect(result.reason).toBe("input_unavailable");
    }
    expect(posts).toHaveLength(values.length);
    expect(rows(p).some(row => ["bashExecution", "pythonExecution"].includes(row.message?.role ?? ""))).toBe(false);
  }), 90000);

test("reload command candidates on a live connection and execute only the current choice", async () => {
  const original = nonce(), updated = nonce(), skill = nonce(), args = [nonce(), nonce(), nonce()];
  await toolScenario(() => streamReply(nonce()), async ({ options, p, posts, peer }) => {
    const inspect = await attach(options, undefined, ["desktop", "models"]);
    type Command = { name: string; kind: string; reason?: string };
    const read = () => inspect.rpc<{commands: Command[]}>("commands.list", {});
    try {
      const first = (await read()).commands;
      expect(first.some(item => item.name === "firstcommand" && item.kind === "template")).toBe(true);
      expect(first.find(item => item.name === "quit")?.reason).toBe("unsupported");
      expect(await peer.rpc("service.info")).toMatchObject({ running: false, active: 0 });
      await expect(peer.rpc("commands.list", {})).rejects.toThrow("capability_required");
      writeFileSync(join(p.root, "input.json"), JSON.stringify(args));
      const change = async () => {
        await until(() => existsSync(join(p.root, "menu-visible")), 15000, "opened project command menu");
        expect(posts.length).toBe(1);
        const directory = join(p.workspace, ".omp/prompts");
        const target = join(directory, "secondcommand.md");
        renameSync(join(directory, "firstcommand.md"), target);
        writeFileSync(target, updated + " $1");
        const after = (await read()).commands;
        expect(after.some(item => item.name === "firstcommand")).toBe(false);
        expect(after.some(item => item.name === "secondcommand")).toBe(true);
        writeFileSync(join(p.root, "renamed"), "");
      };
      const [[conversation, runs]] = await Promise.all([
        windowCase<[string, string[]]>("input-commands", p.root), change(),
      ]);
      expect(new Set(runs).size).toBe(3);
      expect(posts).toHaveLength(3);
      for (const [i, marker] of [original, updated, skill].entries()) {
        const tail = JSON.stringify(posts[i]!.messages.at(-1));
        expect(tail.split(marker)).toHaveLength(2);
        expect(tail.includes(args[i]!)).toBe(true);
      }
      const transcript = await history(inspect, conversation);
      expect(transcript.filter(item => item.role === "user").map(item => item.text)).toEqual([
        original + " " + args[0], updated + " " + args[1], "/skill:native-demo " + args[2],
      ]);
      expect(transcript.some(item => item.text.includes(skill))).toBe(false);
    } finally { inspect.close(); }
  }, { prepare(p) {
    const base = join(p.workspace, ".omp"), prompts = join(base, "prompts"), directory = join(base, "skills/native-demo");
    mkdirSync(prompts, { recursive: true });
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(prompts, "firstcommand.md"), original + " $1");
    writeFileSync(join(directory, "SKILL.md"), "---\nname: native-demo\ndescription: demo\n---\nUse " + skill + ".");
  } });
}, 90000);

import { restartImageQueue } from "./input-queue.ts";

test("reconnect before saving two image revisions and refuse a late edit after dispatch", async () => {
  expect(await restartImageQueue()).toBe(3);
}, 90000);

import { Ledger } from "../server/ledger.ts";
import { alive } from "./fixture.ts";

test("cancel in flight after local usage and retry only the confirmed failed run", async () => {
  const first = key("HOLD"), retry = key("RETRY"), unknown = key("HOLD");
  let failed = "";
  await withModel(async lab => {
    const { p, model, options } = lab;
    const [cancelled, completed] = await windowCase<[string, string]>("input-retry", p.root);
    expect(model.posts).toHaveLength(2);
    expect(submitted(lab, 0)).toBe(first);
    expect(submitted(lab, 1)).toBe(retry);
    const outcomes = lab.sql<{id:string;state:string;receipt:string|null}>("SELECT id,state,receipt FROM runs ORDER BY seq");
    expect(outcomes.map(it => [it.id, it.state])).toEqual([[failed, "failed"], [cancelled, "cancelled"], [completed, "completed"]]);
    expect(outcomes.map(it => !!it.receipt)).toEqual([false, false, true]);
    const observer = await attach(options, "failed", ["desktop", "queue"]);
    try {
      await expect(observer.rpc("runs.retry", { id: failed, conversation: "failed", request: nonce() })).rejects.toThrow("unsafe_retry");
      const pending = await observer.submit(unknown, "failed");
      await until(() => model.posts.length === 3);
      const pid = instance(options, "runner").pid;
      process.kill(pid, "SIGKILL");
      await until(() => !alive(pid), 6000, "isolated worker terminated");
      await observer.wait(pending.id, "uncertain");
      await expect(observer.rpc("runs.retry", { id: pending.id, conversation: "failed", request: nonce() }))
        .rejects.toThrow("unsafe_retry");
      expect(model.posts).toHaveLength(3);
    } finally { model.release(first); model.release(unknown); observer.close(); }
  }, lab => {
    prepare(lab);
    const ledger = new Ledger(lab.p.db);
    try {
      failed = ledger.submit({ conversation: "failed", request: nonce(), text: retry }).id;
      ledger.failBeforeDispatch();
      writeFileSync(join(lab.p.root, "input.json"), JSON.stringify([first, failed]));
    } finally { ledger.close(); }
  });
}, 90000);

import { sideBranch, sideSuggestion } from "./input-side.ts";

test("send only the SDK resolved side suggestion once after explicit approval", async () => {
  expect(await sideSuggestion()).toBe(1);
}, 60000);
test("reopen and promote the original SDK fork while the parent continues separately", async () => {
  expect(await sideBranch()).toBe(true);
}, 60000);

import { routeJourney } from "./input-side.ts";

test("refresh steering target on a live connection and route each draft to a single owner", async () => {
  expect(await routeJourney()).toEqual([7, 2]);
}, 75000);

import { desktopProtection, projectProtection } from "./input-protection.ts";
test("bind protected references only for their live authorized editor", async () => {
  expect(await desktopProtection()).toEqual([1, 2, 1]);
  await projectProtection();
}, 90000);

import { desktopPrediction, ticketLifecycle } from "./input-prediction.ts";
test("start cold local completion and isolate opt in sentence prediction", async () => {
  await ticketLifecycle();
  expect(await desktopPrediction()).toBe(4);
}, 50000);

import { desktopReferences, integrationReference, projectReferences } from "./input-references.ts";

test("resolve permitted references through the active project SDK", async () => {
  expect(await projectReferences()).toBe(2);
  expect(await integrationReference()).toStartWith("alpha/note/");
  expect(await desktopReferences()).toEndWith("mcp://sample://alpha/note 结束");
}, 120000);

import { desktopDocuments } from "./input-documents.ts";

test("read selected document content without passing local paths to the model", async () => {
  expect(await desktopDocuments()).toBe(2);
}, 60000);
