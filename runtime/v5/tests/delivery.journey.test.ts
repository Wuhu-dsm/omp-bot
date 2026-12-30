import { interjection, rawTurns, richTurn } from "./rich-input.ts";
import { expect, test } from "bun:test";
import { connect } from "node:net";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Peer, run, until, type Lab } from "./fixture.ts";
import { history, readAll, type Page } from "./transcript.ts";
import { photo, upload } from "./photo.ts";
import { Ledger } from "../server/ledger.ts";
import type { PromptChip } from "../protocol.ts";

type Item = { id: string; text: string; mode: "steer" | "followUp"; images: number; chips?: PromptChip[] };
type List = { items: Item[]; active?: { id: string } };
const conversation = "a";
async function open(lab: Lab, edit = true) {
  const client = new Peer(connect(lab.p.api));
  const result = await client.rpc<{ capabilities: string[] }>("hello", {
    version: 1, token: lab.secret, capabilities: ["desktop", "queue"],
  });
  expect(result.capabilities).toContain("queue");
  if (edit) expect(await client.rpc("sessions.edit", { conversation })).toMatchObject({ access: "edit" });
  return client;
}
const add = (peer: Peer, request: string, text: string, mode: Item["mode"] = "followUp", images?: string[]) =>
  peer.rpc<List>("queue.add", { conversation, request, text, mode, images });
const list = (peer: Peer) => peer.rpc<List>("queue.list", { conversation });

test("edit a selected follow up with images after reconnect and remove only its neighbor", () =>
  run(async lab => {
    await lab.start();
    const first = await open(lab);
    const active = await first.submit("V5_HOLD61");
    await until(() => lab.model.posts.length === 1);
    const before = await add(first, "one", "同名");
    const raw = photo(32), part = upload(raw, "a", "two");
    await first.rpc("attachments.put", part);
    const spare = photo(30), dropped = { ...upload(spare, "a", "two"), index: 1 };
    await first.rpc("attachments.put", dropped);
    const batch = await add(first, "two", "同名", "followUp", [part.sha256, dropped.sha256]);
    const id = batch.items[1]!.id, other = before.items[0]!.id;
    expect(id).not.toBe(other);
    expect(batch.active?.id).toBe(active.id);
    expect(batch.items[1]!.images).toBe(2);
    first.close();
    await lab.stopServer();
    await lab.start();
    const peer = await open(lab), observer = await open(lab, false);
    expect(await list(peer)).toEqual(batch);
    expect(await peer.rpc("runs.lookup", { request: "two" })).toMatchObject({ id });
    await expect(observer.rpc("queue.remove", { conversation, id })).rejects.toThrow("read_only");
    observer.close();
    const image = photo(), p = upload(image, "a", "edit");
    const chips = [{ offset: 3, length: 0, label: "〔图片 #2〕", imageIndex: 1 }];
    for (const keepImages of [[0], [0, 0], [2], [1, 0]]) {
      await expect(peer.rpc("queue.edit", { conversation, request: "wrong-photo", text: "V5_ALTER", id, chips, keepImages }))
        .rejects.toThrow("attachment_unavailable");
    }
    const update = { conversation, request: p.request, text: "V5_ALTER", id, keepImages: [0], images: [p.sha256], chips };
    for (let pass = 0; pass < 2; pass++) {
      for (let offset = 0; offset < image.length; offset += 128 * 1024) {
        const data = image.subarray(offset, offset + 128 * 1024).toString("base64");
        await peer.rpc("attachments.put", { ...p, offset, data });
      }
      const changed = await peer.rpc<List>("queue.edit", update);
      expect(changed.items).toEqual([before.items[0]!, { id, text: "V5_ALTER", mode: "followUp", images: 2, chips }]);
    }
    await peer.rpc("queue.remove", { conversation, id: other });
    expect((await peer.get(other)).state).toBe("cancelled");
    await expect(peer.rpc("queue.edit", { conversation, request: "late", text: "bad", id: other })).rejects.toThrow("not_found");
    expect(lab.model.posts).toHaveLength(1);
    lab.model.release("V5_HOLD61");
    await peer.wait(id);
    expect(lab.model.posts).toHaveLength(2);
    const wire = JSON.stringify(lab.model.posts[1]?.messages.at(-1));
    for (const bytes of [raw, image]) expect(wire.split(bytes.toString("base64")).length).toBe(2);
    for (const omitted of ["同名", id, other, chips[0]!.label, "ompBotPromptChips", spare.toString("base64")]) expect(wire.includes(omitted)).toBe(false);
    expect(JSON.parse(wire).content.filter((x: { type: string }) => x.type === "text").map((x: { text: string }) => x.text))
      .toEqual(['V5_<IMG id="1" size="470x470"/> ALTER']);
    expect((await list(peer)).items).toHaveLength(0);
    const control = await lab.connect();
    await control.rpc("runner.release");
    await until(async () => !(await control.status()).runnerPid);
    const rows = (await history(peer, conversation)).filter(x => x.role === "user");
    expect(rows.map(x => x.text)).toEqual(["V5_HOLD61", "V5_ALTER"]);
    expect(rows.map(x => x.chips)).toEqual([undefined, chips]);
    expect((await readAll(peer, rows[1]!, 0)).sha256).toBe(part.sha256);
    expect((await readAll(peer, rows[1]!, 1)).sha256).toBe(p.sha256);
    peer.close();
  }), 30000);

