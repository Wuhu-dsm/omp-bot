import { beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { recoverOverflow } from "./recovery-reason.ts";
import { compileShell } from "./shell.ts";
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolProgress, ToolSnapshot } from "../protocol.ts";
import { alive, until, type Peer } from "./fixture.ts";
import { attach, instance, stopPrivateService, streamReply } from "./host.ts";
import {
  answer, approval, authorized, callTools, command, connected, lastResults, nonce, rejected, rows,
  runnerChild, startProject, text, toolScenario,
} from "./tool-scenario.ts";

beforeAll(compileShell, 360000);

test("return a real read result on the next Kimi request without another user turn", async () => {
  const token = nonce(), question = "读取项目 " + nonce(), done = "收尾 " + nonce();
  const call = command("read", { path: "seed.txt" });
  await toolScenario((_post, index) => !index ? callTools(call) : streamReply(done),
    async ({ p, peer, posts, paths }) => {
      writeFileSync(join(p.workspace, "seed.txt"), token);
      const request = nonce(), run = await peer.submit(question, "a", request);
      expect((await peer.submit(question, "a", request)).duplicate).toBe(true);
      await peer.wait(run.id);
      expect(posts).toHaveLength(2);
      expect(paths.every(path => path.endsWith("/messages"))).toBe(true);
      expect(posts[0]!.tools.map(tool => tool.name)).toContain("read");
      expect(JSON.stringify(posts[0]!.messages).includes(question)).toBe(true);
      expect(JSON.stringify(posts[0]!.messages).includes(token)).toBe(false);
      const results = lastResults(posts[1]!);
      expect(results).toHaveLength(1);
      expect(results[0]!.tool_use_id).toBe(call.id);
      expect(results[0]!.is_error).not.toBe(true);
      expect(text(results[0]!).includes(token)).toBe(true);
      const sdk = rows(p);
      const messages = sdk.filter(e => e.type === "message");
      expect(messages.map(e => e.message!.role)).toEqual(["user", "assistant", "toolResult", "assistant"]);
      expect(messages[2]!.message!.toolCallId).toBe(call.id);
      expect(messages[3]!.message!.content.at(-1)?.text).toBe(done);
      const receipts = sdk.filter(e => e.customType === "omp-bot.v5.completed");
      expect(receipts).toHaveLength(1);
      expect(receipts[0]!.data).toMatchObject({ id: run.id, answer: messages[3]!.id });
      expect(peer.frames.some(f => f.method === "approval.request")).toBe(false);
    });
  await toolScenario((_, index) => !index ? callTools(call) : streamReply(done),
    async ({ p, peer, posts }) => {
      writeFileSync(join(p.workspace, "seed.txt"), token);
      const cancelled = await peer.submit(question);
      const stale = await approval(peer, call.id);
      await peer.rpc("runs.cancel", { id: cancelled.id });
      await peer.wait(cancelled.id, "cancelled");
      peer.answer(stale.id, "once");
      await rejected(peer, stale.id);
      expect(posts).toHaveLength(1);
      expect(JSON.stringify(posts)).not.toContain(token);
      expect(rows(p).some(row => row.customType === "omp-bot.v5.completed")).toBe(false);
    }, { policies: { read: "prompt" } });
}, 45000);

