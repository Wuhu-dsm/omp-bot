import { expect } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alive, run, until } from "./fixture.ts";
import { attach, heldReply, instance, launch, preloadSdk, streamReply, withPrivateProfile, seedCredentials } from "./host.ts";
import { photo, upload } from "./photo.ts";
import { nonce, rows, startProject, toolScenario } from "./tool-scenario.ts";
import { windowCase } from "./shell.ts";

type List = { items: { id: string; text: string; images: number; mode: string }[] };

async function observeQueueSummary(root: string, conversation: string, id: string, state: "completed" | "failed",
                                   release: () => void) {
  writeFileSync(join(root, "input.json"), JSON.stringify([conversation, id, state]));
  const live = windowCase("input-queue-summary-live", root);
  try {
    await Promise.race([
      until(() => existsSync(join(root, "queue-summary-observing")), 15000, "live sidebar attached"),
      live.then(() => { throw Error("sidebar exited before the response was released"); }),
    ]);
  } finally { release(); }
  return live;
}

export async function restartImageQueue() {
  let delivered = 0;
  const host = Promise.withResolvers<void>(), child = Promise.withResolvers<void>();
  const conversation = "a", text = nonce(), revision = nonce(), fresh = nonce();
  const main = nonce(), image = photo(27);
  try {
    await toolScenario((_, index) => index < 2 ? heldReply(nonce() + " ", nonce(), () =>
      (index === 0 ? host : child).promise) : streamReply(nonce()), async ({ options, p, peer, posts, faultPid }) => {
      peer.close();
      const open = (name = conversation) => attach(options, name, ["desktop", "queue", "models"]);
      const original = await open();
      const owner = await original.submit(main);
      await until(() => posts.length === 1);
      const request = nonce(), part = upload(image, conversation, request);
      const chips = [{ label: "〔图片 #1〕", offset: 2, length: 0, imageKey: crypto.randomUUID(), imageIndex: 0 }];
      await original.rpc("attachments.put", part);
      const added = await original.rpc<List>("queue.add", { conversation, request, mode: "followUp", text, images: [part.sha256], chips });
      const pair = await original.rpc<List>("queue.add", { conversation, request: nonce(), mode: "followUp", text });
      const id = added.items[0]!.id, other = pair.items[1]!.id;
      expect(id).not.toBe(other);
      original.close();
      const writer = await open();
      expect(await writer.rpc("queue.list", { conversation })).toEqual(pair);
      expect(await writer.rpc("runs.lookup", { request })).toMatchObject({ id });
      const change = { conversation, id, keepImages: [0], chips, text: nonce(), request: nonce() };
      const edited = await writer.rpc<List>("queue.edit", change);
      expect(edited.items[0]!.id).toBe(id);
      expect(edited.items[1]!.id).toBe(other);
      expect(await writer.rpc("queue.edit", change)).toEqual(edited);
      await expect(writer.rpc("queue.edit", { ...change, text: "duplicate" })).rejects.toThrow("request_conflict");
      const saved = await writer.rpc<List>("queue.edit", { ...change, request: nonce(), text: revision });
      expect(saved.items.map(q => q.text)).toEqual([revision, text]);
      expect(await writer.rpc("queue.edit", change)).toEqual(saved);
      await writer.rpc("queue.remove", { conversation, id: other });
      expect((await writer.get(other)).state).toBe("cancelled");
      expect(posts).toHaveLength(1);
      writer.close();
      host.resolve();
      await until(() => existsSync(join(p.root, "barrier")), 15000, "commit before pending message");
      if (faultPid === undefined) throw Error("missing isolated service PID");
      process.kill(faultPid, "SIGKILL");
      await until(() => !alive(faultPid), 6000, "fault service shutdown");
      await startProject(options);
      const recovered = await open();
      const observer = await attach(options);
      try {
        await until(() => posts.length === 2, 15000, "pending message resumed");
        expect((await recovered.get(owner.id)).state).toBe("completed");
        expect((await recovered.get(id)).state).toBe("running");
        expect((await recovered.rpc<List>("queue.list", { conversation })).items).toEqual([]);
        await expect(recovered.rpc("queue.edit", change)).rejects.toThrow("not_found");
        await expect(recovered.rpc("queue.remove", { conversation, id })).rejects.toThrow("not_found");
        expect(await observeQueueSummary(p.root, conversation, other, "completed", child.resolve)).toEqual({ state: "已完成" });
        await recovered.wait(id);
        const notification = await observer.event("run.changed", f => f.params?.id === id && f.params.state === "completed");
        expect(notification.params?.sessionSummary).toEqual({ id: other, state: "completed" });
        const blocks = posts[1]!.messages.at(-1)!.content;
        expect(blocks.some(b => b.text === revision.slice(0, 2) + '<IMG id="3" size="27x27"/> ' + revision.slice(2))).toBe(true);
        expect(JSON.stringify(blocks).includes(part.data)).toBe(true);
        const journal = rows(p);
        expect(journal.filter(e => e.message?.role === "user")).toHaveLength(2);
        expect(journal.filter(e => e.customType === "omp-bot.v5.completed").map(row => row.data?.id)).toEqual([owner.id, id]);
        expect(JSON.stringify(journal).includes(change.text)).toBe(false);
        const index = await recovered.rpc<{ items: { id: string; state: string; summaryState?: string }[] }>("sessions.page");
        expect(index.items).toHaveLength(1);
        expect(index.items[0]).toMatchObject({ id: other, state: "cancelled", summaryState: "completed" });
        expect(await windowCase("input-queue-summary", p.root)).toEqual({ state: "已完成" });
        const next = await open("b");
        try {
          const file = upload(image, "b", nonce());
          await next.rpc("attachments.put", file);
          const second = await next.rpc<{id:string}>("runs.submit", {
            conversation: "b", request: file.request, text: fresh, images: [file.sha256], chips,
          });
          await next.wait(second.id);
          delivered = posts.length;
          expect(posts[2]!.messages.at(-1)!.content.some(b =>
            b.text === fresh.slice(0, 2) + '<IMG id="1" size="27x27"/> ' + fresh.slice(2))).toBe(true);
        } finally { next.close(); }
      } finally { observer.close(); recovered.close(); }
    }, {
      fault: "afterFinish", prepare(p) { writeFileSync(join(p.agent, "config.yml"), "images:\n  noAutoResize: true\n"); },
    });
  } finally { host.resolve(); child.resolve(); }
  return delivered;
}