test("steer inside one attempt and promote one pending item without a parallel prompt", () =>
  run(async lab => {
    await lab.start();
    const peer = await open(lab);
    const control = await lab.connect();
    for (const round of [1, 2]) {
      const tag = "V5_HOLD6" + (round + 1);
      const active = await peer.submit(tag);
      await until(() => lab.model.posts.length === 2 * round - 1);
      const request = "turn" + round, next = "V5_HOLD7" + round;
      const runner = await lab.runnerPid(control);
      let accepted: { id: string };
      const changed = (reason: string) => (frame: Peer["frames"][number]) =>
        frame.method === "run.changed" && frame.params?.id === accepted.id && frame.params.reason === reason;
      process.kill(runner, "SIGSTOP");
      try {
        const batch = await add(peer, request, next, round === 1 ? "steer" : "followUp");
        if (round === 2) await peer.rpc("queue.advance", { conversation, id: batch.items[0]!.id });
        accepted = await peer.rpc<{ id: string }>("runs.lookup", { request });
        expect(lab.model.posts).toHaveLength(2 * round - 1);
        expect((await list(peer)).active?.id).toBe(active.id);
        expect(peer.frames.some(changed("steer"))).toBe(true);
        expect(peer.frames.some(changed("steer_queued"))).toBe(false);
      } finally {
        process.kill(runner, "SIGCONT");
      }
      await peer.event("run.changed", changed("steer_queued"));
      await control.event("run.changed", changed("steer_queued"));
      expect(peer.frames.filter(changed("steer_queued"))).toHaveLength(1);
      expect(lab.model.posts).toHaveLength(2 * round - 1);
      lab.model.release(tag);
      await until(() => lab.model.posts.length === 2 * round);
      expect((await peer.get(active.id)).state).toBe("running");
      const wire = JSON.stringify(lab.model.posts.at(-1)?.messages.at(-1));
      expect(wire).toContain(next);
      expect(wire).not.toContain(accepted.id);
      lab.model.release(next);
      await peer.wait(active.id);
      await peer.wait(accepted.id);
      expect(await peer.rpc("runs.cancel", { id: active.id })).toMatchObject({ state: "completed" });
      expect(lab.model.posts).toHaveLength(2 * round);
      expect(lab.sql(`SELECT child.id AS child, parent.id AS parent FROM runs child JOIN runs parent
        ON child.worker=parent.attempt AND child.receipt=parent.receipt
        WHERE child.receipt<>'' ORDER BY child.seq DESC LIMIT 1`))
        .toEqual([{ child: accepted.id, parent: active.id }]);
      const rows = (await history(peer, conversation)).filter(x => x.role === "user").map(x => x.text);
      expect(rows.slice(-2)).toEqual([tag, next]);
      expect(rows).toHaveLength(round * 2);
    }
    const stop = await peer.submit("V5_HOLD80");
    await until(() => lab.model.posts.length === 5);
    const at = performance.now();
    await peer.rpc("runs.cancel", { id: stop.id });
    expect(performance.now() - at).toBeLessThan(1000);
    await peer.wait(stop.id, "cancelled");
    await peer.rpc("approvals.focus", { conversation });
    for (const sent of [false, true]) {
      const tag = sent ? "V5_HOLD82" : "V5_HOLD81", request = sent ? "sent" : "pending";
      const input = sent ? "V5_HOLD83" : "V5_INTERRUPTED";
      const before = lab.model.posts.length;
      const owner = await peer.submit(tag);
      await until(() => lab.model.posts.length === before + 1);
      await add(peer, request, input, "steer");
      const { id } = await peer.rpc<{ id: string }>("runs.lookup", { request });
      await peer.event("run.changed", f => f.params?.id === id && f.params.reason === "steer_queued");
      if (sent) {
        lab.model.release(tag);
        await until(() => lab.model.posts.length === before + 2);
      }
      await peer.rpc("runs.cancel", { id: owner.id });
      await peer.wait(owner.id, "cancelled");
      await peer.wait(id, "uncertain");
      expect(peer.frames.filter(f => f.method === "run.changed" && f.params?.id === id)
        .map(f => f.params?.state)).toEqual(["queued", "queued", "uncertain"]);
      expect(lab.model.posts).toHaveLength(before + (sent ? 2 : 1));
      const review = await peer.rpc<{ token: string; input: string }>("runs.review", { id });
      expect(review.input).toBe(input);
      await peer.rpc("runs.resolve", { id, token: review.token, action: "abandon", request: "close-" + request });
      await peer.wait((await peer.submit("V5_NEXT")).id);
      const rows = await history(peer, conversation);
      expect(rows.filter(row => row.role === "user" && row.text === input)).toHaveLength(sent ? 1 : 0);
      expect(JSON.stringify(lab.model.posts.at(-1)?.messages.at(-1))).toContain("V5_NEXT");
      expect(JSON.stringify(lab.model.posts.at(-1)?.messages)).not.toContain("V5_INTERRUPTED");
      expect(lab.model.posts).toHaveLength(before + (sent ? 3 : 2));
    }
    peer.close();
  }), 30000);

