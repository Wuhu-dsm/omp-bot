import { configureToolApproval } from "./tool-scenario.ts";
import { expect, test } from "bun:test";
import { Steering, type DeliverySession, type QueueAgent } from "../../omp-adapter/src/delivery.ts";
import { composeTurn, draft, type RichSDK } from "../../omp-adapter/src/rich-input.ts";
import { displayPrompt } from "../../omp-adapter/src/prompt-chips.ts";
import { admission } from "../server/delivery.ts";
import type { PromptChip } from "../protocol.ts";

test("distinguish literal paste markers from tagged text at grapheme boundaries", () => {
  const before = "👩🏾‍🔧〔粘贴 #1〕", paste = "相同\n".repeat(100);
  const text = before + paste + paste + "尾";
  const chips = [0, 1].map(i => ({
    offset: before.length + i * paste.length, length: paste.length, label: "〔粘贴 #1〕",
  }));
  const send = (chips?: PromptChip[]) => admission({ request: "r", conversation: "a", text, chips });
  const accepted = send(chips);
  expect(Buffer.isBuffer(accepted.pending)).toBe(true);
  expect(JSON.parse(accepted.pending.toString())).toEqual({ input: text, chips });
  expect(accepted.digest).not.toBe(send().digest);
  expect(send([chips[0]!]).digest).not.toBe(send([chips[1]!]).digest);
  const a = chips[0]!, b = chips[1]!;
  for (const bad of [[a, a], [b, a], [{ ...b, length: paste.length + 2 }], [{ ...a, offset: 1 }],
    [{ ...a, label: "〔图片 #2〕" }], [{ ...b, imageIndex: 0 }], [{ ...a, length: 0 }]])
    expect(() => send(bad)).toThrow();
});

test("isolate image block keys by submission without trusting names or paths", async () => {
  const key = crypto.randomUUID(), second = crypto.randomUUID();
  const image = { type: "image" as const, mimeType: "image/png", data: "AA==" };
  const chip = (imageIndex: number, imageKey?: string) =>
    ({ label: "〔图片 #1〕", offset: 0, length: 0, imageIndex, imageKey });
  const accepted = (chips: PromptChip[]) => admission({ request: "r", conversation: "c", text: "x", chips }, [image, image]);
  const a = accepted([chip(0, key)]), b = accepted([chip(0, second)]);
  expect(a.digest).not.toBe(b.digest);
  expect(a.digest).not.toBe(accepted([chip(1, key)]).digest);
  expect(JSON.parse(a.pending.toString()).chips).toEqual([chip(0, key)]);
  expect(JSON.parse(accepted([chip(0)]).pending.toString()).chips[0]).not.toHaveProperty("imageKey");
  expect(() => accepted([chip(0, key), chip(1, key)])).toThrow("attachment_unavailable");
  const attempt = { ...chip(0, key), label: "〔粘贴 #1〕", length: 1, imageIndex: undefined };
  expect(() => accepted([attempt])).toThrow("attachment_unavailable");
  expect(() => accepted([chip(2, key)])).toThrow("attachment_unavailable");
  expect(() => accepted([chip(0, "/private/one.png")])).toThrow("attachment_unavailable");

  const source = join(process.env.V5_SDK_ROOT!, "packages/coding-agent/src");
  const atoms = await import(join(source, "atoms/index.ts"));
  const { readImageHeaderDimensions } = await import(join(source, "utils/image-resize.ts"));
  const sdk = { ...atoms, readImageHeaderDimensions } as RichSDK;
  const originals = [12, 16, 20].map(side => ({ ...image, data: photo(side).toString("base64") }));
  const annotated = draft(sdk, "中间", originals, [chip(2), { ...chip(0), offset: 2 }]);
  expect(annotated.images.map(item => originals.indexOf(item))).toEqual([0, 2]);
  expect(annotated.chips?.map(value => value.imageIndex)).toEqual([1, 0]);
  const bound = new atoms.SessionAtomRefs().bindSubmission(annotated.richText, annotated.images);
  expect(bound.imageRefs).toEqual([2, 1]);

  const uri = "session://" + crypto.randomUUID(), title = "当前会话";
  const [range] = atoms.typedRichTextRanges(uri, { mentionHost: { sessionTitle: () => title } });
  const richText = [range!.atom, " 保留空格"];
  const stored = atoms.richTextToPlainCopy(richText);
  expect(stored).toBe(uri + " 保留空格");
  expect(displayPrompt(stored, { richText, ompBotPromptChips: [{ offset: 0, length: uri.length,
    label: "〔引用 #1〕", reference: { kind: "chat", title } }] })).toBe(stored);
});

