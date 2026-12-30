import { expect } from "bun:test";
import { lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { attach, heldReply, instance, stopPrivateService, streamReply } from "./host.ts";
import { nonce, reopenProject, rows, startProject, toolScenario } from "./tool-scenario.ts";
import { until } from "./fixture.ts";
import { history } from "./transcript.ts";
import { projectHost } from "./project-host.ts";

type Handle = { title: string; grant: string };
export function authored(refs: Handle[], conversation = "a") {
  let text = "检查" + nonce();
  const chips = refs.map((ref, index) => {
    text += " ";
    const offset = text.length;
    text += "@s:" + ref.title;
    return { offset, length: text.length - offset, label: "〔引用 #" + (index + 1) + "〕", reference: { kind: "s", ...ref } };
  });
  return { conversation, text: text + " 结束", chips, request: crypto.randomUUID() };
}

export function privateScan(path: string, key: string) {
  const st = lstatSync(path, { throwIfNoEntry: false });
  if (st?.isDirectory()) for (const name of readdirSync(path)) privateScan(join(path, name), key);
  if (st?.isFile()) expect(readFileSync(path).includes(key)).toBe(false);
}

async function protectedEdit(outcome: "completed" | "revoked" | "uncertain") {
  const held = Promise.withResolvers<void>(), sent = Promise.withResolvers<void>();
  const conversation = "a", title = "合成样本", oldValue = nonce(), newValue = nonce();
  await projectHost({ grant: { protectedInput: true }, answer: (_, i) => {
    if (!i) return heldReply(nonce(), " done", () => held.promise);
    if (outcome === "uncertain" && i === 1) return sent.promise.then(() => streamReply(nonce()));
    return streamReply(nonce());
  } }, async ({ options, p, peer, posts, grant, restart }) => {
    const editor = await attach(options, undefined, ["desktop", "queue", "editor", "models"]);
    try {
      const owner = await peer.submit(nonce());
      await peer.event("message.delta", f => f.params?.id === owner.id);
      const old = await peer.rpc<Handle>("editor.protect", { conversation, title, value: oldValue });
      const queued = await peer.rpc<{ items: { id: string }[] }>("queue.add", { ...authored([old]), mode: "followUp" });
      const id = queued.items[0]!.id;
      await editor.rpc("sessions.edit", { conversation, takeover: true });
      await expect(editor.rpc("queue.edit", { id, ...authored([old]) })).rejects.toThrow("attachment_unavailable");
      const fresh = await editor.rpc<Handle>("editor.protect", { conversation, title, value: newValue });
      expect(fresh.grant).not.toBe(old.grant);
      const edit = { id, ...authored([fresh]) };
      const updated = await editor.rpc("queue.edit", edit);
      expect(await editor.rpc("queue.edit", edit)).toEqual(updated);
      expect(posts).toHaveLength(1);
      if (outcome === "revoked") grant({ protectedInput: false });
      held.resolve();
      await editor.wait(owner.id);
      if (outcome === "revoked") {
        expect(await editor.wait(id, "failed")).toMatchObject({ reason: "input_unavailable" });
        expect(posts).toHaveLength(1);
      } else {
        if (outcome === "uncertain") {
          await until(() => posts.length === 2, 15000, "protected follow-up at model");
          process.kill(instance(options, "runner").pid, "SIGKILL");
          await editor.wait(id, "uncertain");
          sent.resolve();
          editor.close();
          const cold = await restart();
          expect((await cold.get(id)).state).toBe("uncertain");
          await expect(cold.rpc("runs.retry", { conversation, id, request: nonce() })).rejects.toThrow("unsafe_retry");
        } else await editor.wait(id);
        expect(posts).toHaveLength(2);
        const tail = JSON.stringify(posts[1]!.messages.at(-1));
        expect(tail).toContain(edit.text.split(" ")[0]!);
        expect(tail).toMatch(/\$\$[^$]+\$\$/);
        expect(posts[1]!.tools?.length ?? 0).toBe(0);
      }
      const observations = JSON.stringify([posts, rows(p), peer.frames, editor.frames]);
      for (const value of [oldValue, newValue]) expect(observations.includes(value)).toBe(false);
    } finally {
      held.resolve();
      sent.resolve();
      editor.close();
    }
  });
}

export async function projectProtection() {
  for (const outcome of ["completed", "revoked", "uncertain"] as const) await protectedEdit(outcome);
  const value = "postgres://demo:Private" + nonce() + "@localhost/test";
  const label = "合成样本";
  let release = () => {}, hold = false;
  await toolScenario(async () => {
    if (hold) { hold = false; await new Promise<void>(resolve => { release = resolve; }); }
    return streamReply(nonce());
  }, async ({ p, options, peer, posts }) => {
    const grant = (enable: boolean) => writeFileSync(join(p.root, "project.json"), JSON.stringify({ protectedInput: enable }));
    const protect = (title = label) => peer.rpc<Handle>("editor.protect", { conversation: "a", title, value });
    const send = (fields: object) => peer.rpc<{ id: string }>("runs.submit", fields);
    const listed = () => peer.rpc<{ enabled: boolean; items: Handle[] }>("editor.protected", { conversation: "a" });
    await expect(protect()).rejects.toThrow("unavailable");
    grant(true);
    const named = await protect(), temp = await protect("");
    expect(named.title).toBe(label);
    expect(temp.title).not.toBe(named.title);
    expect(temp.grant).not.toBe(named.grant);
    expect(await listed()).toEqual({ enabled: true, items: [named] });
    expect(await protect()).toEqual(named);
    await expect(peer.rpc("editor.protect", { conversation: "a", title: label, value: value + "changed" }))
      .rejects.toThrow("attachment_unavailable");
    await expect(protect("provider-key")).rejects.toThrow("attachment_unavailable");
    const repeated = authored([named, temp, named]);
    const { id } = await send(repeated);
    await peer.wait(id);
    expect(posts).toHaveLength(1);
    const content = JSON.stringify(posts[0]!.messages.at(-1)!.content);
    expect(content.includes(value) || content.includes(named.grant) || content.includes(label)).toBe(false);
    const placeholders = content.match(/\$\$[^$]+\$\$/g) ?? [];
    expect(placeholders.length).toBe(3);
    expect(placeholders[0] === placeholders[2]).toBe(true);
    expect(posts[0]?.tools?.length ?? 0).toBe(0);
    const atom = rows(p).find(row => row.message?.role === "user")?.message as
      { richText?: { type: string; ephemeral: boolean; n: number; id: string }[] } | undefined;
    const secrets = atom?.richText?.filter(p => p.type === "secret");
    expect(secrets?.length).toBe(3);
    expect(secrets?.map(p => p.n)).toEqual([1, 2, 1]);
    expect(secrets?.every(p => p.ephemeral)).toBe(true);
    expect((await peer.page()).items.find(m => m.role === "user")?.text).toBe(repeated.text);
    const stranger = await attach(options, "b", ["desktop", "tools"]);
    await expect(stranger.rpc("runs.submit", authored([named], "b"))).rejects.toThrow("attachment_unavailable");
    stranger.close();
    const naked = await peer.submit("检查 @s:provider-key");
    await peer.wait(naked.id, "failed");
    expect(posts).toHaveLength(1);
    await peer.rpc("tools.revoke", { conversation: "a" });
    expect(await listed()).toEqual({ enabled: true, items: [] });
    await expect(send(authored([named]))).rejects.toThrow("attachment_unavailable");
    const alternate = await protect();
    expect(alternate.grant).not.toBe(named.grant);
    await expect(send(authored([named]))).rejects.toThrow("attachment_unavailable");
    grant(false);
    await expect(send(authored([alternate]))).rejects.toThrow("attachment_unavailable");
    grant(true);
    await expect(send(authored([alternate]))).rejects.toThrow("attachment_unavailable");
    const cancelled = await protect();
    hold = true;
    const active = await send(authored([cancelled]));
    await until(() => posts.length === 2);
    await peer.rpc("runs.cancel", { id: active.id });
    release();
    await peer.wait(active.id, "cancelled");
    expect(await listed()).toEqual({ enabled: true, items: [] });
    const stale = await protect();
    expect(JSON.stringify(peer.frames).includes(value)).toBe(false);
    peer.close();
    const caps = ["desktop", "tools"];
    const next = await attach(options, "a", caps);
    await expect(next.rpc("runs.submit", authored([stale]))).rejects.toThrow("attachment_unavailable");
    const last = await next.rpc<Handle>("editor.protect", { conversation: "a", title: label, value });
    await stopPrivateService(options);
    next.close();
    await startProject(options);
    const fresh = await attach(options, "a", caps);
    try {
      await expect(fresh.rpc("runs.submit", authored([last]))).rejects.toThrow("attachment_unavailable");
      expect(posts.length).toBe(2);
      expect(JSON.stringify(posts).includes(value)).toBe(false);
      expect(JSON.stringify(await fresh.page()).includes(value)).toBe(false);
      privateScan(p.root, value);
    } finally { fresh.close(); }
  });
}

import { windowCase } from "./shell.ts";
import { existsSync } from "node:fs";

export async function desktopProtection() {
  const counts: number[] = [];
  let running = "";
  const tag = nonce(), value = "postgres://demo:Private" + tag + "@localhost/test";
  await toolScenario(async (_post, index) => {
    if (!index) {
      const root = running;
      writeFileSync(join(root, "protected-main"), "");
      await until(() => existsSync(join(root, "protected-queue")), 14000, "protected queue");
    }
    return streamReply(nonce());
  }, async ({ p, posts, peer, options }) => {
    const [main, side] = await windowCase<[string, string]>("input-protection", p.root);
    expect(main && side && main !== side).toBe(true);
    expect(posts.length).toBe(3);
    expect(JSON.stringify([posts, peer.frames]).includes(value)).toBe(false);
    for (const [index, prefix] of ["主框", "队列", "侧问"].entries()) {
      const text = JSON.stringify(posts[index]?.messages.findLast(m => m.role === "user")?.content);
      expect(text.includes(prefix)).toBe(true);
      expect(text.includes("测试项目")).toBe(false);
      const opaque = text.match(/\$\$[^$]+\$\$/g);
      if (index === 1) expect(text).toContain(opaque![0] + " 再用 " + opaque![0]);
      counts.push(opaque?.length ?? 0);
      expect(new Set(opaque).size).toBe(1);
    }
    const live = (await peer.page(main)).items.filter(m => m.role === "user");
    expect(live.map(m => m.text)).toEqual(["主框 @s:测试项目", "队列 @s:测试项目 再用 @s:测试项目"]);
    expect(JSON.stringify(live).includes('"grant"')).toBe(false);
    expect((await peer.page(side)).items.some(m => m.text === "侧问 @s:测试项目")).toBe(true);
    const cold = await reopenProject(options);
    try {
      expect((await cold.page(main)).items.filter(m => m.role === "user")).toEqual(live);
      const queued = (await history(cold, main)).findLast(m => m.role === "user")!;
      expect(queued.chips?.map(c => [c.reference?.kind, queued.text.slice(c.offset, c.offset + c.length)]))
        .toEqual([["s", "@s:测试项目 "], ["s", "@s:测试项目"]]);
      expect((await cold.page(side)).items.some(m => m.text === "侧问 @s:测试项目")).toBe(true);
      expect(await cold.rpc("service.info")).toMatchObject({ running: false });
      expect(posts).toHaveLength(3);
    } finally { cold.close(); }
    privateScan(p.root, value);
  }, { prepare(p) {
    running = p.root;
    writeFileSync(join(p.root, "project.json"), JSON.stringify({ protectedInput: true, tools: ["read"] }));
    writeFileSync(join(p.workspace, "测试.md"), nonce());
    writeFileSync(join(p.root, "input.json"), JSON.stringify([tag]));
  } });
  return counts;
}