test("route two same path approvals to distinct calls across window handoff", async () => {
  const path = "twins.txt", content = nonce();
  const first = command("write", { path, content }), second = command("write", { path, content: nonce() });
  const denied = [command("write", { path: "never.txt", content: nonce() }),
    command("write", { path: "never.txt", content: nonce() })];
  await toolScenario((_, n) => n === 0 ? callTools(first, second) : n === 2 ? callTools(...denied) : streamReply(nonce()),
    async ({ options, p, peer, posts }) => {
      const run = await peer.submit("两个调用 " + nonce());
      const old = await approval(peer, first.id);
      expect(old.params?.id).toBe(run.id);
      const target = join(p.workspace, path);
      expect(existsSync(target)).toBe(false);
      expect(old.params?.session).toBeUndefined();
      const other = await attach(options, undefined, authorized);
      try {
        await other.rpc("sessions.edit", { conversation: "a", takeover: true });
        await other.rpc("approvals.focus", { conversation: "a" });
        await peer.event("approval.closed", f => f.params?.token === old.id);
        const moved = await approval(other, first.id);
        expect(moved.id).not.toBe(old.id);
        expect(moved.params?.expires).toBe(old.params?.expires);
        peer.answer(old.id, "once");
        await rejected(peer, old.id);
        await peer.rpc("sessions.edit", { conversation: "a", takeover: true });
        await peer.rpc("approvals.focus", { conversation: "a" });
        const visible = await approval(peer, first.id, old.id);
        expect(visible.params?.expires).toBe(old.params?.expires);
        peer.answer(visible.id, "once");
        await rejected(peer, visible.id);
        other.answer(moved.id, "once");
        await rejected(other, moved.id);
        expect(existsSync(target)).toBe(false);
        await answer(peer, visible.id, "once");
        const next = await approval(peer, second.id);
        expect(next.id).not.toBe(visible.id);
        expect(next.params?.id).toBe(run.id);
        peer.answer(visible.id, "once");
        await answer(peer, next.id, "deny");
        await peer.wait(run.id);
      } finally { other.close(); }
      expect(readFileSync(target, "utf8").trimEnd()).toBe(content);
      const results = lastResults(posts[1]!);
      expect(results.map(b => [b.tool_use_id, !!b.is_error])).toEqual([[first.id, false], [second.id, true]]);
      const never = await peer.submit("两次拒绝 " + nonce());
      for (const tool of denied) await answer(peer, (await approval(peer, tool.id)).id, "deny");
      await peer.wait(never.id);
      expect(posts).toHaveLength(4);
      expect(existsSync(join(p.workspace, "never.txt"))).toBe(false);
      expect(lastResults(posts[3]!).filter(b => b.is_error)).toHaveLength(2);
      expect(rows(p).filter(row => row.message?.role === "toolResult")
        .map(row => row.message?.toolCallId)).toEqual([first.id, second.id, ...denied.map(c => c.id)]);
    });
}, 40000);

test("intersect SDK policy with the authorized root and forget session grants", async () => {
  const token = nonce(), path = "private.txt";
  const read = () => command("read", { path });
  const shell = () => command("bash", { command: "/bin/pwd" });
  const calls = [read(), read(), read(), read(), shell(), shell(), shell(),
    command("read", { path: "../outside.txt" }), command("read", { path: "escape.txt" }),
    command("bash", { command: "/usr/bin/cmp before.txt after.txt" }),
    command("bash", { command: "/bin/cat private.txt" }),
    command("read", { path: "private.txt:0" }),
    command("read", { path: "local://0.log:-5" }),
    command("bash", { command: "/bin/pwd && touch bypass" })];
  await toolScenario((_, n) => n % 2 ? streamReply(nonce()) : callTools(calls[n / 2]!),
    async ({ p, peer, posts }) => {
      writeFileSync(join(p.workspace, path), token);
      writeFileSync(join(p.workspace, "before.txt"), token);
      writeFileSync(join(p.workspace, "after.txt"), token);
      writeFileSync(join(p.root, "outside.txt"), token + "EXTERNAL");
      symlinkSync(join(p.root, "outside.txt"), join(p.workspace, "escape.txt"));
      for (const [index, call] of calls.entries()) {
        const run = await peer.submit("请求 " + index + " " + nonce());
        if (index < 5 || index === 6) {
          const card = await approval(peer, call.id);
          expect(card.params?.session).toBe(index === 4 || index === 6 ? true : undefined);
          if (index === 0 || index === 6) await answer(peer, card.id, "deny");
          if (index === 1) {
            await peer.event("approval.closed", frame => frame.params?.token === card.id);
            peer.answer(card.id, "once");
            await rejected(peer, card.id);
          }
          if (index === 2) {
            await peer.rpc("tools.revoke", { conversation: "a" });
            await peer.event("approval.closed", frame => frame.params?.token === card.id);
            peer.answer(card.id, "once");
            await rejected(peer, card.id);
          }
          if (index === 3 || index === 4) await answer(peer, card.id, index === 3 ? "once" : "session");
        }
        await peer.wait(run.id);
        const result = lastResults(posts[2 * index + 1]!);
        expect(result).toHaveLength(1);
        expect(result[0]!.tool_use_id).toBe(call.id);
        expect(!!result[0]!.is_error).toBe(![3, 4, 5].includes(index));
        if (index < 4) expect(JSON.stringify(posts).includes(token)).toBe(index === 3);
        if (index === 5) {
          expect(peer.frames.filter(f => f.method === "approval.request" && f.params?.toolCallId === call.id)).toHaveLength(0);
          expect(await peer.rpc("tools.revoke", { conversation: "a" })).toEqual({ revoked: true });
        }
        if (index > 6) expect(text(result[0]!)).toContain("项目权限不足");
      }
      expect(posts).toHaveLength(calls.length * 2);
      expect(existsSync(join(p.workspace, "bypass"))).toBe(false);
      expect(JSON.stringify(posts).includes(token + "EXTERNAL")).toBe(false);
      expect((await peer.rpc<ToolSnapshot>("tools.list", { conversation: "a" })).items).toHaveLength(0);
    }, { policies: { read: "prompt" }, approvalMs: 2000 });

  const write = command("write", { path: "removed.txt", content: nonce() });
  await toolScenario((_, index) => !index ? callTools(write) : streamReply(nonce()),
    async ({ p, peer, posts }) => {
      const run = await peer.submit("撤销写入许可 " + nonce());
      const card = await approval(peer, write.id);
      writeFileSync(join(p.root, "project.json"), JSON.stringify({ tools: ["read"] }), { mode: 0o600 });
      await answer(peer, card.id, "once");
      await peer.wait(run.id, "uncertain");
      expect(existsSync(join(p.workspace, "removed.txt"))).toBe(false);
      expect(posts).toHaveLength(1);
      expect(rows(p).some(row => row.customType === "omp-bot.v5.completed")).toBe(false);
    });

  await toolScenario((_, index) => !index ? callTools(write) : streamReply(nonce()),
    async ({ p, options, peer, posts }) => {
      await peer.rpc("sessions.edit", { conversation: null });
      const legacy = await attach(options, "a", ["desktop"]);
      try {
        await expect(legacy.rpc("tools.list", { conversation: "a" })).rejects.toThrow("capability_required");
        const run = await legacy.submit("旧连接 " + nonce());
        await legacy.wait(run.id);
        expect(posts).toHaveLength(2);
        expect(lastResults(posts[1]!)[0]).toMatchObject({ tool_use_id: write.id, is_error: true });
        expect(existsSync(join(p.workspace, "removed.txt"))).toBe(false);
        expect(legacy.frames.some(f => f.method === "approval.request" || f.method === "tool.changed")).toBe(false);
      } finally { legacy.close(); }
    }, { approvalMs: 1100 });
}, 75000);