test("publish the joined steer outcome when a follow up was queued first", () =>
  run(async lab => {
    await lab.start();
    const peer = await open(lab), observer = await open(lab, false), control = await lab.connect();
    try {
      for (const text of ["V5_MATH", "V5_SVG", "V5_CODE"]) await peer.wait((await peer.submit(text)).id);
      const image = photo(604), part = upload(image);
      for (let offset = 0; offset < image.length; offset += 128 * 1024) {
        const data = image.subarray(offset, offset + 128 * 1024).toString("base64");
        await peer.rpc("attachments.put", { ...part, offset, data });
      }
      const photoRun = await peer.rpc<{ id: string }>("runs.submit", {
        conversation, request: part.request, text: "V5_IMAGE", images: [part.sha256],
      });
      await peer.wait(photoRun.id);
      const past = await peer.rpc<Page>("sessions.history", { conversation, limit: 3 });
      expect(past.next).toBeTruthy();
      const main = await peer.submit("V5_HOLD670");
      await until(() => lab.model.posts.length === 5);
      const follow = (await add(peer, "first", "V5_HOLD671")).items[0]!;
      await add(peer, "second", "V5_STEER67", "steer");
      const steer = await peer.rpc<{ id: string }>("runs.lookup", { request: "second" });
      await peer.event("run.changed", f => f.params?.id === steer.id && f.params.reason === "steer_queued");
      lab.model.release("V5_HOLD670");
      await until(() => lab.model.posts.length === 7);
      expect((await list(peer)).active?.id).toBe(follow.id);
      const pending = await peer.rpc<Page>("sessions.snapshot", { conversation });
      lab.model.release("V5_HOLD671");
      await peer.wait(follow.id);
      const final = await peer.rpc<Page>("sessions.snapshot", { conversation });
      expect(final.version).not.toBe(pending.version);
      expect(final.items.filter(i => i.role === "user").map(i => i.text)).toEqual(
        ["V5_MATH", "V5_SVG", "V5_CODE", "V5_IMAGE", "V5_HOLD670", "V5_STEER67", "V5_HOLD671"]);
      await expect(peer.rpc("sessions.history", { conversation, cursor: past.next })).rejects.toThrow("stale_cursor");
      await expect(readAll(peer, past.items.find(i => i.text === "V5_IMAGE")!, 0)).rejects.toThrow("stale_version");
      const rows = await history(peer, conversation);
      expect((await readAll(peer, rows.find(i => i.text === "V5_IMAGE")!, 0)).sha256).toBe(part.sha256);
      expect(lab.sql(`SELECT child.id, parent.id AS parent FROM runs child JOIN runs parent
        ON child.worker=parent.attempt AND child.receipt=parent.receipt WHERE child.receipt<>''`))
        .toEqual([{ id: steer.id, parent: main.id }]);
      for (const client of [peer, observer]) {
        const page = await client.rpc<{ items: { id: string; seq: number; state: string }[] }>("sessions.page");
        expect(page.items[0]).toMatchObject({ id: steer.id, state: "completed" });
        const updates = client.frames.filter(f => f.method === "run.changed" && f.params?.id === steer.id);
        expect(updates.map(f => f.params?.state)).toEqual(["queued", "queued", "completed"]);
        expect(updates.at(-1)?.params).toMatchObject(page.items[0]!);
      }
      await control.rpc("runner.release");
      await until(async () => !(await control.status()).runnerPid);
      const file = join(lab.p.sessions, lab.sql<{ file: string }>("SELECT file FROM conversations")[0]!.file);
      const bytes = readFileSync(file);
      writeFileSync(file, bytes.subarray(0, -1));
      await expect(peer.page()).rejects.toThrow("history_unavailable");
      await expect(peer.rpc("sessions.history", { conversation })).rejects.toThrow("history_unavailable");
    } finally {
      peer.close();
      observer.close();
    }
  }), 30000);

