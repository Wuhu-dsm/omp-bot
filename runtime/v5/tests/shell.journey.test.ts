import { photo } from "./photo.ts";
import { createHash } from "node:crypto";
import { history, readAll } from "./transcript.ts";
import { beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compileShell, windowCase } from "./shell.ts";
import { seed } from "./archive.ts";
import { alive, run, until } from "./fixture.ts";
import { attach, instance, start, withModel } from "./host.ts";

beforeAll(compileShell, 360000);

test("send through a window and reopen the selected conversation", () =>
  withModel(async (lab) => {
    try {
      const data = await windowCase<{
        partial: string[];
        code: string;
        answer: string;
        drafts: string[];
        ids: string[];
        a: string;
        b: string;
        again: string;
      }>("dialogue", lab.p.root);
      expect(data.partial).toEqual(["请开始生成 V5_HOLD16", "REPLY_V5_HOLD16"]);
      expect(data.code).toMatch(/^A[0-9]{6}$/);
      expect(data.answer).toEqual("上次的编号是 " + data.code + " FINISH_V5_RECALL");
      expect(data.drafts).toEqual(["窗口 A 的草稿", "窗口 B 的草稿"]);
      expect(new Set(data.ids).size).toBe(6);
      expect(data.a).not.toBe(data.b);
      expect(data.again).toBe(data.a);
      const sent = lab.model.posts.map(({ messages }) => {
        const last = messages.at(-1);
        expect(last?.role).toBe("user");
        return Array.isArray(last?.content) ? last.content.at(-1) : undefined;
      });
      expect(sent).toEqual([
        { type: "text", text: "请开始生成 V5_HOLD16" },
        { type: "text", text: "记住编号 " + data.code + " V5_MEM" },
        { type: "text", text: "上次告诉你的编号是什么？ V5_RECALL" },
        { type: "text", text: "新窗口 V5_BETA" },
      ]);
      const prompts = lab.model.posts.map((post) => JSON.stringify(post.messages));
      expect(prompts[2]).toContain(data.code);
      expect(prompts[3]).not.toContain(data.code);
      expect(prompts.join("")).not.toContain("的草稿");
      expect(lab.sql("SELECT conversation, state FROM runs ORDER BY seq")).toEqual([
        { conversation: data.a, state: "cancelled" },
        { conversation: data.a, state: "completed" },
        { conversation: data.a, state: "completed" },
        { conversation: data.b, state: "completed" },
      ]);
    } finally {
      lab.model.release("V5_HOLD16");
    }
  }, (lab) => {
    // The first SwiftUI window can outlive the accelerated idle timer before hello.
    // Use the desktop idle interval. Requests and shutdown still have their own deadlines.
    lab.options.idleMs = 60_000;
  }));

test("respect a stop from another desktop process until manual reconnect", () =>
  withModel(async (lab) => {
    const legacy = await attach(lab.options);
    try {
      const server = instance(lab.options).pid;
      const [drain] = await Promise.all([
        windowCase("drain", lab.p.root),
        (async () => {
          await legacy.event("message.delta");
          expect(await windowCase("request-stop", lab.p.root)).toEqual({ active: 1 });
          expect(await legacy.rpc("service.info")).toMatchObject({ active: 1, stopping: true });
          expect(legacy.frames.some((f) => f.method === "service.stopping")).toBe(false);
          lab.model.release("V5_HOLD17");
          await until(() => !alive(server), 10000, "explicit stop");
          const launch = join(lab.p.root, "manual-launch");
          await until(() => existsSync(launch), 10000, "window requested manual restart");
          expect(existsSync(lab.p.api)).toBe(false);
          await start(lab.options, true);
          unlinkSync(launch);
        })(),
      ]);
      expect(drain).toEqual({ restored: ["V5_HOLD17", "REPLY_V5_HOLD17 FINISH_V5_HOLD17"] });
      expect(lab.model.posts).toHaveLength(1);
    } finally {
      legacy.close();
      lab.model.release("V5_HOLD17");
    }
  }));

test("read a cold tail and preserve the earlier reading position through a new turn", () =>
  run(async (lab) => {
    await seed(lab, "window");
    lab.options.idleMs = 1200;
    await lab.start();
    const peer = await lab.connect();
    const before = await peer.status();
    expect(before.runnerPid).toBeNull();
    expect(await windowCase("archive", lab.p.root)).toEqual({
      summary: "可见摘要",
      count: 50,
      order: Array.from({ length: 100 }, (_, i) => "line-100-" + i),
    });
    expect(await peer.status()).toMatchObject({ changes: before.changes, runnerPid: null });
    expect(lab.model.posts).toHaveLength(0);
    expect(await windowCase("archive-append", lab.p.root)).toEqual([
      "继续 V5_ANCHOR",
      "REPLY_V5_ANCHOR FINISH_V5_ANCHOR",
    ]);
    expect(lab.model.posts).toHaveLength(1);
    expect(JSON.stringify(lab.model.posts[0]!.messages.at(-1))).toContain("V5_ANCHOR");
    expect((await peer.status()).runnerPid).toBeNull();
  }));