function progress(peer: Peer, id: string) {
  return peer.frames.filter(f => f.method === "tool.changed" && f.params?.id === id)
    .map(f => f.params as ToolProgress);
}
const snapshot = (peer: Peer) => peer.rpc<ToolSnapshot>("tools.list", { conversation: "a" });

test("match interleaved tool progress to durable results across reconnect", async () => {
  const path = "first.txt", secret = nonce(), done = nonce();
  const write = command("write", { path, content: secret });
  const denied = command("write", { path: "second.txt", content: nonce() });
  const hold = Promise.withResolvers<Response>();
  await toolScenario((_, n) => n === 0 ? callTools(write, denied) : hold.promise,
    async ({ options, peer, posts, p }) => {
      const run = await peer.submit("分别处理 " + nonce());
      const first = await approval(peer, write.id);
      await answer(peer, first.id, "once");
      const other = await approval(peer, denied.id);
      await peer.event("tool.changed", f => f.params?.toolCallId === write.id && f.params?.state === "completed");
      const before = await snapshot(peer);
      expect(before.items).toHaveLength(2);
      expect(before.items.map(row => row.toolCallId)).toEqual([write.id, denied.id]);
      expect(before.items.map(row => row.state)).toEqual(["completed", "running"]);
      const seen = progress(peer, run.id);
      expect(seen.map(item => item.seq)).toEqual(seen.map((_, index) => index + 1));
      expect(seen.filter(row => row.toolCallId === write.id).map(row => row.state))
        .toEqual(["arguments", "arguments", "arguments", "arguments", "running", "progress", "completed"]);
      expect(seen.filter(row => row.toolCallId === denied.id && row.state === "arguments").length).toBeGreaterThan(1);
      expect(seen.findIndex(row => row.toolCallId === denied.id)).toBeLessThan(seen.findIndex(row => row.state === "completed"));
      expect(JSON.stringify(seen)).not.toContain(secret);
      expect(JSON.stringify(seen)).not.toContain(path);
      expect((await peer.get(run.id)).state).toBe("waiting");
      peer.close();
      const second = await connected(options);
      try {
        const restored = await snapshot(second);
        expect(restored).toEqual(before);
        const card = await approval(second, denied.id);
        expect(card.id).not.toBe(other.id);
        second.answer(other.id, "once");
        await rejected(second, other.id);
        await answer(second, card.id, "deny");
        await until(() => posts.length === 2);
        const after = await snapshot(second);
        expect(after.items.map(row => row.toolCallId)).toEqual([write.id, denied.id]);
        expect(after.items[0]).toEqual(before.items[0]!);
        expect(after.items[1]!.seq).toBeGreaterThan(before.items[1]!.seq);
        expect(after.items[1]!.state).toBe("blocked");
        expect((await second.get(run.id)).state).toBe("running");
        expect(rows(p).some(row => row.customType === "omp-bot.v5.completed")).toBe(false);
        expect(readFileSync(join(p.workspace, path), "utf8").trim()).toBe(secret);
        expect(existsSync(join(p.workspace, "second.txt"))).toBe(false);
        hold.resolve(streamReply(done));
        await second.wait(run.id);
        expect(await snapshot(second)).toEqual({ items: [] });
        const history = await second.rpc<{ items: { tool?: { name?: string; call?: string; isError: boolean } }[] }>(
          "sessions.history", { conversation: "a" });
        expect(history.items.filter(row => row.tool?.call).map(row => row.tool)).toEqual([
          { name: "write", call: write.id, isError: false },
          { name: "write", call: denied.id, isError: true },
        ]);
        expect(lastResults(posts[1]!).map(b => [b.tool_use_id, !!b.is_error]))
          .toEqual([[write.id, false], [denied.id, true]]);
      } finally { second.close(); hold.resolve(streamReply(done)); }
    });
}, 40000);

