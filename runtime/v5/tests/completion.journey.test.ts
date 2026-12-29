import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alive, run, until } from "./fixture.ts";
import { attach, start, withModel } from "./host.ts";

test("list only safe workspace references without opening sessions", () =>
  run(async (lab) => {
    const root = lab.p.workspace;
    mkdirSync(join(root, "子目录"));
    writeFileSync(join(root, "子目录/笔记 甲.md"), "案例");
    writeFileSync(join(root, ".env.local"), "synthetic");
    symlinkSync(lab.p.agent, join(root, "逃逸"));
    await start(lab.options);
    const peer = await attach(lab.options);
    try {
      const list = (query: string) => peer.rpc<{ items: string[] }>("editor.complete", { scope: "file", query });
      expect((await list("笔记")).items).toEqual(["子目录/笔记 甲.md"]);
      expect((await list("env")).items).toEqual([]);
      expect((await list("逃逸")).items).toEqual([]);
      expect((await list("../")).items).toEqual([]);
      await expect(peer.rpc("editor.predict", { before: "Thank ", prefix: "yo" })).rejects.toThrow("not_configured");
      expect(await peer.rpc("sessions.list")).toEqual([]);
      expect(await peer.rpc("service.info")).toMatchObject({ running: false });
    } finally {
      await peer.rpc("service.stop");
      peer.close();
      await until(() => !existsSync(lab.p.api), 5000, "stop unconfigured server");
    }
  }), 15000);

test("persist native prediction feedback and release the local worker on disconnect", () =>
  withModel(async (lab) => {
    const peer = await attach(lab.options);
    const query = { before: "Thank ", prefix: "yo" };
    expect(await peer.rpc("editor.predict", { ...query, before: "```md\nThank " })).toEqual({});
    for (const accepted of [true, false]) {
      const result = await peer.rpc<{ suffix: string; ticket: string }>("editor.predict", query);
      expect(result.suffix).toBe("u");
      const feedback = { ticket: result.ticket, accepted };
      expect(await peer.rpc("editor.feedback", feedback)).toEqual({ saved: true });
      expect(await peer.rpc("editor.feedback", feedback)).toEqual({ saved: false });
    }
    expect(await peer.rpc("sessions.list")).toEqual([]);
    expect(lab.model.posts).toHaveLength(0);
    const state = join(lab.p.agent, "prediction");
    expect(readdirSync(state).length).toBeGreaterThan(0);
    const pid = Number(await Bun.file(join(state, "worker.pid")).text());
    expect(pid > 1 && alive(pid)).toBe(true);
    await peer.rpc("editor.predict", query);
    peer.close();
    await until(() => !alive(pid) && !existsSync(join(state, "worker.pid")), 6000, "predictor cleanup");
  }), 20000);

test("request one ephemeral OMP prediction only for the selected completed turn", () =>
  withModel(async (lab) => {
    const peer = await attach(lab.options, "a");
    const query = { conversation: "a", request: "selected", text: "首问 V5_FIRST" };
    await expect(peer.rpc("runs.submit", { ...query, model: "missing" })).rejects.toThrow("not_configured");
    expect(lab.model.posts).toHaveLength(0);
    expect(await peer.rpc("sessions.list")).toEqual([]);
    const first = await peer.rpc<{ id: string }>("runs.submit", { ...query, model: "loopback" });
    await peer.wait(first.id);
    const before = await peer.page();
    expect(lab.model.posts).toHaveLength(1);
    const params = { conversation: "a", turn: first.id, allowCharge: true };
    const result = await peer.rpc<{ suffix: string; ticket: string }>("editor.sentence", params);
    expect(result.suffix).toContain("REPLY_");
    expect(result).toMatchObject({ usage: { input: 35, output: 10, cacheRead: 0, cacheWrite: 0, total: 45, cost: 0 } });
    expect(lab.model.posts).toHaveLength(2);
    expect(JSON.stringify(lab.model.posts[1]?.messages)).toContain("NO_PREDICTION");
    expect(await peer.rpc("editor.feedback", {ticket: result.ticket, accepted: true})).toEqual({ saved: true });
    expect(await peer.rpc("editor.sentence", params)).toEqual({});
    expect(await peer.page()).toEqual(before);
    const second = await peer.submit("后续 V5_SECOND");
    await peer.wait(second.id);
    expect(lab.model.posts).toHaveLength(3);
    expect(await peer.page()).toMatchObject({ usage: { input: 70, output: 20, total: 90 } });
    expect(JSON.stringify(lab.model.posts[2]?.messages)).not.toContain("NO_PREDICTION");
    peer.close();
  }), 40000);
