import { expect } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { streamReply } from "./host.ts";
import { nonce, rows, toolScenario, connected, reopenProject, command, callTools, lastResults, text } from "./tool-scenario.ts";
import { photo, upload } from "./photo.ts";
import { hash } from "./rich-input.ts";
import { until } from "./fixture.ts";

type Snapshot = { items: { id: string; text: string }[]; side?: {
  answer: string; branch: boolean; mode: "answer" | "blocked" | "suggestion"; text?: string;
} };

function topic() {
  return { id: "side-" + crypto.randomUUID(), title: "合成", note: nonce(), conversation: "a", branch: false };
}

export async function sideTools() {
  const row = topic(), root = nonce(), secret = nonce(), token = nonce(), reply = nonce();
  const allowed = command("read", { path: "demo.txt" }), denied = command("read", { path: "../outside.txt" });
  const write = command("write", { path: "result.txt", content: secret });
  await toolScenario((_, index) => index === 1 ? callTools(allowed, denied, write) : streamReply(index === 0 ? root : reply),
    async ({ peer, options, posts, p }) => {
      await peer.wait((await peer.submit(nonce())).id);
      await peer.rpc("asides.save", row);
      const side = await connected(options, row.id);
      try {
        const seen = JSON.stringify(rows(p));
        await side.wait((await side.submit(token, row.id)).id);
        expect(posts).toHaveLength(3);
        const hits = lastResults(posts[2]!);
        expect(hits.map(hit => hit.tool_use_id)).toEqual([allowed.id, denied.id, write.id]);
        expect(text(hits[0]!)).toContain(root + token);
        expect(text(hits[1]!)).not.toContain(secret);
        expect(text(hits[1]!)).toContain("此侧问无权读取");
        expect(text(hits[2]!)).toContain("does not run in a side turn");
        expect(existsSync(join(p.workspace, "result.txt"))).toBe(false);
        const context = JSON.stringify(posts[1]!.messages);
        expect(context).toContain(root);
        expect(context).toContain(token);
        expect(context).not.toContain(row.note);
        expect(JSON.stringify(rows(p))).toBe(seen);
        expect((await side.page(row.id)).items.at(-1)?.text).toBe(reply);
        const follow = nonce();
        await side.wait((await side.submit(follow, row.id)).id);
        const next = JSON.stringify(posts[3]!.messages);
        for (const value of [token, root, reply, follow]) expect(next).toContain(value);
        expect(next).not.toContain(row.note);
        expect(JSON.stringify(rows(p))).toBe(seen);
      } finally { side.close(); }
    }, { prepare(p) {
      writeFileSync(join(p.workspace, "demo.txt"), root + token);
      writeFileSync(join(p.root, "outside.txt"), secret);
    } });
}