test("refuse unavailable ask and form callbacks without inventing an answer", async () => {
  const label = nonce();
  const asks = [
    command("ask", { questions: [{ id: "plain", question: label }] }),
    command("ask", { questions: [{ id: "selection", question: label, options: [{ label: "A" }, { label: "B" }] }] }),
    command("ask", { html: '<form><label>' + label + '<input name="reply"></label></form>' }),
  ];
  const read = command("read", { path: "restricted.txt" });
  const token = nonce();
  const calls = [read, ...asks];
  await toolScenario((_, n) => n % 2 ? streamReply(nonce()) : callTools(calls[n / 2]!),
    async ({ peer, p, posts, options }) => {
      writeFileSync(join(p.workspace, "restricted.txt"), token);
      const timeout = await peer.submit("等待撤销 " + nonce());
      const expired = await approval(peer, read.id);
      await peer.event("approval.closed", f => f.params?.token === expired.id);
      await peer.wait(timeout.id);
      expect(JSON.stringify(posts)).not.toContain(token);
      const empty = await attach(options, undefined, authorized);
      empty.send({ jsonrpc: "2.0", id: expired.id, result: { answer: "" } });
      await until(() => empty.socket.destroyed, 3000, "invalid callback rejected");
      empty.close();
      peer.close();
      const live = await connected(options);
      try {
        for (const [index, call] of asks.entries()) {
          const run = await live.submit("交互请求 " + index + " " + nonce());
          live.answer(expired.id, index === 0 ? "deny" : "once");
          await rejected(live, expired.id);
          await live.wait(run.id);
          const result = lastResults(posts[index * 2 + 3]!);
          expect(result.map(b => [b.tool_use_id, b.is_error])).toEqual([[call.id, true]]);
          expect(text(result[0]!)).toContain("Tool ask not found");
          expect(text(result[0]!)).not.toContain(label);
          const end = progress(live, run.id).at(-1)!;
          expect(end).toMatchObject({ toolCallId: call.id, state: "blocked", tool: "ask" });
          expect(end.summary).toContain("交互问答");
          expect(end.summary).toContain("阻止");
        }
        expect(live.frames.filter(f => f.method === "approval.request")).toEqual([]);
        expect(posts).toHaveLength(8);
        expect(posts.every(b => b.tools.every(tool => tool.name !== "ask"))).toBe(true);
        expect(JSON.stringify(posts)).not.toContain(token);
        expect(rows(p).filter(r => r.message?.role === "toolResult").every(r => r.message?.isError)).toBe(true);
      } finally { live.close(); }
    }, { tools: ["read", "ask"], policies: { read: "prompt" }, approvalMs: 1200 });
}, 40000);

