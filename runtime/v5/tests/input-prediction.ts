import { expect } from "bun:test";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alive, until } from "./fixture.ts";
import { attach, withModel } from "./host.ts";
import { nonce } from "./tool-scenario.ts";
import { rawTurns } from "./rich-input.ts";
import { windowCase } from "./shell.ts";

type Hint = { suffix: string; ticket: string };
export async function ticketLifecycle() {
  return withModel(async lab => {
    const { p } = lab;
    const first = await attach(lab.options, "one"), second = await attach(lab.options, "two");
    const idle = await attach(lab.options);
    const worker = join(p.agent, "prediction", "worker.pid");
    const query = { before: "Thank ", prefix: "yo" };
    const stale = await first.rpc<Hint>("editor.predict", query);
    const current = await first.rpc<Hint>("editor.predict", query);
    const peer = await second.rpc<Hint>("editor.predict", query);
    const pid = Number(readFileSync(worker, "utf8"));
    try {
      expect(current.suffix).toBe("u");
      expect(stale.ticket).not.toBe(current.ticket);
      expect(await first.rpc("editor.feedback", { ticket: stale.ticket, accepted: true })).toEqual({ saved: false });
      expect(await first.rpc("editor.feedback", { ticket: peer.ticket, accepted: true })).toEqual({ saved: false });
      await first.rpc("sessions.edit", { conversation: "new-room" });
      await first.rpc("sessions.edit", { conversation: "one" });
      expect(await first.rpc("editor.feedback", { ticket: current.ticket, accepted: true })).toEqual({ saved: false });
      expect(await second.rpc("editor.feedback", { ticket: peer.ticket, accepted: false })).toEqual({ saved: true });
      expect(await second.rpc("editor.feedback", { ticket: peer.ticket, accepted: true })).toEqual({ saved: false });
      expect(lab.model.posts).toHaveLength(0);
      expect(await first.rpc("sessions.list")).toEqual([]);
    } finally {
      first.close();
      expect(pid > 1 && alive(pid)).toBe(true);
      second.close();
      try { await until(() => !alive(pid) && !existsSync(worker), 8000, "released last local completion"); }
      finally { idle.close(); }
    }
  });
}

export async function desktopPrediction() {
  let count = 0;
  await withModel(async lab => {
    const { p } = lab;
    const state = join(p.agent, "prediction"), worker = join(state, "worker.pid");
    expect(existsSync(state) ? readdirSync(state) : []).toEqual([]);
    const prompts = [0, 1, 2].map(() => "V5_" + nonce().toUpperCase());
    writeFileSync(join(p.root, "input.json"), JSON.stringify(prompts));
    let pid = 0;
    const drive = async () => {
      await until(() => existsSync(join(p.root, "native-word")), 10000, "local suggestion");
      pid = Number(readFileSync(worker, "utf8"));
      expect(pid > 1 && alive(pid)).toBe(true);
      expect(lab.model.posts).toHaveLength(0);
      writeFileSync(join(p.root, "prediction-go"), "");
    };
    const [[id, suggestion]] = await Promise.all([
      windowCase<[string, string]>("input-prediction", p.root), drive(),
    ]);
    await until(() => !alive(pid) && !existsSync(worker), 8000, "window released local completion");
    expect(readdirSync(state).length).toBeGreaterThan(0);
    const transient = lab.model.posts.filter(row => JSON.stringify(row.messages).includes("NO_PREDICTION"));
    expect(transient).toHaveLength(1);
    expect(lab.model.posts.indexOf(transient[0]!)).toBe(2);
    expect(suggestion.includes("REPLY_")).toBe(true);
    const raw = rawTurns(lab, id);
    expect(raw.map(m => m.content[0]?.text)).toEqual(prompts);
    expect(JSON.stringify(raw).includes("NO_PREDICTION")).toBe(false);
    count = lab.model.posts.length;
  }, lab => { lab.options.idleMs = 60000; });
  return count;
}