import { Uploads } from "../server/uploads.ts";
import { maxFrame } from "../channel.ts";
import { photo, upload } from "./photo.ts";

test("guard chunk size offsets digest and request scoped image uploads", () => {
  const bytes = photo(), part = upload(bytes), limit = 128 * 1024;
  const queue = new Uploads();
  const piece = (offset: number, count = limit) =>
    ({ ...part, offset, data: bytes.subarray(offset, offset + count).toString("base64") });
  const push = () => {
    for (let offset = 0; offset < bytes.length; offset += limit) {
      const params = piece(offset);
      const frame = JSON.stringify({ jsonrpc: "2.0", method: "attachments.put", id: 1, params });
      expect(Buffer.byteLength(frame) + 1).toBeLessThanOrEqual(512 * 1024);
      expect(queue.put(params, 1).next).toBe(Math.min(offset + limit, bytes.length));
    }
  };
  expect(maxFrame).toBeLessThanOrEqual(512 * 1024);
  expect(bytes.byteLength).toBeGreaterThan(maxFrame);
  push();
  const take = (conversation = "a", request = "photo", now = 2) => queue.take(conversation, request, [part.sha256], now);
  const accepted = take();
  expect(accepted).toHaveLength(1);
  expect(Buffer.from(accepted[0]!.data, "base64").equals(bytes)).toBe(true);
  const reject = (fn: () => unknown) => expect(fn).toThrow("attachment_unavailable");
  reject(() => take());
  reject(() => queue.put(piece(limit)));
  reject(() => queue.put(piece(0, limit + 1)));
  reject(() => queue.put({ ...piece(0), total: limit - 1 }));
  queue.put(piece(0));
  reject(() => queue.put({ ...piece(0), data: piece(limit).data }));
  queue.put(piece(0), 1);
  reject(() => take());
  for (const invalid of [() => take("b"), () => take("a", "other"), () => take("a", "photo", 120001)]) {
    push();
    reject(invalid);
    reject(() => take());
  }
  reject(() => {
    for (let offset = 0; offset < bytes.length; offset += limit)
      queue.put({ ...piece(offset), sha256: "1".repeat(64) });
  });
});

import { existsSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Ledger } from "../server/ledger.ts";
import { Models } from "../server/models.ts";
import { withPrivateProfile } from "./host.ts";
import { seed } from "./project-pair.ts";