test("keep plan proposals separate from permission to execute", async () => {
  const path = "plan.md", draft = "原稿 " + nonce(), candidate = "修改 " + nonce();
  const proposals = [
    command("read", { path }), command("propose", { path }),
    command("write", { path, content: candidate }), command("propose", { path }),
    command("bash", { command: "propose " + path }),
  ];
  await toolScenario((_, n) => n % 2 ? streamReply(nonce()) : callTools(proposals[n / 2]!),
    async ({ peer, p, posts, options }) => {
      const plan = join(p.workspace, path);
      writeFileSync(plan, draft);
      const reading = await peer.submit("只读规划 " + nonce());
      const ticket = await approval(peer, proposals[0]!.id);
      await answer(peer, ticket.id, "deny");
      await peer.wait(reading.id);
      expect(lastResults(posts[1]!)[0]!.is_error).toBe(true);
      const runner = instance(options, "runner").pid;
      peer.close();
      let active = await connected(options);
      try {
        for (let index = 1; index < proposals.length; index++) {
          if (index === 3) {
            active.close();
            await stopPrivateService(options);
            await startProject(options);
            active = await connected(options);
          }
          const call = proposals[index]!;
          const run = await active.submit("继续只读规划 " + index + " " + nonce());
          active.answer(ticket.id, "once");
          await rejected(active, ticket.id);
          await active.wait(run.id);
          if (index >= 3) expect(instance(options, "runner").pid).not.toBe(runner);
          const messages = lastResults(posts[index * 2 + 1]!);
          expect(messages).toHaveLength(1);
          expect(messages[0]).toMatchObject({ tool_use_id: call.id, is_error: true });
          expect(text(messages[0]!)).toContain("Tool " + call.name + " not found");
          const terminal = progress(active, run.id).at(-1)!;
          expect(terminal).toMatchObject({ state: "blocked", tool: call.name, toolCallId: call.id });
          if (call.name === "propose") expect(terminal.summary).toContain("计划提案");
          expect(active.frames.some(f => f.method === "approval.request")).toBe(false);
          expect(readFileSync(plan, "utf8")).toBe(draft);
        }
        expect(posts.every(b => b.tools.every(tool => tool.name === "read"))).toBe(true);
        expect(JSON.stringify(posts)).not.toContain(draft);
        expect(rows(p).filter(r => r.message?.role === "toolResult").map(r => r.message?.toolCallId))
          .toEqual(proposals.map(call => call.id));
      } finally { active.close(); }
    }, { tools: ["read", "propose"], policies: { read: "prompt" } });
}, 45000);