export async function cancelPending() {
  // Hold the SDK credential store open before the execution Runner submits input.
  const key = crypto.randomUUID(), accepted = nonce(), abandoned = nonce();
  const posts: string[] = [];
  const local = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    posts.push(await req.text());
    return streamReply(nonce());
  } });
  try {
    await withPrivateProfile(async options => {
      const { p } = options;
      const hold = join(p.root, "credential-open");
      const storage = join(options.sdkRoot, "packages/ai/src/auth/sqlite-credential-store.ts");
      const sdkRoot = preloadSdk(options, `
        import { existsSync, writeFileSync } from "node:fs";
        import { SqliteAuthCredentialStore } from ${JSON.stringify(storage)};
        if (process.argv[1]?.endsWith("/runner/main.ts") && process.argv.length === 2) {
          const open = SqliteAuthCredentialStore.open;
          SqliteAuthCredentialStore.open = async function (...args) {
            SqliteAuthCredentialStore.open = open;
            const marker = ${JSON.stringify(hold)};
            writeFileSync(marker, "");
            const deadline = AbortSignal.timeout(12000);
            while (existsSync(marker)) {
              deadline.throwIfAborted();
              await Bun.sleep(10);
            }
            return open.apply(this, args);
          };
        }
        const send = globalThis.fetch;
        globalThis.fetch = (input, init) => {
          const request = new Request(input, init);
          if (request.url !== "https://api.kimi.com/coding/v1/messages" || request.method !== "POST")
            throw Error("unexpected SDK request");
          return send(${JSON.stringify(String(local.url))}, { method: "POST", body: request.body, signal: request.signal });
        };
      `);
      await seedCredentials(options, [{ provider: "kimi-code", key }]);
      expect(await launch({ ...options, port: 0, sdkRoot }).exited).toBe(0);
      const client = await attach(options, "a");
      try {
        const pending = await client.submit(abandoned);
        await until(() => existsSync(hold), 12000, "SDK credential store open");
        expect(posts).toHaveLength(0);
        expect(await client.rpc("runs.cancel", { id: pending.id })).toMatchObject({ state: "cancelling" });
        unlinkSync(hold);
        await client.wait(pending.id, "cancelled");
        expect(posts).toHaveLength(0);
        expect((await client.page()).items).toEqual([]);
        const replacement = await client.submit(accepted);
        await client.wait(replacement.id);
        expect(posts).toHaveLength(1);
        expect(posts[0]!.includes(accepted)).toBe(true);
        expect(posts[0]!.includes(abandoned) || posts[0]!.includes(key)).toBe(false);
        expect((await client.page()).items.map(row => row.role)).toEqual(["user", "assistant"]);
        expect(alive(instance(options, "runner").pid)).toBe(true);
      } finally {
        if (existsSync(hold)) unlinkSync(hold);
        client.close();
      }
    });
  } finally { local.stop(true); }
}