export async function sideBranch() {
  let inherited = false;
  const row = topic(), question = nonce(), anchor = nonce(), answer = nonce(), photoBytes = photo(16);

  const block = Promise.withResolvers<void>();
  await toolScenario(async (_, index) => {
    if (index === 1) await block.promise;
    return streamReply(index === 0 ? anchor : answer);
  }, async ({ peer, options, posts, p }) => {
    await peer.wait((await peer.submit(nonce())).id);
    const previous = rows(p);
    await peer.rpc("asides.save", row);
    const side = await connected(options, row.id);
    const send = async () => {
      const request = crypto.randomUUID(), part = upload(photoBytes, row.id, request);
      await side.rpc("attachments.put", part);
      return side.rpc<{ id: string }>("runs.submit", { request, conversation: row.id, text: question,
        images: [part.sha256], chips: [{ offset: question.length, length: 0, label: "〔图片 #1〕", imageIndex: 0 }] });
    };
    try {
      const pending = await send();
      await until(() => posts.length === 2, 10000, "side request still pending");
      await side.rpc("runs.cancel", { id: pending.id });
      await side.wait(pending.id, "cancelled");
      block.resolve();
      await side.wait((await send()).id);
      expect(JSON.stringify(rows(p))).toBe(JSON.stringify(previous));
      const snap = await side.rpc<Snapshot>("sessions.snapshot", { conversation: row.id });
      expect(snap.side?.branch).toBe(true);
      const branch = rows(p, row.id);
      const header = previous.find(r => r.type === "session")!;
      expect(header.id).toBeTruthy();
      expect(branch.find(r => r.type === "session")).toMatchObject({
        parentSession: header.id, inheritedThroughEntryId: previous.at(-1)!.id, forkTrigger: "btw",
      });
      expect(branch.filter(r => r.message?.role === "user")).toHaveLength(2);
      const file = Buffer.from(photoBytes).toString("base64");
      for (const request of posts.slice(1)) expect(JSON.stringify(request.messages)).toContain(file);
      const user = branch.findLast(row => row.message?.role === "user")!.message!;
      expect(user.content.at(-1)).toMatchObject({ type: "image", data: "blob:sha256:" + hash(photoBytes) });
    } finally { block.resolve(); side.close(); }
    peer.close();
    const parent = await reopenProject(options), promoted = await connected(options, row.id);
    try {
      const before = rows(p, row.id);
      await parent.rpc("asides.save", { ...row, branch: true });
      await parent.rpc("asides.save", { ...row, branch: true });
      expect(rows(p, row.id)).toEqual(before);
      expect(rows(p)).toEqual(previous);
      const newMain = nonce(), newBranch = nonce();
      await parent.wait((await parent.submit(newMain)).id);
      await promoted.wait((await promoted.submit(newBranch, row.id)).id);
      const main = JSON.stringify(posts.at(-2)!.messages), next = JSON.stringify(posts.at(-1)!.messages);
      expect(main).toContain(newMain);
      expect(main).not.toContain(question);
      expect(main).not.toContain(newBranch);
      expect(next).toContain(question);
      expect(next).toContain(answer);
      expect(next).toContain(anchor);
      expect(next).toContain(newBranch);
      inherited = next.includes(photoBytes.toString("base64"));
      expect(next).not.toContain(newMain);
      expect(next).not.toContain(row.note);
    } finally { promoted.close(); parent.close(); }
  }, { prepare(p) { writeFileSync(join(p.agent, "config.yml"), "images:\n  noAutoResize: true\n"); } });
  return inherited;
}

import { windowCase } from "./shell.ts";

export async function sideSuggestion() {
  let transfers = 0;
  const initial = nonce(), prompt = nonce(), choice = "/usage " + nonce(), note = nonce(), draft = nonce();
  const partial = nonce(), verbatim = nonce(), empty = nonce(), old = nonce();
  const responses = [nonce(), "正文 <inject>" + old + "</inject> 后文 <inject> " + choice + " </inject> 尾巴 <inject>半截",
    nonce(), "草稿 <inject>未完成", "请转交 <inject/>", "请转交 <inject> </inject>"];
  await toolScenario((_, i) => streamReply(responses[i]!), async ({ options, peer, posts, p }) => {
    peer.close();
    writeFileSync(join(p.root, "input.json"), JSON.stringify([initial, prompt, choice, note, draft, partial, verbatim, empty]));
    const [main, side] = await windowCase<[string, string]>("input-transfer", p.root);
    expect(posts).toHaveLength(6);
    const forwarded = posts[2]!.messages.at(-1)!.content.filter(b => b.type === "text" && b.text === choice);
    transfers = forwarded.length;
    const sent = JSON.stringify(posts);
    for (const hidden of [draft, note]) expect(sent.includes(hidden)).toBe(false);
    expect(JSON.stringify(posts[2]).includes(old)).toBe(false);
    const mainRows = rows(p, main);
    expect(mainRows.filter(row => row.message?.role === "user")).toHaveLength(2);
    const cold = await reopenProject(options);
    try {
      expect((await cold.page(main)).items.filter(row => row.text === choice)).toHaveLength(1);
      expect(rows(p, main)).toEqual(mainRows);
      expect((await cold.rpc<Snapshot>("sessions.snapshot", { conversation: side })).side).toMatchObject({
        mode: "suggestion", text: empty, branch: true,
      });
      expect(await cold.rpc("service.info")).toMatchObject({ running: false });
    } finally { cold.close(); }
  });
  return transfers;
}