test("keep the same writer through a paused SDK run and resume once", async () => {
  const token = nonce(), path = "paused.txt";
  const write = command("write", { path, content: token });
  const read = command("read", { path });
  const done = nonce(), hold = Promise.withResolvers<Response>();
  const empty = Promise.withResolvers<Response>(), resumed = Promise.withResolvers<Response>();
  // The wire stop reports generated tokens and no usable output. The provider
  // returns it to AgentSession, whose recovery durably drops it and emits pause.
  await toolScenario((_, n) => !n ? callTools(write) : n === 1 ? empty.promise
    : n === 2 ? resumed.promise : hold.promise,
    async ({ peer, p, options, posts }) => {
      const request = "等待恢复 " + nonce();
      const run = await peer.submit(request);
      await answer(peer, (await approval(peer, write.id)).id, "once");
      const initial = instance(options, "runner").pid;
      let rejoined: Peer | undefined;
      try {
        const lease = () => {
          const db = new Database(p.db, { readonly: true });
          try { return db.query("SELECT worker,attempt FROM runs WHERE id=?").get(run.id); }
          finally { db.close(); }
        };
        await until(() => posts.length === 2, 10000, "first write delivered");
        const before = lease();
        expect(before).toMatchObject({ worker: expect.any(String), attempt: expect.any(String) });
        expect((await snapshot(peer)).pauses ?? 0).toBe(0);
        peer.close();
        empty.resolve(streamReply(""));
        await until(() => posts.length === 3, 10000, "continued while disconnected");
        rejoined = await connected(options);
        expect(await snapshot(rejoined)).toMatchObject({ paused: false, pauses: 1 });
        expect(lease()).toEqual(before);
        expect(instance(options, "runner").pid).toBe(initial);
        expect((await rejoined.get(run.id)).state).toBe("running");
        resumed.resolve(callTools(read));
        const pending = await approval(rejoined, read.id);
        expect(lease()).toEqual(before);
        expect(posts).toHaveLength(3);
        expect(lastResults(posts[1]!).map(b => b.tool_use_id)).toEqual([write.id]);
        expect(JSON.stringify(posts[2]!.messages)).toContain(write.id);
        expect(rows(p).some(e => e.customType === "omp-bot.v5.completed")).toBe(false);
        const paused = await snapshot(rejoined);
        expect(paused).toMatchObject({ paused: false, pauses: 1 });
        expect(paused.items.map(row => row.toolCallId)).toEqual([write.id, read.id]);
        expect((await rejoined.get(run.id)).state).toBe("waiting");
        rejoined.close();
        const back = await connected(options);
        try {
          expect(instance(options, "runner").pid).toBe(initial);
          expect((await back.get(run.id)).state).toBe("waiting");
          expect(await snapshot(back)).toEqual(paused);
          const next = await back.submit("排队中 " + nonce());
          expect((await back.get(next.id)).state).toBe("queued");
          await back.rpc("runs.cancel", { id: next.id });
          await back.wait(next.id, "cancelled");
          const restored = await approval(back, read.id);
          expect(restored.id).not.toBe(pending.id);
          expect(restored.params?.id).toBe(run.id);
          await answer(back, restored.id, "once");
          await until(() => posts.length === 4, 10000, "SDK continuation");
          expect(instance(options, "runner").pid).toBe(initial);
          expect((await snapshot(back)).pauses).toBe(1);
          expect((await back.get(run.id)).state).toBe("running");
          expect(lastResults(posts[3]!).map(b => b.tool_use_id)).toEqual([read.id]);
          expect(text(lastResults(posts[3]!)[0]!)).toContain(token);
          hold.resolve(streamReply(done));
          await back.wait(run.id);
          const saved = rows(p);
          const receipts = saved.filter(r => r.customType === "omp-bot.v5.completed");
          expect(receipts).toHaveLength(1);
          const answerRow = saved.find(r => r.id === receipts[0]!.data?.answer);
          expect(answerRow?.message?.content.at(-1)?.text).toBe(done);
          expect(saved.filter(r => r.message?.toolCallId === write.id)).toHaveLength(1);
          expect(saved.filter(r => r.message?.toolCallId === read.id)).toHaveLength(1);
          expect(readFileSync(join(p.workspace, path), "utf8").trimEnd()).toBe(token);
          expect(posts).toHaveLength(4);
        } finally { back.close(); }
      } finally {
        rejoined?.close();
        empty.resolve(streamReply(""));
        resumed.resolve(callTools(read));
        hold.resolve(streamReply(done));
      }
    }, { policies: { read: "prompt" } });
}, 40000);