// Separate what the server claimed, what the running session adopted and what survived a cold read.
async function deliveryWindow(lab: Lab, mode: "beforeDelta" | "afterDelta" | "advance" | "followUp") {
  await lab.start();
  const peer = await open(lab);
  const row = (id: string) => lab.sql<{
    id: string; attempt: string | null; worker: string | null; state: string; receipt: string | null;
  }>("SELECT id,attempt,worker,state,receipt FROM runs").find(r => r.id === id)!;
  const tag = mode === "beforeDelta" ? "V5_HOLDPRE" : "V5_HOLDMAIN";
  const next = "V5_HOLD" + crypto.randomUUID().replaceAll("-", "").toUpperCase();
  const request = crypto.randomUUID();
  try {
    const active = await peer.submit(tag);
    await until(() => lab.model.posts.length === 1);
    const hasDelta = () => peer.frames.some(f => f.method === "message.delta" && f.params?.id === active.id);
    if (mode !== "beforeDelta") await until(hasDelta);
    const batch = await add(peer, request, next, mode === "advance" || mode === "followUp" ? "followUp" : "steer");
    const child = await peer.rpc<{ id: string }>("runs.lookup", { request });
    if (mode === "advance") {
      expect(batch.items[0]?.id).toBe(child.id);
      expect(row(child.id).worker).toBeNull();
      await peer.rpc("queue.advance", { conversation, id: child.id });
    }
    const parent = row(active.id);
    expect(parent.state).toBe("running");
    expect(parent.attempt).toBeTruthy();
    expect(row(child.id).worker).toBe(mode === "followUp" ? null : parent.attempt);
    if (mode !== "followUp") {
      await peer.event("run.changed", frame => frame.params?.id === child.id && frame.params.reason === "steer_queued");
    }
    expect(hasDelta()).toBe(mode !== "beforeDelta");
    expect(lab.model.posts).toHaveLength(1);
    lab.model.release(tag);
    await until(() => lab.model.posts.length === 2);
    const atSecond = await peer.get(active.id);
    const last = JSON.stringify(lab.model.posts[1]!.messages.at(-1));
    expect(last.includes("User interjection during work")).toBe(mode !== "followUp");
    expect(last.split(next)).toHaveLength(2);
    expect(last).not.toContain(child.id);
    lab.model.release(next);
    await peer.wait(active.id);
    await peer.wait(child.id);
    expect(lab.model.posts).toHaveLength(2);
    const original = row(active.id), delivered = row(child.id);
    expect(original.receipt).toBeTruthy();
    expect(delivered.receipt).toBeTruthy();
    const control = await lab.connect();
    await control.rpc("runner.release");
    await until(async () => !(await control.status()).runnerPid);
    const rows = await history(peer, conversation);
    expect(rows.filter(m => m.role === "user").map(m => m.text)).toEqual([tag, next]);
    const answers = rows.filter(m => m.role === "assistant");
    expect(answers).toHaveLength(2);
    const answer = answers.at(-1)!.text;
    const owner = mode === "followUp" ? child.id : active.id;
    const deltas = peer.frames.filter(f => f.method === "message.delta" && f.params?.id === owner)
      .map(f => f.params?.text).join("");
    expect(answer.split("FINISH_" + next)).toHaveLength(2);
    expect(peer.frames.filter(f => f.method === "message.delta" && f.params?.id !== owner)
      .some(f => String(f.params?.text).includes(next))).toBe(false);
    expect((await control.status()).runnerPid).toBeNull();
    return { parent: atSecond.state, shared: original.receipt === delivered.receipt,
      sameAttempt: delivered.worker === parent.attempt,
      finalDelta: deltas.endsWith(answer) && deltas.split("FINISH_" + next).length === 2 };
  } finally {
    peer.close();
  }
}