test("project command inventory follows real SDK providers permissions aliases and reload", () =>
  withPrivateProfile(async options => {
    const { p } = options;
    const secret = crypto.randomUUID(), files = {
      "workspace/.omp/prompts/chinese.md": "正文 " + secret,
      "workspace/.omp/commands/example.md": "---\ndescription: " + secret + "\n---\nexpand $1",
      "workspace/.omp/commands/sidefile.md": "---\nside: true\n---\nside $1",
      "workspace/.omp/skills/native-demo/SKILL.md": "---\nname: native-demo\ndescription: 模拟\n---\n" + secret,
    };
    seed(options, { files, steps: [] });
    const ledger = new Ledger(p.db), models = new Models(options, ledger);
    const read = async (source = models) => {
      const { commands } = await source.inspect();
      expect(Array.isArray(commands)).toBe(true);
      expect(JSON.stringify(commands).includes(secret)).toBe(false);
      expect(JSON.stringify(commands).includes(p.root)).toBe(false);
      expect(existsSync(join(p.bot, "runner.instance"))).toBe(false);
      return new Map(commands.map(c => [c.name, c]));
    };
    try {
      const listed = await read();
      expect(listed.get("reload")?.aliases).toContain("refresh");
      expect(listed.get("usage")?.kind).toBe("builtin");
      for (const name of ["modelpreset", "model", "switch", "setup", "settings", "login", "logout"]) {
        expect(listed.get(name)?.kind).toBe("builtin");
        expect(listed.get(name)?.reason).toBeUndefined();
      }
      expect(listed.get("model")?.aliases).toContain("models");
      expect(listed.get("modelpreset")?.subcommands).toEqual([
        { name: "list", argument: false }, { name: "save", argument: true }, { name: "switch", argument: true },
        { name: "clear", argument: false }, { name: "delete", argument: true },
      ]);
      expect(listed.get("quit")?.reason).toBe("unsupported");
      expect(listed.get("chinese")?.kind).toBe("template");
      expect(listed.get("example")?.kind).toBe("file");
      expect(listed.get("sidefile")?.kind).toBe("side");
      expect(listed.get("skill:native-demo")?.kind).toBe("skill");
      const dir = join(p.workspace, ".omp/prompts");
      renameSync(join(dir, "chinese.md"), join(dir, "moved.md"));
      const after = await read();
      expect(after.has("chinese")).toBe(false);
      expect(after.get("moved")?.kind).toBe("template");
      const names = ["moved", "example", "skill:native-demo"];
      const defaults = await read();
      for (const name of names) {
        expect(defaults.get(name)?.name).toBe(name);
        expect(defaults.get(name)?.reason).toBeUndefined();
      }

      const config = join(p.workspace, ".omp/config.yml");
      writeFileSync(config, "tools:\n  approval:\n    read: allow\n", { mode: 0o600 });
      const allowed = await read();
      for (const name of names) expect(allowed.get(name)?.reason).toBeUndefined();
      for (const policy of ["prompt", "deny"]) {
        configureToolApproval(p, { read: policy });
        const restricted = await read();
        for (const name of names) expect(restricted.has(name)).toBe(false);
      }
      configureToolApproval(p, { read: "allow" });
      const restored = await read();
      for (const name of names) expect(restored.get(name)?.reason).toBeUndefined();

      for (const settings of ["approvalMode: always-ask-cached", "restrictedFolders: [.omp/prompts]"]) {
        writeFileSync(config, "tools:\n  " + settings + "\n", { mode: 0o600 });
        const restricted = await read();
        expect(restricted.get("quit")?.kind).toBe("builtin");
        for (const name of names) expect(restricted.has(name)).toBe(false);
      }
      const reopened = new Models(options, ledger);
      try {
        expect(await read(reopened)).toEqual(await read());
      } finally { reopened.stop(true); }
    } finally { ledger.close(); }
  }), 30000);

import { Delivery } from "../server/delivery.ts";