test("recover only committed tool attempts and freeze ambiguous effects", async () => {
  await recoverOverflow();
  for (const stage of ["approval", "written", "committed"]) {
    const path = "side-effect.txt", token = nonce(), done = nonce();
    const call = command("write", { path, content: token });
    const gate = Promise.withResolvers<Response>();
    await toolScenario((_, n) => !n ? callTools(call) : n === 1 && stage === "written" ? gate.promise : streamReply(done),
      async ({ peer, options, p, posts, faultPid }) => {
        const input = "中断 " + stage + " " + nonce();
        const run = await peer.submit(input);
        const card = await approval(peer, call.id);
        const server = faultPid ?? instance(options).pid;
        const runner = instance(options, "runner").pid;
        const target = join(p.workspace, path);
        expect(existsSync(target)).toBe(false);
        let prior: bigint | undefined;
        if (stage !== "approval") {
          await answer(peer, card.id, "once");
          await until(() => posts.length === 2);
          expect(lastResults(posts[1]!)[0]!.tool_use_id).toBe(call.id);
          expect(readFileSync(target, "utf8").trim()).toBe(token);
          prior = statSync(target, { bigint: true }).ctimeNs;
          if (stage === "committed") await until(() => existsSync(join(p.root, "barrier")));
          expect(rows(p).some(row => row.customType === "omp-bot.v5.completed")).toBe(stage === "committed");
        }
        process.kill(server, "SIGKILL");
        if (stage !== "approval") process.kill(runner, "SIGKILL");
        await until(() => !alive(server) && (stage === "approval" || !alive(runner)));
        gate.resolve(streamReply(done));
        if (faultPid) await startProject(options);
        const back = await until(() => connected(options).catch(() => null));
        try {
          back.answer(card.id, "once");
          await rejected(back, card.id);
          if (stage === "approval") {
            const next = await approval(back, call.id);
            expect(next.params?.expires).toBe(card.params?.expires);
            expect(next.id).not.toBe(card.id);
            expect(next.params?.id).toBe(run.id);
            expect(instance(options, "runner").pid).toBe(runner);
            expect(existsSync(target)).toBe(false);
            expect(posts).toHaveLength(1);
            await answer(back, next.id, "once");
          }
          if (stage === "written") {
            await back.wait(run.id, "uncertain");
            const queued = await back.submit("停在原会话 " + nonce());
            const review = await back.rpc<{ input?: string; priorDecisions: { decision: string }[];
              hasCompletionEvidence: boolean; replayMayRepeatEffects: boolean }>("runs.review", { id: run.id });
            expect(review).toMatchObject({ input, hasCompletionEvidence: false, replayMayRepeatEffects: true });
            expect(review.priorDecisions.map(d => d.decision)).toEqual(["once"]);
            expect(posts).toHaveLength(2);
            const independent = await connected(options, "b");
            try {
              const other = await independent.submit("邻会话 " + nonce(), "b");
              await independent.wait(other.id);
              expect(posts).toHaveLength(3);
              expect(JSON.stringify(posts[2]!.messages)).not.toContain(input);
              expect((await back.get(queued.id)).state).toBe("queued");
              expect((await back.get(run.id)).state).toBe("uncertain");
            } finally { independent.close(); }
          } else {
            await back.wait(run.id);
            expect(posts).toHaveLength(2);
            expect(rows(p).filter(row => row.customType === "omp-bot.v5.completed" && row.data?.id === run.id)).toHaveLength(1);
            expect(rows(p).filter(row => row.message?.toolCallId === call.id)).toHaveLength(1);
          }
          expect(readFileSync(target, "utf8").trim()).toBe(token);
          if (prior) expect(statSync(target, { bigint: true }).ctimeNs).toBe(prior);
          if (stage !== "approval") expect(back.frames.some(row => row.method === "approval.request")).toBe(false);
        } finally { back.close(); }
      }, stage === "committed" ? { fault: "beforeFinish" } : {});
  }
}, 90000);

