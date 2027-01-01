import { hash, rawTurns, richTurn } from "./rich-input.ts";
import { photo } from "./photo.ts";
import { createHash } from "node:crypto";
import { history, readAll } from "./transcript.ts";
import { beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compileShell, windowCase } from "./shell.ts";
import { seed } from "./archive.ts";
import { alive, linkedRepository, run, until } from "./fixture.ts";
import { attach, errorReply, instance, launch, redirectSdk, start, stopPrivateService, streamReply, withModel, withPrivateProfile } from "./host.ts";

beforeAll(compileShell, 360000);

test("M5.2 select a private session effort from the native catalog without submitting a display name", () =>
  withPrivateProfile(async opts => {
    const answer = crypto.randomUUID(), posts: object[] = [];
    const local = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
      posts.push(await req.json() as object);
      return streamReply(answer);
    } });
    try {
      const sdkRoot = redirectSdk(opts, local.url, false);
      writeFileSync(join(opts.p.root, "kimi.key"), crypto.randomUUID(), { mode: 0o600 });
      async function open() {
        const child = launch({ ...opts, port: 0, sdkRoot }, ["--personal", "kimi-code/k3.1-pro"]);
        expect(await child.exited, await new Response(child.stderr).text()).toBe(0);
      }
      await open();
      const peer = await attach(opts, undefined, ["desktop", "models"]);
      let selection: string[];
      try {
        const status = await peer.rpc("service.info");
        expect(status).toMatchObject({ model: "Kimi K3.1 Pro", project: true });
        selection = await windowCase<string[]>("private-picker", opts.p.root);
        expect(selection).toEqual([expect.any(String), "k3.1-pro", "low"]);
        expect(posts).toHaveLength(1);
        expect(posts[0]).toMatchObject({ model: "k3.1-pro", output_config: { effort: "low" } });
        expect((await peer.page()).items.at(-1)?.text).toBe(answer);
        const saved = await peer.rpc("models.list", { conversation: "a" });
        expect(saved).toMatchObject({ model: "k3.1-pro", effort: "low", source: "session" });
      } finally { peer.close(); }
      await stopPrivateService(opts);
      await open();
      expect(await windowCase<string[]>("private-picker-reopen", opts.p.root)).toEqual(selection);
      expect(posts).toHaveLength(1);
    } finally { local.stop(true); }
  }), 30000);