test("replay accepted image edits once and fence a claimed queue entry across restart", () =>
  withPrivateProfile(async ({ p }) => {
    let ledger = new Ledger(p.db);
    try {
      for (const eager of [false, true]) {
        const conversation = crypto.randomUUID(), image = photo(16);
        ledger.submit({ conversation, request: crypto.randomUUID(), text: "main" });
        const worker = crypto.randomUUID(), owner = ledger.claim(worker)!;
        expect(ledger.authorize(owner, { sdk: conversation, file: conversation + ".jsonl" })).toBe(true);
        const images = [{ type: "image" as const, mimeType: "image/png", data: image.toString("base64") }];
        const queued = { conversation, mode: "followUp" as const, text: "same",
          chips: [{ offset: 2, length: 0, label: "〔图片 #1〕", imageIndex: 0, imageKey: crypto.randomUUID() }] };
        const first = ledger.submit({ ...queued, request: crypto.randomUUID() }, undefined, images);
        const other = ledger.submit({ ...queued, request: crypto.randomUUID() }, undefined, images);
        const change = { conversation, id: first.id, request: crypto.randomUUID(),
          keepImages: [0], chips: queued.chips, text: "edited" };
        new Delivery(ledger).edit(change);
        ledger.close();
        ledger = new Ledger(p.db);
        const queue = new Delivery(ledger);
        queue.edit(change);
        expect(() => queue.edit({ ...change, text: "conflict" })).toThrow("request_conflict");
        const latest = { ...change, text: "saved", request: crypto.randomUUID() };
        queue.edit(latest); queue.edit(latest); queue.edit(change);
        expect(queue.list(conversation).items.map(it => [it.id, it.text])).toEqual([[first.id, "saved"], [other.id, "same"]]);
        const target = { conversation, id: first.id };
        queue.remove(other);
        expect(ledger.get(other.id)!.input).toBeNull();
        if (eager) queue.advance(target);
        else expect(ledger.finish(owner, { state: "completed", receipt: "one" })).toBe(true);
        const delivery = (eager ? queue.claim(target, worker) : ledger.claim(worker))!;
        expect(delivery.replaced).toEqual([["image"], ["image"]]);
        expect(delivery.input).toBe("saved");
        expect(delivery.images).toEqual(images);
        expect(() => queue.edit(latest)).toThrow("not_found");
        expect(() => queue.remove(target)).toThrow("not_found");
        expect(ledger.claim(worker)).toBeNull();
        const key = eager ? owner : delivery;
        expect(ledger.finish(key, { state: "completed", receipt: "two", joined: eager ? [first.id] : [] })).toBe(true);
        expect(ledger.get(first.id)).toMatchObject({ state: "completed", receipt: "two", input: null });
        expect(ledger.finish(owner, { state: "failed" })).toBe(false);
      }
    } finally { ledger.close(); }
  }));

test("isolate same millisecond failures retries and stale outcomes by run attempt", () =>
  withPrivateProfile(async ({ p }) => {
    const now = Date.now;
    Date.now = () => 1700000000000;
    let ledger = new Ledger(p.db);
    try {
      const conversation = "same", job = { conversation, request: crypto.randomUUID(), text: "one" };
      const failed = ledger.submit(job);
      const first = ledger.claim("worker-a")!;
      expect(ledger.finish(first, { state: "failed" })).toBe(true);
      const intent = { id: failed.id, request: crypto.randomUUID(), conversation };
      const retry = new Delivery(ledger).retry(intent);
      expect(retry.id).not.toBe(failed.id);
      ledger.close();
      ledger = new Ledger(p.db);
      const delivery = new Delivery(ledger), second = ledger.claim("worker-b")!;
      expect(second.id).toBe(retry.id);
      expect(second.attempt).not.toBe(first.attempt);
      expect(delivery.retry(intent)).toMatchObject({ id: retry.id, duplicate: true });
      expect(() => delivery.retry({ ...intent, request: crypto.randomUUID() })).toThrow("unsafe_retry");
      const next = ledger.submit({ ...job, request: crypto.randomUUID() });
      expect(ledger.finish(first, { state: "completed", receipt: "late" })).toBe(false);
      expect(ledger.finish({ ...second, attempt: first.attempt }, { state: "cancelled" })).toBe(false);
      expect(ledger.claim("worker-b")).toBeNull();
      expect(ledger.finish(second, { state: "uncertain" })).toBe(true);
      expect(() => delivery.retry({ ...intent, id: retry.id, request: crypto.randomUUID() })).toThrow("unsafe_retry");
      expect(ledger.claim("worker-b")).toBeNull();
      ledger.cancel(next.id);
      expect(ledger.get(next.id)).toMatchObject({ state: "cancelled", input: null });
      expect(() => delivery.retry({ ...intent, id: next.id, request: crypto.randomUUID() })).toThrow("unsafe_retry");
      expect(ledger.get(retry.id)).toMatchObject({ state: "uncertain" });
    } finally { Date.now = now; ledger.close(); }
  }));