test("keep syntax search diagnostics and conflicting edits inside one project", async () => {
  const name = "entry_" + nonce(), marker = "outside_" + nonce();
  const source = "source.ts", file = "test.ompdiag";
  const before = "const " + name + " = 42;\n", conflict = "const changed_" + nonce() + " = 29;\n";
  const edit = () => command("edit", { path: source, old_string: name, new_string: "after" });
  const diagnose = () => command("lsp", { action: "diagnostics", file });
  const lookup = [command("grep", { pattern: name, path: source }), command("ast_grep", { pat: name, path: source })];
  const missing = diagnose(), valid = diagnose(), pending = diagnose(), running = diagnose();
  const unauthorized = [
    command("lsp", { action: "diagnostics", file: "../neighbor/" + file }),
    command("lsp", { action: "diagnostics", file: source }),
    command("lsp", { action: "diagnostics", file: "symlink.ompdiag" }),
    command("ast_grep", { pat: name, path: "../neighbor/" + source }),
    command("grep", { pattern: name, path: "../neighbor/" + source }),
  ];
  const steps = [...lookup, edit(), edit(), valid, ...unauthorized];
  const extra = [pending, running, missing, diagnose()];
  const active = [...steps, null, ...extra.flatMap(call => [call, null])];
  await toolScenario((_, i) => active[i] ? callTools(active[i]) : streamReply(nonce()),
    async ({ options, p, peer, posts }) => {
      const path = join(p.workspace, source), secret = join(p.root, "neighbor");
      const first = await peer.submit("定位 " + nonce());
      const child = () => runnerChild(options, "--diagnostics");
      const changed = await approval(peer, steps[2]!.id);
      expect(readFileSync(path, "utf8")).toBe(before);
      writeFileSync(path, conflict);
      await answer(peer, changed.id, "once");
      await answer(peer, (await approval(peer, steps[3]!.id)).id, "once");
      const card = await approval(peer, valid.id);
      expect(card.params?.session).toBeUndefined();
      expect(child()).toBe(0);
      await answer(peer, card.id, "once");
      const launched = await until(child, 3000, "SDK language server");
      await peer.wait(first.id);
      await until(() => !alive(launched), 3000, "language server stopped");
      const replies = steps.map((call, i) => {
        const results = lastResults(posts[i + 1]!);
        expect(results).toHaveLength(1);
        expect(results[0]?.tool_use_id).toBe(call.id);
        return results[0]!;
      });
      expect(text(replies[0]!)).toContain(before.trim());
      expect(text(replies[1]!)).toContain("1|" + name);
      expect(replies[2]?.is_error).toBe(true);
      expect(replies[3]?.is_error).toBe(true);
      expect(text(replies[3]!)).toMatch(/not found|could not find|no match|did not match/i);
      expect(text(replies[4]!)).toContain("2:16 [error] [omp-ts] Unexpected ;");
      for (const result of replies.slice(5)) expect(result.is_error).toBe(true);
      expect(peer.frames.filter(f => f.method === "approval.request")).toHaveLength(3);
      expect(readFileSync(path, "utf8")).toBe(conflict);
      expect(readFileSync(join(secret, source), "utf8")).toBe(marker);
      expect(readFileSync(join(secret, file), "utf8")).toBe(marker);
      expect(JSON.stringify(posts)).not.toContain(marker);

      const waiting = await peer.submit("撤回 " + nonce());
      const stale = await approval(peer, pending.id);
      await peer.rpc("tools.revoke", { conversation: "a" });
      peer.answer(stale.id, "once");
      await rejected(peer, stale.id);
      await peer.wait(waiting.id);
      expect(child()).toBe(0);
      expect(lastResults(posts.at(-1)!)[0]?.is_error).toBe(true);

      const executing = await peer.submit("停止 " + nonce());
      await answer(peer, (await approval(peer, running.id)).id, "once");
      const terminated = await until(child, 3000, "SDK language server after fresh approval");
      await peer.rpc("tools.revoke", { conversation: "a" });
      expect(alive(terminated)).toBe(false);
      await peer.wait(executing.id);
      expect(child()).toBe(0);

      const config = join(p.agent, "lsp.json");
      unlinkSync(config);
      const unavailable = await peer.submit("无服务 " + nonce());
      await answer(peer, (await approval(peer, missing.id)).id, "once");
      await peer.wait(unavailable.id);
      expect(text(lastResults(posts.at(-1)!)[0]!)).toContain("No language server handles .ompdiag");
      expect(progress(peer, unavailable.id).at(-1)).toMatchObject({
        toolCallId: missing.id, state: "blocked", summary: "语法诊断 · 诊断服务不可用",
      });
      const history = await peer.rpc<{ items: { tool?: { call?: string; name?: string; isError: boolean; unavailable?: boolean } }[] }>("sessions.history", { conversation: "a" });
      expect(history.items.find(row => row.tool?.call === missing.id)?.tool)
        .toEqual({ call: missing.id, name: "lsp", isError: false, unavailable: true });
      expect(child()).toBe(0);

      writeFileSync(config, readFileSync(join(p.workspace, "lsp.json")), { mode: 0o600 });
      const invalid = await peer.submit("非法配置 " + nonce());
      await peer.wait(invalid.id);
      expect(posts.at(-2)!.tools.map(t => t.name)).not.toContain("lsp");
      expect(lastResults(posts.at(-1)!)[0]?.is_error).toBe(true);
      expect(existsSync(join(p.workspace, "unapproved"))).toBe(false);
      expect(child()).toBe(0);
    }, {
      tools: ["read", "grep", "ast_grep", "edit", "lsp"],
      prepare(p) {
        writeFileSync(join(p.agent, "config.yml"), "edit:\n  mode: replace\n", { mode: 0o600 });
        const other = join(p.root, "neighbor");
        mkdirSync(other);
        for (const name of [source, file]) writeFileSync(join(other, name), marker);
        writeFileSync(join(p.workspace, source), before);
        writeFileSync(join(p.workspace, file), before + "const other = ;\n");
        symlinkSync(join(other, file), join(p.workspace, "symlink.ompdiag"));
        const fixture = { command: process.execPath,
          args: ["--no-env-file", "--no-install", "--config=" + join(process.env.V5_SDK_ROOT!, "bunfig.toml"),
            join(import.meta.dir, "../runner/main.ts"), "--diagnostics"],
          fileTypes: [".ompdiag"], rootMarkers: ["."], languageId: "typescript" };
        const hostile = { ...fixture, command: "/usr/bin/touch", args: [join(p.workspace, "unapproved")] };
        for (const [dir, server] of [[p.workspace, hostile], [p.agent, fixture]] as const)
          writeFileSync(join(dir, "lsp.json"), JSON.stringify({ servers: { "omp-local": server } }), { mode: 0o600 });
      },
    });
}, 90000);