test("keep steering before the first delta within the original run", () =>
  run(async lab => {
    expect(await deliveryWindow(lab, "beforeDelta")).toEqual({
      parent: "running", shared: true, sameAttempt: true, finalDelta: true,
    });
  }), 30000);

test("keep steering after the first delta within the original run", () =>
  run(async lab => {
    expect(await deliveryWindow(lab, "afterDelta")).toEqual({
      parent: "running", shared: true, sameAttempt: true, finalDelta: true,
    });
  }), 30000);

test("adopt an advanced follow up into the active run", () =>
  run(async lab => {
    expect(await deliveryWindow(lab, "advance")).toEqual({
      parent: "running", shared: true, sameAttempt: true, finalDelta: true,
    });
  }), 30000);

test("start a normal follow up only after the original receipt", () =>
  run(async lab => {
    expect(await deliveryWindow(lab, "followUp")).toEqual({
      parent: "completed", shared: false, sameAttempt: false, finalDelta: true,
    });
  }), 30000);

test("retry a retained failure once and refuse an uncertain result", () =>
  run(async lab => {
    const db = new Ledger(lab.p.db);
    const failed = db.submit({ conversation, request: "first", text: "V5_RETRY" });
    db.failBeforeDispatch();
    db.close();
    await lab.start();
    const peer = await open(lab);
    const params = { conversation, id: failed.id, request: "manual" };
    const accepted = await peer.rpc<{ id: string }>("runs.retry", params);
    await expect(peer.rpc("runs.retry", { ...params, request: "double-click" })).rejects.toThrow("unsafe_retry");
    await peer.wait(accepted.id);
    expect(await peer.rpc("runs.retry", params)).toMatchObject({ id: accepted.id, duplicate: true });
    expect(lab.model.posts).toHaveLength(1);
    const hold = await peer.submit("V5_HOLD81");
    await until(() => lab.model.posts.length === 2);
    const control = await lab.connect();
    await lab.stopRunner(await lab.runnerPid(control));
    await peer.wait(hold.id, "uncertain");
    await expect(peer.rpc("runs.retry", { conversation, id: hold.id, request: "unsafe" })).rejects.toThrow("unsafe_retry");
    expect(lab.model.posts).toHaveLength(2);
    peer.close();
  }), 30000);

