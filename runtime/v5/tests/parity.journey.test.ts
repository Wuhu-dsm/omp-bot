import { beforeAll, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { attach, start } from "./host.ts";
import { drive, observeChat, withCapture, withoutRunner } from "./parity.ts";
import { photo } from "./photo.ts";
import { compileShell, windowCase } from "./shell.ts";

beforeAll(compileShell, 360000);

const marker = () => crypto.randomUUID().replaceAll("-", "").slice(0, 16);

test("compare a live TUI and Swift first turn on the Kimi wire", async () => {
  const question = "q" + marker(), first = "a" + marker();
  const sample = { inputs: [question], first, replies: [first + " " + marker()], sentinel: crypto.randomUUID() };
  const results = await Promise.allSettled([drive("tui", sample), drive("desktop", sample), drive("tui-context", sample)]);
  const [tui, desktop, control] = results.map(result => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  });
  if (!tui || !desktop || !control) throw Error("missing first turn");
  const all = [tui, desktop, control];
  for (const key of ["pid", "port", "session"] as const) expect(new Set(all.map(v => v[key])).size).toBe(3);
  for (const observation of all) {
    expect(observation.fixture).toBe(desktop.fixture);
    expect(observation.history).toEqual(desktop.history);
    expect(observation.replies).toEqual(desktop.replies);
    const body = observation.posts[0]!;
    expect(body.messages.length).toBe(1);
    const parts = body.messages[0]!.content;
    const last = parts.at(-1);
    expect(last?.type === "text" && last.text === question).toBe(true);
    if (observation === control) {
      expect(body.system?.length).toBe(1);
      expect(body.system?.[0]?.text.startsWith("<project-context>")).toBe(true);
      expect(parts.length).toBe(2);
      expect(control.reminders.length).toBe(1);
      expect(parts[0]?.type === "text" && parts[0].text === control.reminders[0]).toBe(true);
    } else {
      expect(body.system).toBeUndefined();
      expect(parts.length).toBe(1);
      expect(observation.reminders).toHaveLength(0);
    }
  }
  expect(observeChat(tui)).toEqual(observeChat(desktop));
}, 75000);

test("keep cancelled setup offline and private chat references literal", async () => {
  const draft = marker();
  await withCapture({ inputs: [], replies: [], sentinel: draft }, async ({ options, sdkRoot }) => {
    const { p } = options;
    writeFileSync(join(p.root, "input.json"), JSON.stringify([draft]));
    await withoutRunner(p, async () => {
      await start({ ...options, sdkRoot });
      expect(await windowCase("baseline-browse", p.root)).toEqual(["稍后设置", "连接供应商", "稍后设置"]);
      const peer = await attach(options);
      try {
        expect(await peer.rpc("service.info")).toMatchObject({ configured: false, active: 0, running: false });
        expect(await peer.rpc("runs.list")).toEqual([]);
        expect(await peer.rpc("sessions.list")).toEqual([]);
      } finally { peer.close(); }
    });
  });

  const inputs = ["/skill:probe @private.txt @s:provider-key @AGENTS.md " + marker(),
    "!touch forbidden # @../kimi.key " + marker()];
  const image = photo(32), replies = [marker(), marker()];
  const result = await drive("desktop", { inputs, replies, image, sentinel: crypto.randomUUID() });
  for (const [i, post] of result.posts.entries()) {
    expect(post.system).toBeUndefined();
    expect(post.messages.map(m => m.role)).toEqual(i === 0 ? ["user"] : ["user", "assistant", "user"]);
    const first = post.messages[0]!.content;
    expect(first.length === 1 && first[0]?.type === "text" && first[0].text === inputs[0]).toBe(true);
    expect(JSON.stringify(post).includes(draft)).toBe(false);
  }
  const second = result.posts[1]!.messages;
  const previous = second[1]!.content;
  expect(previous.length === 1 && previous[0]?.type === "text" && previous[0].text === replies[0]).toBe(true);
  const blocks = second[2]!.content;
  expect(blocks.length).toBe(2);
  expect(blocks[0]?.type === "text" && blocks[0].text === inputs[1] + '<IMG id="1" size="32x32"/> ').toBe(true);
  expect(blocks[1]?.type === "image" && blocks[1].source.data === image.toString("base64")).toBe(true);
}, 60000);