test("complete a local word and suggest once in the Kimi desktop editor", () =>
  run(async lab => {
    const key = crypto.randomUUID();
    const requests: { source: string | null; auth: string | null; body: string }[] = [];
    const local = Bun.serve({
      hostname: "127.0.0.1", port: 0,
      async fetch(request) {
        const body = await request.text();
        requests.push({ source: request.headers.get("source"), auth: request.headers.get("auth"), body });
        if (body.includes("正常主线") && body.includes("NO_PREDICTION")) return streamReply("NO_PREDICTION");
        if (body.includes("模拟过载") && body.includes("NO_PREDICTION")) return errorReply("overloaded_error", key, 529);
        return streamReply(body.includes("NO_PREDICTION") ? "继续查看细节" : "已完成");
      },
    });
    const sdkRoot = redirectSdk(lab.options, local.url, false);
    writeFileSync(join(lab.p.root, "kimi.key"), key, { mode: 0o600 });
    try {
      const child = launch({ ...lab.options, port: 0, sdkRoot }, ["--personal"]);
      expect(await child.exited, await new Response(child.stderr).text()).toBe(0);
      const [id, draft] = await windowCase<[string, string]>("prediction", lab.p.root);
      expect(draft).toBe("继续查看细节");
      expect(requests).toHaveLength(2);
      const users = rawTurns(lab, id);
      const expected = "^kimi-code/k3.2-flash 桌面建议测试";
      expect(users.map(m => m.content[0]?.text)).toEqual([expected]);
      expect(users[0]!.richText?.filter(p => typeof p !== "string")).toMatchObject([
        { type: "model", selector: "kimi-code/k3.2-flash" },
      ]);
      expect(JSON.stringify(JSON.parse(requests[0]!.body).messages.at(-1))).toContain(expected);
      const peer = await attach(lab.options, id);
      try {
        const suggest = (turn: string) => peer.rpc("editor.sentence", { conversation: id, turn, allowCharge: true });
        expect(await suggest(lab.sql<{id:string}>("SELECT id FROM runs")[0]!.id)).toEqual({});
        expect(requests).toHaveLength(2);
        const second = await peer.submit("模拟过载", id);
        await peer.wait(second.id);
        expect(await suggest(second.id)).toEqual({});
        expect(requests).toHaveLength(4);
        expect(requests[3]?.body).toContain("NO_PREDICTION");
        const third = await peer.submit("正常主线", id);
        await peer.wait(third.id);
        expect(requests).toHaveLength(5);
        expect(requests[4]?.body).not.toContain("NO_PREDICTION");
        const before = await peer.page(id);
        const skipped = await suggest(third.id);
        expect(skipped).toMatchObject({ usage: { input: 8, output: 10, total: 18 } });
        expect(Object.keys(skipped as object)).toEqual(["usage"]);
        expect(await peer.page(id)).toEqual(before);
        expect(requests).toHaveLength(6);
      } finally { peer.close(); }
      for (const {source, auth, body} of requests) {
        expect(source).toBe("https://api.kimi.com/coding/v1/messages");
        expect(auth === Bun.hash("Bearer " + key).toString()).toBe(true);
        expect(JSON.parse(body).model).toBe("k3.2-flash");
        const tools = JSON.parse(body).tools ?? [];
        if (tools.length) expect(tools.map((tool: { name: string }) => tool.name)).toEqual(expect.arrayContaining(["read", "bash", "edit", "write"]));
        expect(body).toContain("桌面建议测试");
        for (const privateText of [key, "Thank y", "你好世界", draft]) expect(body.includes(privateText)).toBe(false);
      }
      expect(requests[0]?.body).not.toContain("NO_PREDICTION");
      expect(requests[1]?.body).toContain("NO_PREDICTION");
      expect(requests[1]?.body).toContain("已完成");
    } finally {
      local.stop(true);
      if (existsSync(lab.p.api)) {
        const peer = await attach(lab.options);
        await peer.rpc("service.stop");
        peer.close();
        await until(() => !existsSync(lab.p.api), 12000, "orderly test shutdown");
      }
    }
  }), 40000);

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
    // Connect the history reader before AppKit starts so the idle host stays available.
    const reader = await lab.connect();
    const dir = join(lab.p.root, "private selection");
    mkdirSync(dir);
    writeFileSync(join(dir, "private note.txt"), "V5_NOTE\n乙\n");
    const [id] = await windowCase<[string]>("text-files", lab.p.root);
    const prompt = "前" + "甲\n".repeat(100) + "V5_NOTE\n乙\n后";
    expect(lab.model.posts).toHaveLength(1);
    const user = lab.model.posts[0]?.messages.filter(message => message.role === "user");
    expect(user).toHaveLength(1);
    const parts = user?.[0]?.content;
    const pasted = "甲\n".repeat(100);
    richTurn(rawTurns(lab, id!)[0]!, lab.model.posts[0]!, "前" + pasted + " V5_NOTE\n乙\n后",
      ["前", { type: "paste", n: 1, ref: 1, content: [pasted], wrapped: true }, " V5_NOTE\n乙\n后"],
      '前<ATT id="1">\n' + pasted + '\n</ATT> V5_NOTE\n乙\n后', []);
    const wire = JSON.stringify(parts);
    expect(wire.split("V5_NOTE")).toHaveLength(2);
    for (const word of [dir, "private note.txt", "local://", "〔粘贴", "〔文档"]) expect(wire.includes(word)).toBe(false);
    const rows = await history(reader, id);
    const saved = rows.filter(r => r.role === "user");
    expect(saved.map(r => r.text)).toEqual([prompt]);
    expect(saved[0]?.chips).toEqual([
      { offset: 1, length: 200, label: "〔粘贴 #1〕" },
      { offset: 201, length: "V5_NOTE\n乙\n".length, label: "〔文档 #2〕" },
    ]);
  }));

function mixedExample(root: string) {
  const a = photo(32), b = photo(40);
  writeFileSync(join(root, "sample.png"), a);
  writeFileSync(join(root, "other.png"), b);
  return {
    images: [a, b],
    rich: ["前", { type: "image", n: 1, ref: 1, dims: { w: 32, h: 32 } }, " 中",
      { type: "image", n: 2, ref: 2, dims: { w: 40, h: 40 } }, " 后"],
    prompt: '前<IMG id="1" size="32x32"/> 中<IMG id="2" size="40x40"/> 后',
  };
}