import { Predictions } from "../server/completion.ts";
import { until } from "./fixture.ts";

test("consume only the latest prediction ticket for its owner", () =>
  withPrivateProfile(async options => {
    const broker = new Predictions(options), a = {}, b = {};
    const ask = (owner: object) => broker.complete(owner, { before: "", prefix: "" }, "建议");
    const accept = (owner: object, ticket: string, accepted = true) => broker.feedback(owner, { ticket, accepted });
    const first = await ask(a), second = await ask(a), other = await ask(b);
    expect(first.suffix).toBe("建议");
    expect(new Set([first.ticket, second.ticket, other.ticket]).size).toBe(3);
    expect(await accept(a, first.ticket!)).toEqual({ saved: false });
    expect(await accept(b, second.ticket!)).toEqual({ saved: false });
    expect(await accept(a, second.ticket!, false)).toEqual({ saved: true });
    expect(await accept(a, second.ticket!)).toEqual({ saved: false });
    broker.release(b);
    expect(await accept(b, other.ticket!)).toEqual({ saved: false });
    const pending = Promise.withResolvers<string>();
    const late = broker.complete(a, { before: "", prefix: "" }, pending.promise);
    const chosen = await ask(a);
    pending.resolve("迟到");
    expect(await late).toEqual({});
    expect(await accept(a, chosen.ticket!)).toEqual({ saved: true });
    expect(await accept(a, chosen.ticket!, false)).toEqual({ saved: false });
    broker.release(a);
    const pid = join(options.p.agent, "prediction", "worker.pid");
    expect(existsSync(pid)).toBe(false);
    const query = { before: "Thank ", prefix: "yo" };
    try {
      expect((await broker.complete(a, query)).suffix).toBe("u");
      expect(existsSync(pid)).toBe(true);
      broker.release(a);
      const waiting = broker.complete(b, query);
      broker.release(b);
      await expect(waiting).rejects.toThrow("disconnected");
      expect(existsSync(pid)).toBe(false);
      expect((await broker.complete(a, query)).suffix).toBe("u");
      broker.release(a);
    } finally {
      broker.stop(true);
      await until(() => !existsSync(pid), 5000, "local prediction stopped");
    }
  }));

import { compileDesktop, desktop } from "./desktop.ts";
test("keep document and tool preview identities distinct with equal labels", async () => {
  await compileDesktop();
  await withPrivateProfile(async ({ p }) => {
    expect(await desktop(p.root, "input-document-policy")).toEqual({
      checks: Array(12).fill(true), lines: ["2 行文本", "3 行文本"],
      text: "甲\r\n乙\n甲\r乙\u2028丙", expired: true,
    });
  });
}, 240000);

