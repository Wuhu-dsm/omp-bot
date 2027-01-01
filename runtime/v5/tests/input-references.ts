import { expect } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { childEnv, type Profile } from "../profile.ts";
import { streamReply } from "./host.ts";
import { until } from "./fixture.ts";
import { history } from "./transcript.ts";
import { configureToolApproval, answer, approval, callTools, command, fixtureMcpServers, lastResults, nonce, reopenProject, rows, text, toolScenario } from "./tool-scenario.ts";

function repository(p: Profile, reference: string) {
  const root = p.workspace, base = join(root, ".source"), checkout = join(root, ".linked");
  const env = { ...childEnv({ p, sdkRoot: process.env.V5_SDK_ROOT!, idleMs: 0, approvalMs: 0 }),
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
  const git = (args: string[], stdin = "") => {
    const proc = Bun.spawnSync(["/usr/bin/git", ...args], {
      env, cwd: base, stdin: Buffer.from(stdin), stderr: "pipe", stdout: "pipe", timeout: 5000,
    });
    if (proc.exitCode) throw Error("synthetic Git fixture failed at " + args[0] + " " + proc.stderr.toString());
    return proc.stdout.toString().trim();
  };
  mkdirSync(base);
  git(["init", "-q", "-b", "main"]);
  const tree = git(["mktree"]);
  const identity = "test <synthetic@localhost> 1000000000 +0000";
  const oid = git(["hash-object", "-t", "commit", "-w", "--stdin"],
    "tree " + tree + "\nauthor " + identity + "\ncommitter " + identity + "\n\nsynthetic\n");
  git(["update-ref", "refs/heads/main", oid]);
  git(["update-ref", "refs/heads/" + reference, oid]);
  git(["update-ref", "refs/tags/v1-" + reference, oid]);
  git(["pack-refs", "--all"]);
  git(["worktree", "add", "--detach", checkout, oid]);
  renameSync(join(checkout, ".git"), join(root, ".git"));
  rmSync(checkout, { recursive: true });
  git(["worktree", "repair", root]);
  expect(readFileSync(join(root, ".git"), "utf8").startsWith("gitdir: " + base)).toBe(true);
  expect(existsSync(join(base, ".git", "refs", "heads", reference))).toBe(false);
  expect(readFileSync(join(base, ".git", "packed-refs"), "utf8").includes(reference)).toBe(true);
  return git;
}

type Entry = { title: string; kind: string; generation?: string };
const mention = (url: string, reference: Entry) => ({
  conversation: "a", request: nonce(), text: "使用 " + url + " 完成",
  chips: [{ offset: 3, length: url.length, label: "〔引用 #1〕", reference }],
});
type Catalog = { state: string; generation?: string; servers: { name: string; status: string; resources: string[] }[] };
function installMcp(p: Profile) {
  appendFileSync(join(p.agent, "config.yml"), "mcp:\n  shared: false\n");
  writeFileSync(join(p.workspace, ".mcp.json"), JSON.stringify({ mcpServers: fixtureMcpServers("alpha") }), { mode: 0o600 });
}
export async function projectReferences() {
  const ref = "release-" + nonce(), file = "中文 空格.txt", data = nonce();
  let git: ReturnType<typeof repository>, matched = 0;
  await toolScenario(() => streamReply(nonce()), async ({ p, peer, posts }) => {
    const complete = async (scope: "git" | "file", query: string) =>
      (await peer.rpc<{ items: string[] }>("editor.complete", { scope, query })).items;
    const pick = async (kind: string, token: string, value: string) => {
      const page = await peer.rpc<{ items: (Entry & { value: string })[] }>("editor.mentions",
        { token, scope: kind, sessions: [] });
      const target = page.items.find(row => row.value === value);
      expect(target, JSON.stringify(page)).toBeDefined();
      return { kind: target!.kind, title: target!.title };
    };
    const send = async (url: string, entry: Entry) => {
      const { id } = await peer.rpc<{ id: string }>("runs.submit", mention(url, entry));
      await peer.wait(id);
      const content = posts.at(-1)?.messages.at(-1)?.content;
      return JSON.stringify(content?.filter(block => !block.text?.startsWith("<system-reminder>")));
    };
    const branch = "git://branch/" + ref, tag = "git://tag/v1-" + ref;
    const gitUrls = await complete("git", ref);
    expect(gitUrls).toContain(branch);
    expect(gitUrls).toContain(tag);
    expect(await complete("file", "中文")).toEqual([file]);
    for (const q of ["../", "~/", ".source/", "alias/"]) expect(await complete("file", q)).toEqual([]);
    expect(await peer.rpc("service.info")).toMatchObject({ running: false });
    expect(posts.length).toBe(0);
    for (const url of [branch, tag]) {
      const wire = await send(url, await pick("git", "@git:" + ref, url));
      expect(wire.includes(url)).toBe(true);
      expect(wire.includes(p.workspace)).toBe(false);
      matched++;
    }
    const wire = await send('@"' + file + '"', { kind: "file", title: file });
    expect(wire.includes(data)).toBe(true);
    const selected = "^kimi-code/k3.1-pro";
    expect((await send(selected, await pick("m", "@m:k3.1", selected))).includes("<MDL")).toBe(true);
    const journal = rows(p);
    expect(journal.some(row => row.customType === "model_mention")).toBe(true);
    const stored = JSON.stringify(journal);
    expect(stored.includes('"category":"vcs"')).toBe(true);
    expect(stored.includes(selected.slice(1))).toBe(true);
    const after = posts.length;
    git(["update-ref", "-d", "refs/heads/" + ref]);
    expect(await complete("git", ref)).not.toContain(branch);
    await expect(send(branch, { kind: "git", title: ref })).rejects.toThrow("attachment_unavailable");
    await expect(send("^kimi-code/unknown", { kind: "m", title: "unknown" })).rejects.toThrow("attachment_unavailable");
    expect(posts).toHaveLength(after);
    expect(await complete("file", "中文")).toEqual([file]);
    expect(await complete("git", ref)).toContain(tag);
    for (const policy of ["prompt", "deny"]) {
      configureToolApproval(p, { read: policy });
      expect(await complete("file", "中文")).toEqual([]);
      expect(await complete("git", ref)).toEqual([]);
      await expect(send('@"' + file + '"', { kind: "file", title: file })).rejects.toThrow("attachment_unavailable");
      expect(posts).toHaveLength(after);
    }
    configureToolApproval(p, {});
    expect(await complete("file", "中文")).toEqual([file]);
    expect(await complete("git", ref)).toContain(tag);
    writeFileSync(join(p.workspace, ".git"), "gitdir: ../untrusted\n");
    expect(await complete("git", ref)).toEqual([]);
  }, { prepare(p) {
    git = repository(p, ref);
    writeFileSync(join(p.workspace, file), data);
    writeFileSync(join(p.root, file), nonce());
    symlinkSync(p.root, join(p.workspace, "alias"));
  } });
  return matched;
}

export async function integrationReference() {
  const path = "mcp://sample://alpha/note";
  const read = command("read", { path });
  let result = "";
  await toolScenario((_, i) => i === 1 ? callTools(read) : streamReply(nonce()), async ({ peer, posts }) => {
    const catalog = () => peer.rpc<Catalog>("mcp.catalog", { conversation: "a" });
    expect((await catalog()).servers).toEqual([]);
    await peer.wait((await peer.submit("初始化 " + nonce())).id);
    const ready = await until(async () => {
      const reply = await catalog();
      return reply.state === "ready" && reply.generation ? reply : undefined;
    });
    expect(ready.servers).toHaveLength(1);
    expect(ready.servers[0]).toMatchObject({ name: "alpha", status: "connected", resources: [path.slice(6)] });
    const page = await peer.rpc<{ generation?: string; items: (Entry & { value: string })[] }>("editor.mentions",
      { token: "@int:alpha", conversation: "a", sessions: [] });
    expect(page.generation).toBe(ready.generation);
    expect(page.items.map(item => item.value)).toEqual([path]);
    const reference = { kind: "int", title: page.items[0]!.title, generation: page.generation! };
    const send = async (url = path, entry = reference) =>
      (await peer.rpc<{ id: string }>("runs.submit", mention(url, entry))).id;
    const run = await send(), card = await approval(peer, read.id);
    expect(posts).toHaveLength(2);
    const first = JSON.stringify(posts[1]!.messages);
    expect(first.includes(path)).toBe(true);
    expect(first.includes(reference.generation)).toBe(false);
    expect(first.includes("alpha/note/")).toBe(false);
    await answer(peer, card.id, "once");
    await peer.wait(run);
    const blocks = lastResults(posts[2]!);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.tool_use_id).toBe(read.id);
    result = text(blocks[0]!);
    expect(result).toMatch(/^alpha\/note\/[0-9a-f]{32}\/1$/);
    await expect(send(path, { ...reference, generation: crypto.randomUUID() })).rejects.toThrow("attachment_unavailable");
    await expect(send("mcp://sample://alpha/private")).rejects.toThrow("attachment_unavailable");
    expect(await peer.rpc("tools.revoke", { conversation: "a" })).toEqual({ revoked: true });
    expect((await catalog()).servers).toEqual([]);
    await expect(send()).rejects.toThrow("attachment_unavailable");
    expect(posts).toHaveLength(3);
  }, { prepare: installMcp, approval: { read: "prompt" } });
  return result;
}