test("expand pasted and selected text exactly once through the real runner", () =>
  withModel(async (lab) => {
    const dir = join(lab.p.root, "private selection");
    mkdirSync(dir);
    writeFileSync(join(dir, "private note.txt"), "V5_NOTE\n乙\n");
    const [id] = await windowCase<[string]>("text-files", lab.p.root);
    const prompt = "前" + "甲\n".repeat(100) + "V5_NOTE\n乙\n后";
    expect(lab.model.posts).toHaveLength(1);
    const user = lab.model.posts[0]?.messages.filter(message => message.role === "user");
    expect(user).toHaveLength(1);
    const parts = user?.[0]?.content;
    expect(Array.isArray(parts) && parts.at(-1)).toEqual({ type: "text", text: prompt });
    const wire = JSON.stringify(parts);
    expect(wire.split("V5_NOTE")).toHaveLength(2);
    for (const word of [dir, "private note.txt", "local://", "〔粘贴", "〔文档"]) expect(wire.includes(word)).toBe(false);
    const rows = await history(await lab.connect(), id);
    expect(rows.filter(r => r.role === "user").map(r => r.text)).toEqual([prompt]);
  }));

test("send selected media once and recover bytes from cold SDK history", () =>
  run(async (lab) => {
    const raw = photo();
    expect(raw.length).toBeGreaterThan(512 * 1024);
    const chosen = join(lab.p.root, "private selection");
    mkdirSync(chosen);
    const file = join(chosen, "private sample.png");
    writeFileSync(file, raw);
    await lab.start();
    const [conversation, text] = await windowCase<[string, string]>("photo", lab.p.root);
    expect(text).toBe("V5_IMAGE @s:sample");
    expect(lab.model.posts).toHaveLength(1);
    const wire = JSON.stringify(lab.model.posts[0]?.messages.at(-1));
    expect(wire.includes("V5_IMAGE @s:sample")).toBe(true);
    expect(wire.includes("sk-syntheticPrivateValue0123456789")).toBe(false);
    expect(wire.includes(raw.toString("base64"))).toBe(true);
    // The tool-enabled loopback injects its own workspace reminder. No selected name or directory is sent.
    for (const word of [chosen, "private selection", "private sample.png"]) expect(wire.includes(word)).toBe(false);
    const first = await lab.connect(), pid = await lab.runnerPid(first);
    await first.rpc("runner.release");
    await until(() => !alive(pid));
    await lab.stopServer();
    unlinkSync(file);
    await lab.start();
    const cold = await lab.connect();
    const user = (await history(cold, conversation)).find(item => item.role === "user")!;
    expect(user.text).toBe("V5_IMAGE @s:sample");
    const sessions = readdirSync(lab.p.sessions).filter(name => name.endsWith(".jsonl"));
    expect(sessions.length).toBeGreaterThan(0);
    for (const path of [...sessions.map(name => join(lab.p.sessions, name)), join(lab.p.bot, "runner.log")]) {
      expect(readFileSync(path, "utf8").includes("sk-syntheticPrivateValue0123456789")).toBe(false);
    }
    expect(user.parts?.filter(p => p.type === "attachment")).toHaveLength(1);
    const image = await readAll(cold, user, 0);
    expect(image.sha256).toBe(createHash("sha256").update(raw).digest("hex"));
    expect(image.parts).toBeGreaterThan(1);
    expect((await cold.status()).runnerPid).toBeNull();
    expect(lab.sql("SELECT input,state FROM runs")).toEqual([{input:null,state:"completed"}]);
    expect(lab.model.posts).toHaveLength(1);
  }), 40000);