test("inspect raw agent messages for inline pictures and pasted content", () =>
  withModel(async lab => {
    const { images, rich, prompt } = mixedExample(lab.p.root);
    const lines = Array.from({ length: 100 }, (_, i) => "片段-" + i).join("\n");
    const doc = "仅作校对的文档。";
    writeFileSync(join(lab.p.root, "lines.txt"), lines);
    writeFileSync(join(lab.p.root, "doc.txt"), doc);
    const [id] = await windowCase<[string]>("raw-chips", lab.p.root);
    const users = rawTurns(lab, id);
    expect(users).toHaveLength(4);
    const posts = lab.model.posts;
    expect(posts).toHaveLength(4);
    richTurn(users[0]!, posts[0]!, "前 中 后", rich, prompt, images);
    richTurn(users[1]!, posts[1]!, " ", [{ type: "image", n: 1, ref: 3, dims: { w: 32, h: 32 } }, " "],
      '<IMG id="3" size="32x32"/> ', [images[0]!]);
    richTurn(users[2]!, posts[2]!, "前" + lines + " 后",
      ["前", { type: "paste", n: 1, content: [lines], wrapped: true, ref: 1 }, " 后"],
      '前<ATT id="1">\n' + lines + '\n</ATT> 后', []);
    expect(users[3]!.content).toEqual([{ type: "text", text: "前" + doc + "后" }]);
    const final = posts[3]!.messages;
    expect(JSON.stringify(final.at(-1))).toContain("前" + doc + "后");
    expect(JSON.stringify(final)).not.toContain("doc.txt");
    expect(JSON.stringify(final).split(JSON.stringify(prompt).slice(1, -1))).toHaveLength(2);
    const reader = await lab.connect();
    const rows = (await history(reader, id)).filter(m => m.role === "user");
    expect(rows.map(m => m.text)).toEqual(["前中后", "", "前" + lines + "后", "前" + doc + "后"]);
    expect(rows[0]?.chips?.map(p => [p.offset, p.length, p.imageIndex])).toEqual([[1, 0, 0], [2, 0, 1]]);
    expect(rows[2]?.chips?.map(p => [p.offset, p.length])).toEqual([[1, lines.length]]);
    for (const [index, bytes] of images.entries()) expect((await readAll(reader, rows[0]!, index)).sha256).toBe(hash(bytes));
    expect((await readAll(reader, rows[1]!, 0)).sha256).toBe(hash(images[0]!));
  }), 30000);

test("project side question media without leaking into main history", () =>
  withModel(async lab => {
    const { images, rich, prompt } = mixedExample(lab.p.root);
    const [main, side] = await windowCase<[string, string]>("side-chips", lab.p.root);
    const users = rawTurns(lab, side);
    expect(users).toHaveLength(1);
    expect(rawTurns(lab, main).map(m => m.content[0]?.text)).toEqual(["我是左凌 V5_MAIN", "只问主线 V5_FOLLOW"]);
    expect(lab.model.posts).toHaveLength(3);
    const context = JSON.stringify(lab.model.posts[1]?.messages);
    expect(context).toContain("我是左凌");
    expect(context).toContain("REPLY_V5_MAIN");
    expect(JSON.stringify(users)).not.toContain("我是左凌");
    richTurn(users[0]!, lab.model.posts[1]!, "前 中 后", rich, prompt, images, true);
    // The SDK system manual mentions IMG syntax even in a text-only chat.
    const parent = lab.model.posts[2]!;
    const mainRequest = JSON.stringify(parent.messages.filter(m => m.role === "user"));
    for (const secret of ["<IMG", "<btw>", "仅本地便笺", "image_url"]) expect(mainRequest).not.toContain(secret);
    for (const img of images) expect(JSON.stringify(parent).includes(img.toString("base64"))).toBe(false);
    expect(JSON.stringify(lab.model.posts)).not.toContain("仅本地便笺");
  }, lab => { lab.options.idleMs = 60_000; }), 30000);