import { windowCase } from "./shell.ts";
export async function desktopReferences() {
  const ref = "release-" + nonce(), value = nonce(), file = "中文 图片.txt", secret = nonce();
  let selected = "";
  await toolScenario(() => streamReply(nonce()), async ({ p, posts, peer, options }) => {
    const [owner, composition, generation] = await windowCase<[string, string, string]>("input-references", p.root);
    const { items } = await peer.rpc<{ items: string[] }>("editor.complete", { scope: "chat", query: owner });
    expect(items).toHaveLength(1);
    const git = "git://branch/" + ref, resource = "mcp://sample://alpha/note";
    expect(composition).toBe('检查 @"' + file + '" ^kimi-code/k3.1-pro ' + items[0] + " " + git + " " + resource + " 结束");
    expect(posts).toHaveLength(2);
    const user = posts[1]!.messages.filter(m => m.role === "user");
    expect(user).toHaveLength(4);
    expect(user[1]!.content[0]!.text).toContain("kimi-code/k3.1-pro");
    expect(user[2]!.content[0]!.text).toBe(composition.replace("^kimi-code/k3.1-pro",
      '<MDL id="1" agent="m1" name="K3.1 Pro"/>'));
    expect(user[3]!.content[0]!.text).toBe('<file path="' + file + '">\n' + value + '\n</file>');
    const delivered = JSON.stringify(user);
    for (const hidden of [secret, generation, "alpha/note/"]) expect(delivered.includes(hidden)).toBe(false);
    const persisted = JSON.stringify(rows(p, owner));
    expect(persisted.includes(generation)).toBe(false);
    expect(persisted.includes('"category":"chat"')).toBe(true);
    expect(persisted.includes('"category":"vcs"')).toBe(true);
    const cold = await reopenProject(options);
    try {
      const last = (await history(cold, owner)).findLast(m => m.role === "user")!;
      expect(last.text).toBe(composition);
      const chip = last.chips?.find(c => c.reference?.kind === "int");
      expect(chip && last.text.slice(chip.offset, chip.offset + chip.length)).toBe(resource + " ");
      expect(await cold.rpc("service.info")).toMatchObject({ running: false });
      expect(posts).toHaveLength(2);
    } finally { cold.close(); }
    selected = composition;
  }, { prepare(p) {
    installMcp(p);
    repository(p, ref);
    writeFileSync(join(p.workspace, file), value);
    writeFileSync(join(p.workspace, "sample.md"), secret);
    mkdirSync(join(p.workspace, ".ssh"));
    writeFileSync(join(p.workspace, ".ssh", "config"), "Host demo\n  HostName " + secret + ".invalid\n");
    writeFileSync(join(p.root, "input.json"), JSON.stringify([nonce(), ref]));
  } });
  return selected;
}