async function identicalSteeringEvidence() {
  const { SessionAtomRefs } = await import(join(process.env.V5_SDK_ROOT!, "packages/coding-agent/src/atoms/session-refs.ts"));
  const sdk = { SessionAtomRefs, richTextToLlmText: (parts: string[]) => parts.join(""),
    containsSecretPlaceholder: () => false, isContinueShortcut: () => false, parseFileSlashInvocation: () => undefined,
    parseSkillInvocation: () => undefined } as unknown as RichSDK;
  const text = "请检查相同内容";
  const message = () => ({ role: "user", timestamp: 1700000000000, steering: true as const, content: [{ type: "text", text }] });
  for (const fault of ["none", "hook", "end", "store", "duplicate end", "duplicate id"]) {
    const a = message(), b = message(), copy = message();
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    const queue = [a, b];
    let before!: Parameters<QueueAgent["addBeforeModelCallHook"]>[0];
    const session: Pick<DeliverySession, "isStreaming" | "steer" | "getQueuedMessages"> & {
      agent: Pick<QueueAgent, "addBeforeModelCallHook">;
    } = {
      isStreaming: true,
      agent: { addBeforeModelCallHook(hook) { before = hook; return () => {}; } },
      async steer(input, _, options) {
        expect(input).toBe(text);
        options.onPromptQueued([queue.shift()!]);
      },
      getQueuedMessages: () => ({ steering: [], followUp: [], liveSteered: 0 }),
    };
    const steering = new Steering(session as DeliverySession, composeTurn(sdk, { getBranch: () => [] }), sdk, { cwd: "", agent: "", read: true, admitImages: () => true });
    expect(await steering.join("one", text)).toBe(true);
    expect(await steering.join("two", text)).toBe(true);
    expect(await steering.join("two", text)).toBe(false);
    steering.end(a);
    before(undefined, { messages: [a] });
    expect(steering.consume()).toBe(true);
    steering.end(fault === "end" ? copy : b);
    if (fault === "duplicate end") steering.end(b);
    const context = { messages: [a, fault === "hook" ? copy : b] };
    before(undefined, context);
    expect(steering.consume(), fault).toBe(fault !== "hook");
    before(undefined, context);
    expect(steering.consume(), fault).toBe(false);
    await steering.close();
    const confirm = () => steering.confirmed([
      { id: "entry-a", message: a },
      { id: fault === "duplicate id" ? "entry-a" : "entry-b", message: fault === "store" ? copy : b },
    ]);
    if (fault === "none") expect(confirm()).toEqual({ joined: ["one", "two"] });
    else expect(confirm, fault).toThrow("unconfirmed_steer");
  }
}