import { heldReply } from "./host.ts";
import { Database } from "bun:sqlite";
import { interjection } from "./rich-input.ts";

export async function routeJourney() {
  let documentCounts: number[] = [];
  const inputs = Array.from({ length: 9 }, nonce), sideTarget = nonce(), image = photo(17);
  const releases = [0, 4, 6].map(() => Promise.withResolvers<void>());
  await toolScenario((_, i) => {
    const held = [0, 4, 6].indexOf(i);
    if (held !== -1) return heldReply(nonce(), nonce(), () => releases[held]!.promise);
    const earlier = "正文 <inject>" + sideTarget + "</inject>";
    return streamReply(i === 1 ? earlier : i === 2 ? earlier + " 末段 <inject>" + inputs[8] + "</inject> 其余" : nonce());
  }, async ({ p, peer, posts }) => {
    writeFileSync(join(p.root, "input.json"), JSON.stringify(inputs));
    writeFileSync(join(p.root, "side photo.png"), image);
    const db = new Database(p.db, { readonly: true });
    const path = (name: string) => join(p.root, name);
    const config = (automatic: boolean) => writeFileSync(join(p.agent, "config.yml"),
      "steeringTarget: " + (automatic ? "aside" : "steer") + "\nimages:\n  noAutoResize: true\n");
    const drive = async () => {
      for (let i = 0; i < 3; i++) {
        if (i === 2) config(false);
        writeFileSync(path("target-" + i), "");
        await until(() => existsSync(path("accepted-" + i)), 25000, "accepted route " + i);
        expect(posts).toHaveLength([3, 5, 7][i]!);
        if (i < 2) {
          const child = db.query<{ id: string }, []>("SELECT id FROM runs WHERE reason='steer' AND state='queued'").get();
          expect(child).toBeTruthy();
          await peer.event("run.changed", frame => frame.params?.id === child!.id && frame.params?.reason === "steer_queued");
        }
        releases[i]!.resolve();
        await until(() => existsSync(path("completed-" + i)), 12000, "completed route " + i);
      }
    };
    try {
      const [owners] = await Promise.all([windowCase<string[]>("input-route", p.root), drive()]);
      expect(owners).toHaveLength(4);
      const main = owners[0]!, side = owners[1]!;
      expect(owners.slice(2)).toEqual([main, main]);
      expect(posts).toHaveLength(9);
      const expected = [0, 6, 7, 1, 2, 3, 4, 5];
      for (const [i, step] of expected.entries()) {
        const body = posts[i]!, blocks = body.messages.at(-1)!.content;
        const final = blocks.findLast(block => block.type === "text")?.text ?? "";
        expect(final.includes(inputs[step]!)).toBe(true);
        if (i === 3 || i === 5) expect(final).toBe(interjection(inputs[step]!));
        const question = i === 1 || i === 2;
        expect(final.includes("<btw>")).toBe(question);
        if (!question) {
          expect(JSON.stringify(body).includes(sideTarget)).toBe(false);
          expect(JSON.stringify(body).includes(inputs[8]!)).toBe(false);
        }
        expect(JSON.stringify(blocks).includes(image.toString("base64"))).toBe(i === 2 || i === 7);
      }
      const transfer = posts[8]!;
      expect(transfer.messages.at(-1)!.content.filter(b => b.text === inputs[8])).toHaveLength(1);
      for (const hidden of [sideTarget, inputs[6]!, inputs[7]!])
        expect(JSON.stringify(transfer).includes(hidden)).toBe(false);
      documentCounts = [main, side].map(id => rows(p, id).filter(row => row.message?.role === "user").length);
      expect(db.query("SELECT id FROM runs WHERE state!='completed'").all()).toHaveLength(0);
    } finally {
      for (const release of releases) release.resolve();
      db.close();
    }
  }, { prepare(p) { writeFileSync(join(p.agent, "config.yml"), "steeringTarget: aside\nimages:\n  noAutoResize: true\n"); } });
  return documentCounts;
}