test("send selected media once and recover bytes from cold SDK history", () =>
  run(async (lab) => {
    const raw = photo();
    expect(raw.length).toBeGreaterThan(512 * 1024);
    const chosen = join(lab.p.root, "private selection");
    mkdirSync(chosen);
    const file = join(chosen, "private sample.png");
    writeFileSync(file, raw);
    await lab.start();
    const [conversation, text, source] = await windowCase<[string, string, string]>("photo", lab.p.root);
    const binding = lab.sql<{ id: string; sdk: string; file: string }>("SELECT id,sdk,file FROM conversations")
      .find(row => row.id === source)!;
    const uri = "session://" + binding.sdk;
    const expected = "V5_IMAGE @s:sample @s:db " + uri + " ";
    expect(text).toBe(expected);
    const turn = rawTurns(lab, conversation)[0]!;
    expect(turn.content[0]?.text).toBe(" " + expected);
    expect(turn.richText?.[2]).toMatchObject({ type: "mention", category: "chat", url: uri });
    expect(lab.model.posts).toHaveLength(2);
    const wire = JSON.stringify(lab.model.posts[1]?.messages.at(-1));
    expect(wire).toContain(expected);
    for (const value of [source, binding.file, "合成标题", "V5_SOURCE", "@chat:", "〔引用"]) expect(wire).not.toContain(value);
    const forbidden = ["sk-syntheticPrivateValue0123456789", "synthetic_private_value", "DummyExample123", "postgres://demo:"];
    for (const value of forbidden) expect(wire.includes(value)).toBe(false);
    expect(wire.includes(raw.toString("base64"))).toBe(true);
    // Check both SDK workspace metadata and selected file identity.
    for (const word of [chosen, "private selection", "private sample.png", "〔图片", "ompBotPromptChips"]) {
      expect(wire.includes(word)).toBe(false);
    }
    const first = await lab.connect(), pid = await lab.runnerPid(first);
    await first.rpc("runner.release");
    await until(() => !alive(pid));
    await lab.stopServer();
    unlinkSync(file);
    await lab.start();
    const cold = await lab.connect();
    const user = (await history(cold, conversation)).find(item => item.role === "user")!;
    expect(user.text).toBe(expected);
    const imageKey = rawTurns(lab, conversation)[0]?.ompBotPromptChips?.[0]?.imageKey;
    expect(imageKey).toMatch(/^[0-9a-f-]{36}$/i);
    expect(JSON.stringify(lab.model.posts).includes(imageKey!)).toBe(false);
    expect(user.chips).toEqual([
      { offset: 0, length: 0, label: "〔图片 #1〕", imageIndex: 0, imageKey },
      { offset: 9, length: 9, label: "〔引用 #2〕", reference: { kind: "s", title: "sample" } },
      { offset: 19, length: 5, label: "〔引用 #3〕", reference: { kind: "s", title: "db" } },
      { offset: 25, length: uri.length + 1, label: "〔引用 #4〕", reference: { kind: "chat", title: "合成标题 V5_SOURCE" } },
    ]);
    const sessions = readdirSync(lab.p.sessions).filter(name => name.endsWith(".jsonl"));
    expect(sessions.length).toBeGreaterThan(0);
    for (const path of [...sessions.map(name => join(lab.p.sessions, name)), join(lab.p.bot, "runner.log")]) {
      const stored = readFileSync(path, "utf8");
      for (const value of forbidden) expect(stored.includes(value)).toBe(false);
    }
    expect(user.parts?.filter(p => p.type === "attachment")).toHaveLength(1);
    const image = await readAll(cold, user, 0);
    expect(image.sha256).toBe(createHash("sha256").update(raw).digest("hex"));
    expect(image.parts).toBeGreaterThan(1);
    expect((await cold.status()).runnerPid).toBeNull();
    expect(lab.sql("SELECT input,state FROM runs")).toEqual(Array(2).fill({input:null,state:"completed"}));
    unlinkSync(join(lab.p.sessions, binding.file));
    const desktop = await attach(lab.options);
    expect(await desktop.rpc("editor.complete", { scope: "chat", query: source })).toEqual({ items: [] });
    expect((await cold.status()).runnerPid).toBeNull();
    desktop.close();
    expect(lab.model.posts).toHaveLength(2);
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
      expect(wire).not.toContain(prior.toString("base64"));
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
      const index = await resumed.rpc<{ items: { conversation: string }[] }>("sessions.page");
      const conversation = index.items[0]!.conversation;
      const writer = await attach(lab.options, conversation, ["desktop", "queue"]);
      try {
        const interrupted = await writer.submit("V5_HOLDLOST67", conversation);
        await writer.event("message.delta", f => f.params?.id === interrupted.id);
        // Exactly one full page of terminal runs is newer than the unresolved owner.
        for (let i = 0; i < 100; ++i) {
          const page = await writer.rpc<{ items: { id: string }[] }>("queue.add", { conversation,
            request: crypto.randomUUID(), text: "V5_RETRACTED67", mode: "followUp" });
          expect(page.items).toHaveLength(1);
          await writer.rpc("queue.remove", { conversation, id: page.items[0]!.id });
        }
        await lab.stopRunner(instance(lab.options, "runner").pid);
        await writer.wait(interrupted.id, "uncertain");
        expect(lab.model.posts).toHaveLength(5);
      } finally {
        lab.model.release("V5_HOLDLOST67");
        writer.close();
      }
      const [banner] = await Promise.all([
        windowCase<string[]>("queue-reopen", lab.p.root),
        (async () => {
          const first = await resumed.event("run.changed", f => f.params?.reason === "steer_queued");
          await resumed.event("run.changed", f => f.params?.reason === "steer_queued" && f.params?.id !== first.params?.id);
          writeFileSync(join(lab.p.root, "joined"), "");
          await until(() => existsSync(join(lab.p.root, "restored")), 12000, "cold image");
          data = readFileSync(file);
          writeFileSync(file, data.subarray(0, -1));
          writeFileSync(join(lab.p.root, "damaged"), "");
        })(),
      ]);
      expect(banner).toEqual(["记录不可用或已变化，请重新打开会话。"]);
      expect(lab.model.posts).toHaveLength(6);
      expect(JSON.stringify(lab.model.posts.at(-1)?.messages)).not.toContain("V5_PENDING67");
      expect(JSON.stringify(lab.model.posts)).not.toContain("V5_RETRACTED67");
      expect(JSON.stringify(lab.model.posts)).not.toContain("V5_SECOND67");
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
      expect(sent[1]).toContain("主输入独有");
      expect(JSON.stringify(rawTurns(lab, result.side))).not.toContain("主输入独有");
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
    expect(sent[1]).toContain("Question:\\n第一问 V5_ASIDE");
    for (const value of ["/btw 第一问", "/stop", "临时想法"]) expect(sent.join("")).not.toContain(value);
    expect(lab.sql("SELECT conversation FROM runs ORDER BY seq")).toEqual([
      { conversation: result.main }, { conversation: result.side }, { conversation: result.side },
    ]);
  }, (lab) => { lab.options.idleMs = 60_000; }));