test("retain consumed steering decisions only for the original attempt", () =>
  withPrivateProfile(async ({ p }) => {
    await identicalSteeringEvidence();
    let ledger = new Ledger(p.db);
    const text = "/cancel-review same";
    const bind = () => {
      const conversation = crypto.randomUUID(), worker = crypto.randomUUID();
      const issue = (mode?: "steer") => ledger.submit({ conversation, request: crypto.randomUUID(), text, mode });
      const original = issue(), owner = ledger.claim(worker)!;
      expect(owner.id).toBe(original.id);
      expect(ledger.authorize(owner, { sdk: conversation, file: conversation + ".jsonl" })).toBe(true);
      const claim = () => {
        const child = issue("steer");
        const held = new Delivery(ledger).claim(child, worker)!;
        expect(held.parent).toEqual({ id: owner.id, attempt: owner.attempt });
        return child.id;
      };
      return { owner, first: claim(), second: claim() };
    };
    try {
      for (const restart of [false, true]) {
        const conversation = crypto.randomUUID(), worker = crypto.randomUUID();
        const issue = (mode?: "steer" | "followUp") =>
          ledger.submit({ conversation, request: crypto.randomUUID(), text, mode });
        issue();
        const owner = ledger.claim(worker)!;
        expect(ledger.authorize(owner, { sdk: conversation, file: conversation + ".jsonl" })).toBe(true);
        const earlier = issue("followUp"), later = [issue("steer"), issue("steer")];
        for (const steer of later) {
          expect(steer.seq).toBeGreaterThan(earlier.seq);
          expect(new Delivery(ledger).claim(steer, worker)!.parent?.attempt).toBe(owner.attempt);
        }
        if (restart) {
          ledger.close();
          ledger = new Ledger(p.db);
          ledger.lost(ledger.get(owner.id)!, { state: "completed", receipt: "only-owner" });
        } else expect(ledger.finish(owner, { state: "cancelled" })).toBe(true);
        expect(ledger.hasWork()).toBe(false);
        expect(ledger.failBeforeDispatch()).toEqual([]);
        const other = ledger.submit({ conversation: crypto.randomUUID(), request: crypto.randomUUID(), text });
        const independent = ledger.claim(worker)!;
        expect(independent.id).toBe(other.id);
        expect(ledger.finish(independent, { state: "completed", receipt: "other" })).toBe(true);
        for (const { id } of later) {
          expect(ledger.get(earlier.id)).toMatchObject({ state: "queued", worker: null, attempt: null });
          expect(ledger.claim(worker)).toBeNull();
          const task = ledger.get(id)!;
          expect(task.state).toBe("uncertain");
          ledger.resolve({ id, token: crypto.randomUUID(), request: crypto.randomUUID(),
            action: restart ? "confirm" : "abandon" }, task.attempt!, "");
        }
        const resumed = ledger.claim(worker)!;
        expect(resumed.id).toBe(earlier.id);
        expect(ledger.finish(resumed, { state: "completed", receipt: "released" })).toBe(true);
        expect(ledger.claim(worker)).toBeNull();
      }
      for (const outcome of ["rejected", "duplicate", "both", "joined", "lost"]) {
        const { owner, first, second } = bind();
        const result = { state: "completed" as const, receipt: "owner",
          rejected: outcome === "duplicate" ? [first, first] : [first],
          consumed: outcome === "both" ? [first] : [],
          joined: outcome === "lost" ? undefined : outcome === "joined" ? [first, second] : [second] };
        expect(ledger.finish(owner, result)).toBe(true);
        const original = ledger.get(first)!;
        expect(original.input).toBe(text);
        expect(original.receipt).toBeNull();
        const stored = ledger.db.query<{ expiry: number | null }, [string]>(
          "SELECT inputExpiresAt AS expiry FROM runs WHERE id=?").get(first)!;
        if (outcome === "rejected") {
          expect(original).toMatchObject({ state: "failed", reason: "input_unavailable" });
          expect(stored.expiry).toBeGreaterThan(Date.now());
        } else {
          expect(original.state).toBe("uncertain");
          expect(stored.expiry).toBeNull();
        }
        expect(ledger.get(second)?.state).toBe(outcome === "lost" ? "uncertain" : "completed");
        expect(ledger.claim("next")).toBeNull();
      }
      for (const end of ["success", "failed", "contradiction", "restart"]) {
        const a = bind(), b = bind();
        const outcome = {
          state: "completed" as const, receipt: "a", consumed: [a.first, b.first], joined: [a.second],
        };
        expect(ledger.finish({ id: a.owner.id, attempt: b.owner.attempt }, outcome)).toBe(false);
        expect(ledger.get(a.first)?.state).toBe("queued");
        if (end === "restart") {
          ledger.close();
          ledger = new Ledger(p.db);
          ledger.lost(ledger.get(a.owner.id)!, { state: "completed", receipt: "a" });
        } else if (end === "failed") {
          expect(ledger.finish(a.owner, { state: "failed" })).toBe(true);
        } else {
          if (end === "contradiction") outcome.joined.push(a.first);
          expect(ledger.finish(a.owner, outcome)).toBe(true);
        }
        expect(ledger.finish(a.owner, outcome)).toBe(false);
        const lost = { state: "uncertain", receipt: null, input: text };
        expect(ledger.get(a.first)).toMatchObject(end === "success"
          ? { state: "cancelled", receipt: null, input: null } : lost);
        expect(ledger.get(a.second)).toMatchObject(end === "restart" || end === "failed"
          ? lost : { state: "completed", receipt: "a", input: null });
        expect(ledger.get(b.first)).toMatchObject({ state: "queued", worker: b.owner.attempt });
        expect(ledger.finish(b.owner, {
          state: "completed", receipt: "b", joined: [b.first], consumed: [b.second],
        })).toBe(true);
        expect(ledger.get(b.first)).toMatchObject({ state: "completed", receipt: "b", input: null });
        expect(ledger.get(b.second)).toMatchObject({ state: "cancelled", receipt: null, input: null });
        expect(ledger.claim("next")).toBeNull();
      }
    } finally { ledger.close(); }
  }));