test("edit one same-title queued message through the window and dispatch its image once", () =>
  withModel(async lab => {
    const raw = photo(80), prior = photo(610);
    writeFileSync(join(lab.p.root, "prior.png"), prior);
    writeFileSync(join(lab.p.root, "append.png"), raw);
    const observer = await attach(lab.options);
    try {
      const [result] = await Promise.all([
        windowCase<string[]>("queue-window", lab.p.root),
        (async () => {
          await observer.event("message.delta", f => f.params?.text === "REPLY_V5_HOLD67");
          lab.model.release("V5_HOLD67");
          await until(() => existsSync(join(lab.p.root, "queued")), 22000, "queue ready");
          await observer.event("run.changed", f => f.params?.reason === "steer_queued");
          expect(lab.model.posts).toHaveLength(2);
          lab.model.release("V5_HOLD67");
          await until(() => existsSync(join(lab.p.root, "changed")), 12000, "steer read");
          lab.model.release("V5_HOLDSTEER67");
          await until(() => existsSync(join(lab.p.root, "following")), 12000, "follow-up active");
          lab.model.release("V5_HOLDFOLLOW67");
        })(),
      ]);
      expect(result).toEqual(["主草稿", "REPLY_V5_HOLDFOLLOW67 FINISH_V5_HOLDFOLLOW67"]);
      expect(lab.model.posts).toHaveLength(4);
      expect(JSON.stringify(lab.model.posts[0]?.messages.at(-1))).toContain(prior.toString("base64"));
      expect(JSON.stringify(lab.model.posts[2]?.messages.at(-1))).toContain("V5_HOLDSTEER67");
      const wire = JSON.stringify(lab.model.posts[3]?.messages.at(-1));
      expect(wire).toContain("V5_HOLDFOLLOW67");
      expect(wire).toContain(raw.toString("base64"));
      expect(wire).not.toContain("撤回文字");
      expect(wire).not.toContain("主草稿");
      await observer.rpc("service.stop");
    } finally {
      observer.close();
      lab.model.release("V5_HOLD67");
      lab.model.release("V5_HOLDSTEER67");
      lab.model.release("V5_HOLDFOLLOW67");
    }
    await until(() => !existsSync(lab.p.api), 12000, "restart after queue delivery");
    await start(lab.options, true);
    const records = readdirSync(lab.p.sessions).filter(name => name.endsWith(".jsonl"));
    expect(records).toHaveLength(1);
    const file = join(lab.p.sessions, records[0]!);
    let data = readFileSync(file);
    const resumed = await attach(lab.options);
    try {
      const [banner] = await Promise.all([
        windowCase<string[]>("queue-reopen", lab.p.root),
        (async () => {
          await resumed.event("run.changed", f => f.params?.reason === "steer_queued");
          writeFileSync(join(lab.p.root, "joined"), "");
          await until(() => existsSync(join(lab.p.root, "restored")), 12000, "cold image");
          data = readFileSync(file);
          writeFileSync(file, data.subarray(0, -1));
          writeFileSync(join(lab.p.root, "damaged"), "");
        })(),
      ]);
      expect(banner).toEqual(["记录不可用或已变化，请重新打开会话。"]);
      expect(lab.model.posts).toHaveLength(5);
      expect(JSON.stringify(lab.model.posts.at(-1)?.messages)).not.toContain("V5_PENDING67");
    } finally {
      resumed.close();
      lab.model.release("V5_HOLDSTOP67");
      writeFileSync(file, data);
    }
  }, lab => { lab.options.idleMs = 60000; }), 40000);

test("run side question alongside the main reply and transfer once", () =>
  withModel(async (lab) => {
    try {
      const result = await windowCase<{ main: string; side: string; reply: string }>("aside-live", lab.p.root);
      expect(result.side).not.toBe(result.main);
      expect(lab.sql("SELECT conversation,state FROM runs ORDER BY seq")).toEqual([
        { conversation: result.main, state: "cancelled" },
        { conversation: result.side, state: "cancelled" },
        { conversation: result.side, state: "completed" },
        { conversation: result.main, state: "completed" },
      ]);
      const sent = lab.model.posts.map((post) => JSON.stringify(post.messages));
      expect(sent).toHaveLength(4);
      expect(sent[1]).not.toContain("主输入独有");
      expect(sent[2]).toContain("仅在旁支");
      expect(sent[3]).not.toContain("仅在旁支");
      expect(sent[3]).toContain(result.reply);
    } finally {
      lab.model.release("V5_HOLD681");
      lab.model.release("V5_HOLD682");
    }
  }, (lab) => {
    lab.options.idleMs = 60_000;
    writeFileSync(join(lab.p.agent, "config.yml"), "steeringTarget: aside\n", { mode: 0o600 });
  }));

test("restore side question notes without disclosing them to the model", () =>
  withModel(async (lab) => {
    const result = await windowCase<{ main: string; side: string }>("aside-note", lab.p.root);
    const peer = await attach(lab.options);
    try {
      await expect(peer.rpc("asides.save", {
        conversation: result.main, id: result.side, title: "", note: "覆盖", branch: true,
      })).rejects.toThrow("read_only");
      await peer.rpc("service.stop");
    } finally { peer.close(); }
    await until(() => !existsSync(lab.p.api), 12000, "restart to restore notes");
    await start(lab.options, true);
    expect(await windowCase("aside-branch", lab.p.root)).toEqual(result);
    expect(lab.model.posts).toHaveLength(3);
    expect(JSON.stringify(lab.model.posts)).not.toContain("便笺绝密");
    const sent = lab.model.posts.map(post => JSON.stringify(post.messages.filter(m => m.role === "user")));
    expect(sent[1]).toContain("第一问 V5_ASIDE");
    for (const value of ["/btw", "/stop", "临时想法"]) expect(sent.join("")).not.toContain(value);
    expect(lab.sql("SELECT conversation FROM runs ORDER BY seq")).toEqual([
      { conversation: result.main }, { conversation: result.side }, { conversation: result.side },
    ]);
  }, (lab) => { lab.options.idleMs = 60_000; }));
