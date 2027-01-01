import { expect, test } from "bun:test";
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alive, linkedRepository, run, until, type Peer } from "./fixture.ts";
import { attach, launch, redirectSdk, seedCredentials, streamReply, start, withModel } from "./host.ts";

type MentionPage = {
  scope: string;
  typed?: string;
  items: { kind: string; value: string; replacement: string; title: string; detail: string; directory: boolean; facts?: { context: string; price: string } }[];
};

function mentions(peer: Peer, token: string, scope?: string) {
  return peer.rpc<MentionPage>("editor.mentions", { scope, token, sessions: [] });
}

function submitMention(peer: Peer, kind: string, text: string, title: string) {
  return peer.rpc<{ id: string }>("runs.submit", {
    request: crypto.randomUUID(), conversation: "a", text,
    chips: [{ offset: 0, length: text.length, label: "〔引用 #1〕", reference: { kind, title } }],
  });
}

test("list only safe workspace references without opening sessions", () =>
  run(async (lab) => {
    const root = lab.p.workspace;
    mkdirSync(join(root, "子目录"));
    mkdirSync(join(root, "图文 样例"));
    writeFileSync(join(root, "图文 样例/样例.md"), "本地正文");
    writeFileSync(join(lab.p.agent, "越界.md"), "不可见");
    writeFileSync(join(root, "子目录/笔记 甲.md"), "案例");
    writeFileSync(join(root, ".env.local"), "synthetic");
    symlinkSync(lab.p.agent, join(root, "逃逸"));
    linkSync(join(root, ".env.local"), join(root, "泄漏"));
    for (const file of ['无效"路径.md', "无效末尾空格 ", "s:无效别名", "无效@符号.md", "无效标点!", "note.txt!"])
      writeFileSync(join(root, file), "不入候选");
    const deep = "d/".repeat(66) + "深层.md";
    mkdirSync(join(root, "d/".repeat(66)), { recursive: true });
    writeFileSync(join(root, deep), "正文不返回");
    const repo = linkedRepository(lab.options);
    expect(existsSync(join(repo, "refs/heads/topic/new"))).toBe(false);
    writeFileSync(join(repo, "refs/heads/topic/locked.lock"), "hold");
    symlinkSync(lab.p.agent, join(repo, "refs/heads/topic/foreign"));
    await start(lab.options);
    const peer = await attach(lab.options);
    try {
      const list = (query: string) => peer.rpc<{ items: string[] }>("editor.complete", { scope: "file", query });
      expect((await list("笔记")).items).toEqual(["子目录/笔记 甲.md"]);
      expect((await list("env")).items).toEqual([]);
      expect((await list("逃逸")).items).toEqual([]);
      expect((await list("../")).items).toEqual([]);
      expect((await list("泄漏")).items).toEqual([]);
      const refs = async (query = "topic") => (await peer.rpc<{ items: string[] }>("editor.complete",
        { scope: "git", query })).items;
      expect((await list("深层")).items).toEqual([deep]);
      expect((await list("无效")).items).toEqual([]);
      // The SDK strips trailing punctuation from a bare token. A different
      // file with that shorter name must never validate the longer candidate.
      expect((await list("note.txt")).items).toEqual(["note.txt"]);
      const files = await mentions(peer, "@", "file");
      expect(files.scope).toBe("file");
      expect(files.items.find(item => item.title === "图文 样例/")).toMatchObject({
        kind: "file", directory: true, value: '@"图文 样例/', replacement: '@"图文 样例/',
      });
      expect((await mentions(peer, "@m:")).items).toEqual([]);
      expect((await mentions(peer, "@kimi")).items).toEqual([]);
      const quoted = await mentions(peer, '@"笔记 甲');
      expect(quoted).toEqual({ scope: "file", typed: '"笔记 甲', items: [{
        kind: "file", directory: false, title: "笔记 甲.md", detail: "子目录",
        value: '@"子目录/笔记 甲.md"', replacement: '@"子目录/笔记 甲.md" ',
      }] });
      expect((await mentions(peer, '@"图文 样例/')).items[0]?.value).toBe('@"图文 样例/样例.md"');
      for (const query of ["@../", "@~/", "@.source/", "@逃逸/", "@m:/etc/", "@ssh:逃逸/", "@m:../", "@泄漏", "@无效"])
        expect((await mentions(peer, query, "file")).items).toEqual([]);
      const branches = ["git://branch/topic/loose", "git://branch/topic/new"];
      const tags = ["git://tag/topic/new"];
      expect((await refs()).sort()).toEqual([...branches, ...tags]);
      expect((await refs("branch:topic")).sort()).toEqual(branches);
      expect(await refs("tag:topic")).toEqual(tags);
      const git = await mentions(peer, "@git:topic");
      expect(git.scope).toBe("git");
      expect(git.items.map(item => item.value).sort()).toEqual([...branches, ...tags]);
      expect((await mentions(peer, "@git:branch:topic")).items.map(item => item.value).sort()).toEqual(branches);
      expect((await mentions(peer, "@git:tag:topic")).items.map(item => item.value)).toEqual(tags);
      const tree = join(repo, "worktrees", readdirSync(join(repo, "worktrees"))[0]!);
      const pointer = join(tree, "gitdir"), previous = await Bun.file(pointer).text();
      writeFileSync(pointer, lab.p.agent);
      expect((await mentions(peer, "@git:topic")).items).toEqual([]);
      writeFileSync(pointer, previous);
      writeFileSync(join(tree, "commondir"), lab.p.agent);
      expect(await refs()).toEqual([]);
      expect(lab.model.posts).toHaveLength(0);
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

test("scope SSH aliases and reject mismatched mention targets before admission", () =>
  withModel(async lab => {
    const peer = await attach(lab.options, "a");
    try {
      const path = join(lab.p.workspace, "ssh.json"), outside = join(lab.p.agent, "ssh.json");
      const data = JSON.stringify({ hosts: {
        "demo-local": { host: "private.invalid", key: "never-projected" }, absent: {}, "a/b": { host: "x" },
      } });
      writeFileSync(outside, data);
      const list = (token = "@ssh:") => mentions(peer, token);
      const empty = { scope: "ssh", items: [] };
      expect(await list()).toEqual(empty);
      symlinkSync(outside, path);
      expect(await list()).toEqual(empty);
      renameSync(path, path + ".link");
      linkSync(outside, path);
      expect(await list()).toEqual(empty);
      renameSync(path, path + ".hard");
      writeFileSync(path, "{");
      expect(await list()).toEqual(empty);
      writeFileSync(path, data);
      expect(await list("@ssh:NO")).toEqual({ ...empty, typed: "NO" });
      expect(await list()).toEqual({ scope: "ssh", items: [{
        kind: "ssh", title: "demo-local", detail: "", directory: false,
        value: "ssh://demo-local/", replacement: "ssh://demo-local/ ",
      }] });
      expect(await mentions(peer, "@demo", "ssh")).toEqual({ ...await list(), typed: "demo" });
      expect((await mentions(peer, "@m:")).items.map(item => item.value)).toEqual(["^validation/loopback"]);
      writeFileSync(path, "{}");
      expect(await list()).toEqual(empty);
      for (const [kind, text] of [
        ["ssh", "ssh://demo-local/"], ["git", "@git:heads/main"], ["m", "^validation/other"],
        ["file", "@/tmp/a"], ["file", '@"../a"'], ["int", "ssh://demo-local/"],
      ] as const) await expect(submitMention(peer, kind, text, "demo-local")).rejects.toThrow("attachment_unavailable");
      expect((await mentions(peer, "@note.txt")).items).toEqual([]);
      const settings = join(lab.p.agent, "config.yml");
      writeFileSync(settings, readFileSync(settings, "utf8").replace("    read: prompt", "    read: allow"));
      expect((await mentions(peer, "@note.txt")).items[0]?.title).toBe("note.txt");
      await expect(submitMention(peer, "file", "@note.txt", "wrong-file.txt")).rejects.toThrow("attachment_unavailable");
      await expect(submitMention(peer, "m", "^validation/loopback", "wrong-model")).rejects.toThrow("attachment_unavailable");
      writeFileSync(join(lab.p.workspace, "note.txt!"), "cannot alias note.txt");
      await expect(submitMention(peer, "file", "@note.txt!", "note.txt!")).rejects.toThrow("attachment_unavailable");
      expect(lab.sql("SELECT id FROM runs")).toHaveLength(0);
      expect(await peer.rpc("service.info")).toMatchObject({ running: false });
      expect(lab.model.posts).toHaveLength(0);
    } finally { peer.close(); }
  }), 15000);

test("admit a selected Git reference outside the default page", () =>
  withModel(async lab => {
    const peer = await attach(lab.options, "a");
    try {
      linkedRepository(lab.options, ["before", "before2", "before3", "before4", "topic/under-test"]);
      const target = "git://branch/topic/under-test";
      expect((await mentions(peer, "@git:")).items.map(item => item.value)).not.toContain(target);
      const page = await mentions(peer, "@git:branch:under-test");
      const picked = page.items.find(item => item.value === target);
      expect(picked).toMatchObject({ kind: "git", title: "topic/under-test" });
      const accepted = await submitMention(peer, picked!.kind, picked!.value, picked!.title);
      await peer.wait(accepted.id);
      expect(lab.model.posts).toHaveLength(1);
      const user = lab.model.posts[0]!.messages.findLast(message => message.role === "user");
      expect(user?.content).toEqual([{ type: "text", text: target }]);
    } finally { peer.close(); }
  }), 15000);

test("preserve the exact model selector with SDK effort on a Kimi turn", () =>
  run(async lab => {
    const posts: string[] = [];
    const local = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
      posts.push(await request.text());
      return streamReply("已完成");
    } });
    const sdkRoot = redirectSdk(lab.options, local.url);
    const options = { ...lab.options, sdkRoot };
    await seedCredentials(options, [{ provider: "kimi-code", key: crypto.randomUUID() }]);
    writeFileSync(join(lab.p.agent, "config.yml"), 'enabledModels: ["kimi-code/k3.2-flash"]\n');
    try {
      const child = launch(options);
      expect(await child.exited, await new Response(child.stderr).text()).toBe(0);
      const peer = await attach(lab.options, "a");
      try {
        const explicit = await mentions(peer, "@m:kimi");
        expect(explicit.items.map(item => item.value)).toEqual(["^kimi-code/k3.2-flash"]);
        for (const token of ["@kimi", "@ki", "@KiMi"]) {
          const found = await mentions(peer, token);
          expect(found.items, token).toEqual(explicit.items);
          expect(found.scope).toBe(explicit.scope);
          expect(found).toMatchObject({ typed: token.slice(1) });
        }
        expect((await mentions(peer, "@kimi", "file")).items).toEqual([]);
        expect((await mentions(peer, "@")).items.map(item => item.value)).toEqual(["@note.txt"]);
        expect((await mentions(peer, "@notavailable")).items).toEqual([]);
        writeFileSync(join(lab.p.workspace, "kimi.md"), "private");
        expect((await mentions(peer, "@kimi")).items.map(item => item.value)).toEqual(["@kimi.md"]);
        expect((await mentions(peer, "@m:kimi")).items).toEqual(explicit.items);
        const page = await mentions(peer, "@m:k3.2-flash:h");
        const selected = page.items.find(item => item.value === "^kimi-code/k3.2-flash:high");
        expect(selected, JSON.stringify(page)).toBeDefined();
        expect(selected?.facts).toMatchObject({ context: "1.0M", price: expect.any(String) });
        expect(selected?.facts?.price.length).toBeGreaterThan(0);
        expect(posts).toHaveLength(0);
        const turn = await submitMention(peer, selected!.kind, selected!.replacement, selected!.title);
        await peer.wait(turn.id);
        expect(selected!.title).toContain("high");
        expect(posts).toHaveLength(1);
        expect(JSON.parse(posts[0]!).model).toBe("k3.2-flash");
        expect(JSON.stringify(JSON.parse(posts[0]!).messages.at(-1))).toContain(selected!.replacement);
      } finally {
        await peer.rpc("service.stop");
        peer.close();
        await until(() => !existsSync(lab.p.api), 12000, "orderly test shutdown");
      }
    } finally { local.stop(true); }
  }), 30000);

test("keep a bound session label intact across a UTF-16 emoji boundary", () =>
  withModel(async lab => {
    const peer = await attach(lab.options, "a");
    try {
      const first = await peer.submit("合成历史");
      await peer.wait(first.id);
      const sdk = lab.sql<{ sdk: string }>("SELECT sdk FROM conversations WHERE id='a'")[0]!.sdk;
      const title = "甲".repeat(30) + "😀继续";
      const page = await peer.rpc<MentionPage>("editor.mentions", {
        token: "@chat:", sessions: [{ conversation: "a", title }, { conversation: "unbound", title }],
      });
      expect(page.items.map(row => row.title)).toEqual([title]);
      expect(page.items[0]?.value).toBe("session://" + sdk);
      expect(lab.model.posts).toHaveLength(1);
    } finally { peer.close(); }
  }), 20000);