test("deliver selected mentions as SDK references and reopen their inline labels", () =>
  run(async lab => {
    const root = lab.p.workspace;
    writeFileSync(join(root, "中文 样例.md"), "SYNTHETIC_CONTENT_429B");
    linkedRepository(lab.options);
    writeFileSync(join(root, "ssh.json"), JSON.stringify({
      hosts: { "demo-local": { host: "hidden.invalid", username: "not-sent" } },
    }));
    await lab.start();
    const [id, draft, source] = await windowCase<[string, string, string]>("mentions", lab.p.root);
    const uri = "session://" + lab.sql<{ id: string; sdk: string }>("SELECT id,sdk FROM conversations")
      .find(row => row.id === source)!.sdk;
    const expected = '📎 Check @"中文 样例.md" ^validation/loopback ' + uri + ' git://branch/topic/new git://tag/topic/new ' +
      'help://eval/browser ssh://demo-local/ @s:demo-key done git://branch/topic/new';
    expect(draft).toBe(expected);
    const users = rawTurns(lab, id);
    expect(users).toHaveLength(1);
    expect(users[0]!.content).toEqual([{ type: "text", text: expected }]);
    const atoms = users[0]!.richText!.filter(p => typeof p !== "string");
    expect(atoms).toMatchObject([
      { type: "model", selector: "validation/loopback" },
      { type: "mention", category: "chat", url: uri },
      { type: "mention", category: "vcs", url: "git://branch/topic/new" },
      { type: "mention", category: "vcs", url: "git://tag/topic/new" },
      { type: "mention", category: "integrations", url: "help://eval/browser" },
      { type: "mention", category: "ssh", url: "ssh://demo-local/" },
    ]);
    expect(lab.model.posts).toHaveLength(2);
    const wire = lab.model.posts[1]!;
    expect(wire.model).toBe("loopback");
    const last = wire.messages.findLast(m => m.role === "user")?.content;
    expect(Array.isArray(last) ? last.filter(b => b.type === "text").map(b => b.text).join("") : last).toBe(expected);
    for (const value of [source, "合成标题", "V5_SOURCE", "SYNTHETIC_CONTENT_429B", "hidden.invalid", "not-sent", "sk-synthetic", "〔引用", root])
      expect(JSON.stringify(wire)).not.toContain(value);
    const peer = await lab.connect();
    await peer.rpc("runner.release");
    await until(async () => !(await peer.status()).runnerPid);
    await lab.stopServer();
    await lab.start();
    const cold = await lab.connect();
    const user = (await history(cold, id)).find(item => item.role === "user")!;
    expect(user.text).toBe(draft);
    expect(user.chips?.map(c => user.text.slice(c.offset, c.offset + c.length))).toEqual([
      '@"中文 样例.md"', "^validation/loopback", uri, "git://branch/topic/new", "git://tag/topic/new",
      "help://eval/browser", "ssh://demo-local/", "@s:demo-key",
    ].map(value => value + " "));
    expect((await cold.status()).runnerPid).toBeNull();
  }), 45000);