test("project edited follow ups and active steering through SDK rich text", () =>
  run(async lab => {
    await lab.start();
    const peer = await open(lab), control = await lab.connect();
    const active = await peer.submit("V5_HOLD609");
    await until(() => lab.model.posts.length === 1);
    const old = photo(27), a = photo(32), b = photo(40);
    async function stage(request: string, bytes: Buffer, index = 0) {
      const part = { ...upload(bytes, conversation, request), index };
      await peer.rpc("attachments.put", part);
      return part.sha256;
    }
    const draft = await add(peer, "pending-media", "撤去", "followUp", [await stage("pending-media", old)]);
    const id = draft.items[0]!.id;
    for (const chip of [{ offset: 0, length: 0, label: "〔图片 #1〕" },
      { offset: 0, length: 0, label: "〔粘贴 #2〕" }, { offset: 1, length: 0, label: "〔图片 #1〕", imageIndex: 0 }]) {
      await expect(peer.rpc("queue.edit", { conversation, request: crypto.randomUUID(), id,
        text: "🐾", chips: [chip] })).rejects.toThrow("attachment_unavailable");
    }
    expect((await list(peer)).items).toEqual(draft.items);
    const chips = [{ offset: 1, length: 0, imageIndex: 1, label: "〔图片 #8〕" },
      { offset: 2, length: 0, imageIndex: 0, label: "〔图片 #7〕" }];
    await peer.rpc("queue.edit", { conversation, request: "revise", id, text: "前中后修订",
      keepImages: [], images: [await stage("revise", b), await stage("revise", a, 1)], chips });
    try {
      await peer.rpc("queue.add", { conversation, request: "now", text: "插话", mode: "steer",
        images: [await stage("now", b)], chips: [{ offset: 1, length: 0, imageIndex: 0, label: "〔图片 #7〕" }] });
      await peer.event("run.changed", f => f.params?.reason === "steer_queued");
      expect(lab.model.posts).toHaveLength(1);
    } finally { lab.model.release("V5_HOLD609"); }
    await peer.wait(active.id);
    await peer.wait(id);
    expect(lab.model.posts).toHaveLength(3);
    const users = rawTurns(lab, conversation);
    expect(users).toHaveLength(3);
    expect(users[1]?.steering).toBe(true);
    expect(users[2]?.steering).toBeUndefined();
    richTurn(users[1]!, lab.model.posts[1]!, "插 话",
      ["插", { type: "image", n: 1, ref: 1, dims: { w: 40, h: 40 } }, " 话"],
      interjection('插<IMG id="1" size="40x40"/> 话'), [b]);
    richTurn(users[2]!, lab.model.posts[2]!, "前 中 后修订",
      ["前", { type: "image", n: 1, ref: 2, dims: { w: 32, h: 32 } }, " 中",
        { type: "image", n: 2, ref: 3, dims: { w: 40, h: 40 } }, " 后修订"],
      '前<IMG id="2" size="32x32"/> 中<IMG id="3" size="40x40"/> 后修订', [a, b]);
    for (const secret of ["撤去", old.toString("base64"), "=> "]) expect(JSON.stringify(lab.model.posts)).not.toContain(secret);
    await control.rpc("runner.release");
    await until(async () => !(await control.status()).runnerPid);
    await peer.rpc("queue.add", { conversation, request: "again", text: "新", mode: "followUp",
      images: [await stage("again", a)], chips: [{ offset: 1, length: 0, imageIndex: 0, label: "〔图片 #9〕" }] });
    await peer.wait((await peer.rpc<{id: string}>("runs.lookup", { request: "again" })).id);
    expect(lab.model.posts).toHaveLength(4);
    richTurn(rawTurns(lab, conversation)[3]!, lab.model.posts[3]!, "新 ",
      ["新", { type: "image", n: 1, ref: 4, dims: { w: 32, h: 32 } }, " "],
      '新<IMG id="4" size="32x32"/> ', [a]);
    peer.close();
  }), 30000);