import { callTools, command } from "./tool-scenario.ts";
import { interjection } from "./rich-input.ts";
import { projectHost, rateLimit } from "./project-host.ts";
import { readEntries } from "./input-tui.ts";
import { history } from "./transcript.ts";

async function thinkingFrames(marker: string, held: PromiseWithResolvers<void>, started: PromiseWithResolvers<void>) {
  const answer = await streamReply(nonce()).text();
  const [head, ...tail] = answer.split("\n\n");
  const frames = [
    { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: marker } },
    { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: nonce() } },
    { type: "content_block_stop", index: 0 },
  ].map(row => "event: " + row.type + "\ndata: " + JSON.stringify(row) + "\n\n");
  const text = tail.join("\n\n").replaceAll('"index":0', '"index":1');
  const body = new ReadableStream({
    async start(sink) {
      const encode = (value: string) => sink.enqueue(new TextEncoder().encode(value));
      encode(head! + "\n\n" + frames.slice(0, 2).join(""));
      started.resolve();
      await held.promise;
      encode(frames.slice(2).join("") + text);
      sink.close();
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

export async function projectSteering(phase: "reasoning" | "approval") {
  const main = nonce(), suggestion = nonce(), answer = nonce(), hidden = nonce(), call = command("bash", { command: "/bin/pwd" });
  const started = Promise.withResolvers<void>(), held = Promise.withResolvers<void>(), responding = Promise.withResolvers<void>();
  try {
    await toolScenario((_, i) => {
      if (i === 0) return phase === "approval" ? callTools(call) : thinkingFrames(hidden, held, started);
      return heldReply(answer, " done", () => responding.promise);
    }, async ({ options, p, peer, posts }) => {
      peer.close();
      const active = await attach(options, "a", ["desktop", "tools", "queue", "models", "richReply"]);
      try {
        const owner = await active.submit(main);
        const pending = phase === "approval" ?
          await active.event("approval.request", f => f.params?.toolCallId === call.id) : undefined;
        if (pending) {
          await active.event("tool.changed", f => f.params?.toolCallId === call.id && f.params?.state === "running");
          expect((await active.get(owner.id)).state).toBe("waiting");
        } else {
          await started.promise;
          expect((await active.get(owner.id)).state).toBe("running");
          expect(active.frames.some(f => f.method === "message.delta")).toBe(false);
        }
        const request = nonce();
        const queued = await active.rpc<List>("queue.add", { conversation: "a", request, text: suggestion, mode: "steer" });
        expect(queued.items).toHaveLength(0);
        const child = await active.rpc<{id:string}>("runs.lookup", { request });
        await active.event("run.changed", f => f.params?.id === child.id && f.params?.reason === "steer_queued");
        expect(posts).toHaveLength(1);
        if (pending) {
          active.answer(pending.id, "deny");
          await active.event("approval.closed", f => f.params?.token === pending.id);
        } else held.resolve();
        await until(() => posts.length === 2, 16000, "continuation of project steering");
        expect((await active.get(owner.id)).state).toBe("running");
        const tail = posts[1]!.messages.at(-1)!.content;
        expect(tail.some(block => block.text === interjection(suggestion))).toBe(true);
        if (pending) {
          const record = posts[1]!.messages.flatMap(m => m.content).filter(block => block.type === "tool_result");
          expect(record).toHaveLength(1);
          expect(record[0]!.tool_use_id).toBe(call.id);
          expect(record[0]!.is_error).toBe(true);
        }
        responding.resolve();
        await active.wait(owner.id);
        await active.wait(child.id);
        const journal = rows(p);
        expect(journal.filter(row => row.customType === "omp-bot.v5.completed").map(row => row.data?.id)).toEqual([owner.id]);
        expect(journal.filter(row => row.message?.role === "user").map(row => row.message?.content[0]?.text)).toEqual([main, suggestion]);
        expect(posts).toHaveLength(2);
        expect(JSON.stringify(active.frames).includes(hidden)).toBe(false);
        if (phase === "reasoning") expect(JSON.stringify(journal).includes(hidden)).toBe(true);
      } finally {
        held.resolve();
        responding.resolve();
        const card = active.frames.find(f => f.method === "approval.request");
        if (card && !active.frames.some(f => f.method === "approval.closed")) active.answer(card.id, "deny");
        active.close();
      }
    });
  } finally { held.resolve(); responding.resolve(); }
}

// The steer has a greater sequence number but belongs to the original turn.
// Cancelling that turn or recovering only its receipt leaves the steer unconfirmed.
export function frozenFollowUp(offline: boolean) {
  return run(async lab => {
    await lab.start(offline ? "beforeFinish" : undefined);
    const edit = (name: string) => attach(lab.options, name, ["desktop", "queue"]);
    let client = await edit("a");
    const head = "V5_HOLD841", text = "V5_HOLD842", input = "V5_STEER843";
    try {
      const owner = await client.submit(head);
      await client.event("message.delta", f => f.params?.id === owner.id);
      const enqueue = async (value: string, mode: "followUp" | "steer") => {
        const request = nonce();
        await client.rpc("queue.add", { conversation: "a", request, text: value, mode });
        return client.rpc<{ id: string; seq: number }>("runs.lookup", { request });
      };
      const earlier = await enqueue(text, "followUp"), later = await enqueue(input, "steer");
      expect(earlier.seq).toBeLessThan(later.seq);
      await client.event("run.changed", f => f.params?.id === later.id && f.params.reason === "steer_queued");
      const withdrawn = await enqueue(nonce(), "followUp");
      await client.rpc("queue.remove", { conversation: "a", id: withdrawn.id });
      expect(lab.model.posts).toHaveLength(1);
      if (offline) {
        const runner = await lab.runnerPid(await lab.connect());
        lab.model.release(head);
        await until(() => existsSync(lab.barrier), 12000, "after SDK receipt, before ledger settlement");
        expect(lab.model.posts).toHaveLength(2);
        expect(JSON.stringify(lab.model.posts[1]!.messages.at(-1))).toContain(input);
        await lab.stopServer();
        await lab.stopRunner(runner);
        client.close();
        await lab.start();
        client = await edit("a");
        await client.wait(owner.id);
        expect(lab.sql<{ receipt: string }>("SELECT receipt FROM runs WHERE seq=1")[0]?.receipt).toBeTruthy();
      } else {
        await client.rpc("runs.cancel", { id: owner.id });
        await client.wait(owner.id, "cancelled");
      }
      await client.wait(later.id, "uncertain");
      const list = await client.rpc<{ items: { id: string; state: string; summaryState?: string }[] }>("sessions.page");
      expect(list.items[0]).toMatchObject({ id: withdrawn.id, state: "cancelled", summaryState: "uncertain" });
      const other = await edit("b");
      try {
        await other.wait((await other.submit("V5_OTHER844", "b")).id);
      } finally { other.close(); }
      // A complete peer conversation proves the scheduler has been able to run.
      expect(await client.get(earlier.id)).toMatchObject({ state: "queued" });
      expect((await client.rpc<List>("queue.list", { conversation: "a" })).items.map(i => i.id)).toEqual([earlier.id]);
      expect(lab.sql("SELECT state,worker,attempt FROM runs WHERE seq=2")).toEqual([
        { state: "queued", worker: null, attempt: null },
      ]);
      expect(lab.model.posts).toHaveLength(offline ? 3 : 2);
      expect(JSON.stringify(lab.model.posts)).not.toContain(text);
      expect(JSON.stringify(lab.model.posts.at(-1)!.messages.at(-1))).toContain("V5_OTHER844");
      const review = await client.rpc<{ input: string; token: string }>("runs.review", { id: later.id });
      expect(review.input).toBe(input);
      await client.rpc("runs.resolve", { id: later.id, token: review.token, request: nonce(),
        action: offline ? "confirm" : "abandon" });
      await client.wait(later.id, offline ? "resolved" : "cancelled");
      await client.event("message.delta", f => f.params?.id === earlier.id);
      expect(JSON.stringify(lab.model.posts.at(-1)!.messages.at(-1))).toContain(text);
      lab.model.release(text);
      await client.wait(earlier.id);
      expect(lab.model.posts).toHaveLength(offline ? 4 : 3);
      const user = (await client.page()).items.filter(row => row.role === "user").map(row => row.text);
      expect(user.filter(value => value === text)).toHaveLength(1);
      expect(user.filter(value => value === input)).toHaveLength(offline ? 1 : 0);
    } finally {
      client.close();
      lab.model.release(head);
      lab.model.release(text);
    }
  });
}

export async function identicalSteering() {
  const release = Promise.withResolvers<void>(), refuse = Promise.withResolvers<void>();
  const conversation = "a", main = nonce(), text = nonce(), continuation = nonce(), withdrawnText = nonce();
  await projectHost({ async answer(_, index) {
    if (index === 0) return heldReply(nonce(), " done", () => release.promise);
    if (index < 3) return streamReply(nonce());
    await refuse.promise;
    return rateLimit();
  } }, async ({ p, peer, posts, restart }) => {
      const db = new Database(p.db, { readonly: true });
      type Run = { id: string; state: string; attempt: string | null; worker: string | null; receipt: string | null };
      const runs = () => db.query<Run, []>("SELECT id,state,attempt,worker,receipt FROM runs ORDER BY seq").all();
      try {
        const parent = await peer.submit(main);
        await peer.event("message.delta", f => f.params?.id === parent.id);
        const queuedAfter = await peer.rpc<List>("queue.add", { conversation, request: nonce(),
          text: continuation, mode: "followUp" });
        const following = queuedAfter.items[0]!.id;
        const ids = [parent.id];
        for (const request of [nonce(), nonce()]) {
          const queued = await peer.rpc<List>("queue.add", { conversation, request, text, mode: "steer" });
          expect(queued.items.map(item => item.id)).toEqual([following]);
          const { id } = await peer.rpc<{ id: string }>("runs.lookup", { request });
          expect(ids).not.toContain(id);
          ids.push(id);
          await peer.event("run.changed", f => f.params?.id === id && f.params.reason === "steer_queued");
        }
        const drafts = await peer.rpc<List>("queue.add", { conversation, request: nonce(),
          text: withdrawnText, mode: "followUp" });
        const withdrawn = drafts.items.find(item => item.text === withdrawnText)!;
        await peer.rpc("queue.remove", { conversation, id: withdrawn.id });
        const pending = runs().filter(row => ids.includes(row.id)), attempt = pending[0]!.attempt;
        expect(pending.map(r => r.id)).toEqual(ids);
        expect(attempt).toBeTruthy();
        expect(pending[0]!.state).toBe("running");
        expect(pending.slice(1).map(r => r.worker)).toEqual([attempt, attempt]);
        expect(posts).toHaveLength(1);
        release.resolve();
        for (const id of ids) await peer.wait(id);
        const done = runs().filter(row => ids.includes(row.id)), receipt = done[0]!.receipt;
        expect(receipt).toBeTruthy();
        expect(done.map(r => [r.id, r.receipt, r.id === parent.id ? r.attempt : r.worker]))
          .toEqual(ids.map(id => [id, receipt, attempt]));
        const sent = posts.slice(0, 3).map(post => post.messages.filter(m => m.role === "user")
          .map(m => m.content.map(block => block.text)));
        // The project SDK prefixes the first turn with the current date and workspace.
        const initial = sent[0]![0]!, wrapped = interjection(text);
        expect(initial.at(-1)).toBe(main);
        expect(initial).not.toContain(wrapped);
        expect(sent).toEqual([[initial], [initial, [wrapped]], [initial, [wrapped], [wrapped]]]);
        await until(() => posts.length >= 4, 15000, "separate follow-up after joined steers");
        expect(posts[3]!.messages.at(-1)?.content.some(block => block.text === continuation)).toBe(true);
        expect((await peer.get(following)).state).toBe("running");
        const [live, failed] = await Promise.all([
          observeQueueSummary(p.root, conversation, withdrawn.id, "failed", refuse.resolve),
          peer.wait(following, "failed"),
        ]);
        expect(live).toEqual({ state: "失败" });
        expect(failed.reason).toBe("provider_rejected");
        expect((await peer.get(withdrawn.id)).state).toBe("cancelled");
        expect((await peer.event("run.changed", f => f.params?.id === following && f.params.state === "failed"))
          .params?.sessionSummary).toEqual({ id: withdrawn.id, state: "failed" });
        const cold = await restart();
        expect(await cold.rpc("service.info")).toMatchObject({ running: false });
        expect(await windowCase("input-queue-summary", p.root)).toEqual({ state: "失败" });
        const users = readEntries(p).filter(r => r.message?.role === "user" && r.message.content[0]?.text !== continuation);
        expect(new Set(users.map(r => r.id)).size).toBe(3);
        expect(users.map(r => [!!r.message!.steering, ...r.message!.content.map(block => block.text)]))
          .toEqual([[false, main], [true, text], [true, text]]);
        const historyUsers = (await history(cold, conversation)).filter(m => m.role === "user" && m.text !== continuation);
        expect(historyUsers.map(m => m.id)).toEqual(users.map(r => r.id));
        expect(historyUsers.map(m => m.text)).toEqual([main, text, text]);
        expect(await cold.rpc("service.info")).toMatchObject({ running: false });
        expect(posts).toHaveLength(4);
      } finally {
        release.resolve();
        refuse.resolve();
        db.close();
      }
    });
}

export async function rejectedWhileStreaming() {
  const gate = Promise.withResolvers<void>();
  const main = nonce(), missing = nonce() + ".txt";
  const refused = ["/skill:unavailable " + nonce(), "Read @" + missing];
  await toolScenario((_, index) => index ? streamReply(nonce()) : heldReply(nonce(), " done", () => gate.promise),
    async ({ options, p, peer, posts }) => {
      peer.close();
      const active = await attach(options, "a", ["desktop", "tools", "queue"]);
      const db = new Database(p.db, { readonly: true });
      const read = (id: string) => db.query<{ state: string; reason: string; receipt: string; input: string;
        inputExpiresAt: number; worker: string; attempt: string }, [string]>(
        "SELECT state,reason,receipt,input,inputExpiresAt,worker,attempt FROM runs WHERE id=?").get(id)!;
      try {
        const owner = await active.submit(main);
        await active.event("message.delta", f => f.params?.id === owner.id);
        unlinkSync(join(p.workspace, missing));
        const held: { id: string; attempt: string }[] = [];
        for (const text of refused) {
          const request = nonce();
          const queue = await active.rpc<List>("queue.add", { conversation: "a", request, text, mode: "steer" });
          expect(queue.items).toHaveLength(0);
          const { id } = await active.rpc<{ id: string }>("runs.lookup", { request });
          const child = read(id);
          expect(child.worker).toBe(read(owner.id).attempt);
          expect(child.attempt).toBeTruthy();
          held.push({ id, attempt: child.attempt });
        }
        expect(posts).toHaveLength(1);
        gate.resolve();
        await active.wait(owner.id);
        expect(read(owner.id).receipt).toBeTruthy();
        for (const [i, item] of held.entries()) {
          await active.wait(item.id, "failed");
          const row = read(item.id);
          expect(row).toMatchObject({ reason: "input_unavailable", receipt: null, attempt: item.attempt });
          expect(row.input).toContain(refused[i]!);
          expect(row.inputExpiresAt).toBeGreaterThan(Date.now());
          expect(active.frames.some(f => f.params?.id === item.id && f.params?.reason === "steer_queued")).toBe(false);
        }
        expect(posts).toHaveLength(1);
        const journal = rows(p);
        expect(journal.filter(row => row.message?.role === "user").map(row => row.message?.content[0]?.text)).toEqual([main]);
        expect(journal.filter(row => row.customType === "omp-bot.v5.completed").map(row => row.data?.id)).toEqual([owner.id]);
        for (const text of refused) expect(JSON.stringify(posts)).not.toContain(text);
      } finally {
        gate.resolve();
        db.close();
        active.close();
      }
    }, { prepare: p => writeFileSync(join(p.workspace, missing), nonce()) });
}

// The SDK checks streaming after asynchronous input preparation. Delay only
// the adapter's handoff, leaving the real SDK, callbacks and transport intact.
export async function settledWhileSteering() {
  const main = nonce(), text = nonce(), request = nonce(), held = Promise.withResolvers<void>();
  await projectHost({
    before(options) {
      options.sdkRoot = preloadSdk(options, `
        import { writeFileSync } from "node:fs";
        import { Steering } from ${JSON.stringify(join(import.meta.dir, "../../omp-adapter/src/delivery.ts"))};
        const join = Steering.prototype.join;
        Steering.prototype.join = function (...params) {
          const current = this.session;
          this.session = new Proxy(current, {
            get(session, name) {
              if (name !== "prompt") return session[name];
              return async (...args) => {
                writeFileSync(process.env.TMPDIR + "/steering", "");
                await session.waitForRunEnd();
                return session.prompt(...args);
              };
            }
          });
          try { return join.apply(this, params); }
          finally { this.session = current; }
        };
      `);
    },
    answer: (_, index) => index ? streamReply(nonce()) : heldReply(nonce(), " done", () => held.promise),
  }, async ({ peer, posts, p, restart }) => {
    const owner = await peer.submit(main);
    let child: { id: string };
    try {
      await peer.event("message.delta", f => f.params?.id === owner.id);
      await peer.rpc("queue.add", { conversation: "a", request, text, mode: "steer" });
      child = await peer.rpc("runs.lookup", { request });
      await until(() => existsSync(join(p.temp, "steering")), 8000, "live steering handoff");
      expect(posts).toHaveLength(1);
      expect((await peer.get(owner.id)).state).toBe("running");
    } finally { held.resolve(); }
    await until(() => posts.length >= 2, 12000, "separate SDK turn");
    const states = await until(async () => {
      const both = await Promise.all([peer.get(owner.id), peer.get(child.id)]);
      const states = both.map(run => run.state);
      return states.every(s => ["completed", "failed", "uncertain", "cancelled"].includes(s)) && states;
    }, 15000, "terminal states of main and steering");
    const log = rows(p);
    const inputs = log.filter(r => r.message?.role === "user").map(r => r.message?.content[0]?.text);
    expect({ calls: posts.length, inputs, states }).toEqual({ calls: 2, inputs: [main, text], states: ["uncertain", "uncertain"] });
    expect(posts.map(post => post.messages.at(-1)!.content.filter(c => c.type === "text" &&
      !c.text?.startsWith("<system-reminder>")).map(c => c.text))).toEqual([[main], [text]]);
    expect(log.some(r => r.customType === "omp-bot.v5.completed")).toBe(false);
    const back = await restart();
    for (const id of [owner.id, child.id]) expect((await back.get(id)).state).toBe("uncertain");
    expect(posts).toHaveLength(2);
  });
}
