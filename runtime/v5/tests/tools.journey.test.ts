import { beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { recoverOverflow } from "./recovery-reason.ts";
import { compileShell } from "./shell.ts";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolProgress, ToolSnapshot } from "../protocol.ts";
import { alive, until, type Peer } from "./fixture.ts";
import { attach, instance, stopPrivateService, streamReply } from "./host.ts";
import { compareRuns, execution, twins, type SDKRow, type Live } from "./project-pair.ts";
import {
  answer, approval, authorized, callTools, command, configureToolApproval, connected, lastResults, nonce, rejected,
  reopenProject, rows, startProject, text, toolScenario,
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
    }, { approval: { read: "prompt" } });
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
      expect(old.params?.session).toBe(true);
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

test("scope SDK approvals to the originating call and live session", async () => {
  const token = nonce(), path = "private.txt";
  const read = () => command("read", { path });
  const shell = () => command("bash", { command: "/bin/pwd" });
  const calls = [read(), read(), read(), read(), shell(), shell(), shell(), shell()];
  await toolScenario((_, n) => n % 2 ? streamReply(nonce()) : callTools(calls[n / 2]!),
    async ({ options, p, peer, posts }) => {
      writeFileSync(join(p.workspace, path), token);
      let current = peer;
      try {
        for (const [index, call] of calls.entries()) {
          if (index === 7) current = await reopenProject(options);
          const run = await current.submit("请求 " + index + " " + nonce());
          if (index < 5 || index === 7) {
            const card = await approval(current, call.id);
            expect(card.params?.session).toBe(index === 4 || index === 7 ? true : undefined);
            if (index === 0 || index === 7) await answer(current, card.id, "deny");
            if (index === 1 || index === 2) {
              if (index === 2) expect(await current.rpc("tools.revoke", { conversation: "a" })).toEqual({ revoked: true });
              await current.event("approval.closed", frame => frame.params?.token === card.id);
              current.answer(card.id, "once");
              await rejected(current, card.id);
            }
            if (index === 3 || index === 4) await answer(current, card.id, index === 3 ? "once" : "session");
          }
          await current.wait(run.id);
          const result = lastResults(posts[2 * index + 1]!);
          expect(result).toHaveLength(1);
          expect(result[0]!.tool_use_id).toBe(call.id);
          expect(!!result[0]!.is_error).toBe(index < 3 || index === 7);
          if (index < 4) expect(JSON.stringify(posts).includes(token)).toBe(index === 3);
          if (index === 5 || index === 6) {
            expect(current.frames.some(f => f.method === "approval.request" && f.params?.toolCallId === call.id)).toBe(false);
            if (index === 5) expect(await current.rpc("tools.revoke", { conversation: "a" })).toEqual({ revoked: true });
          }
        }
        expect(posts).toHaveLength(calls.length * 2);
        expect((await current.rpc<ToolSnapshot>("tools.list", { conversation: "a" })).items).toHaveLength(0);
      } finally {
        if (current !== peer) current.close();
      }
    }, { approval: { read: "prompt" }, approvalMs: 2000 });

  const inside = nonce(), outside = nonce();
  const reads = [command("read", { path: "inside.txt" }),
    command("read", { path: "../private/outside.txt" }), command("read", { path: "escape.txt" })];
  await toolScenario((_, n) => n % 2 ? streamReply(nonce()) : callTools(reads[n / 2]!),
    async ({ p, peer, posts }) => {
      writeFileSync(join(p.workspace, "inside.txt"), inside);
      const restricted = join(p.root, "private");
      mkdirSync(restricted, { mode: 0o700 });
      writeFileSync(join(restricted, "outside.txt"), outside);
      symlinkSync(join(restricted, "outside.txt"), join(p.workspace, "escape.txt"));
      for (const [index, call] of reads.entries()) {
        const run = await peer.submit("本地文档检查 " + nonce());
        if (index > 0) await answer(peer, (await approval(peer, call.id)).id, "deny");
        await peer.wait(run.id);
        const results = lastResults(posts[2 * index + 1]!);
        expect(results).toHaveLength(1);
        expect(results[0]!.tool_use_id).toBe(call.id);
        expect(!!results[0]!.is_error).toBe(index > 0);
        if (index === 0) expect(text(results[0]!)).toContain(inside);
      }
      expect(posts).toHaveLength(2 * reads.length);
      expect(peer.frames.filter(f => f.method === "approval.request")).toHaveLength(2);
      expect(JSON.stringify(posts)).not.toContain(outside);
    }, { prepare: p => writeFileSync(join(p.agent, "config.yml"),
      "tools:\n  approval:\n    read: allow\n  restrictedFolders: [../private]\n", { mode: 0o600 }) });

  const write = command("write", { path: "removed.txt", content: nonce() });
  const retry = command("write", write.input);
  const writes = [write, retry];
  await toolScenario((_, index) => index % 2 ? streamReply(nonce()) : callTools(writes[index / 2]!),
    async ({ p, peer, posts }) => {
      const first = await peer.submit("拒绝待确认写入 " + nonce());
      const card = await approval(peer, write.id);
      configureToolApproval(p, { write: "deny" });
      await answer(peer, card.id, "deny");
      await peer.wait(first.id);
      const second = await peer.submit("尝试受策略限制的写入 " + nonce());
      await peer.wait(second.id);
      expect(existsSync(join(p.workspace, "removed.txt"))).toBe(false);
      expect(posts).toHaveLength(4);
      expect(peer.frames.filter(frame => frame.method === "approval.request")).toHaveLength(1);
      expect(lastResults(posts[1]!)[0]).toMatchObject({ tool_use_id: write.id, is_error: true });
      const rejected = lastResults(posts[3]!)[0]!;
      expect(rejected).toMatchObject({ tool_use_id: retry.id, is_error: true });
      expect(text(rejected)).toContain("blocked by user policy");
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

test("preserve the SDK wire name of a successful edit", async () => {
  const path = "aliased.txt", value = nonce();
  const call = command("apply_patch", {
    input: ["*** Begin Patch", "*** Add File: " + path, "+" + value, "*** End Patch", ""].join("\n"),
  });
  await toolScenario((_, index) => index ? streamReply(nonce()) : callTools(call),
    async ({ peer, posts, p }) => {
      const run = await peer.submit("写入文件 " + nonce());
      const card = await approval(peer, call.id);
      await answer(peer, card.id, "once");
      await peer.wait(run.id);
      expect(posts).toHaveLength(2);
      expect(lastResults(posts[1]!)[0]).toMatchObject({ tool_use_id: call.id });
      expect(lastResults(posts[1]!)[0]?.is_error).not.toBe(true);
      expect(readFileSync(join(p.workspace, path), "utf8")).toBe(value + "\n");
      const updates = progress(peer, run.id).filter(row => row.toolCallId === call.id);
      expect(updates.at(-1)).toMatchObject({ tool: call.name, state: "completed", summary: call.name + " · 完成" });
      expect(updates.every(row => row.tool === call.name)).toBe(true);
      expect(JSON.stringify(updates)).not.toContain(value);
    }, {
      prepare(p) {
        writeFileSync(join(p.agent, "config.yml"),
          "edit:\n  mode: apply_patch\ntools:\n  approvalMode: always-ask\n", { mode: 0o600 });
      },
    });
}, 25000);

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
          expect(text(result[0]!)).not.toContain(label);
          const end = progress(live, run.id).at(-1)!;
          expect(end).toMatchObject({ toolCallId: call.id, state: "failed", tool: call.name });
        }
        expect(live.frames.filter(f => f.method === "approval.request")).toEqual([]);
        expect(posts).toHaveLength(8);
        expect(posts.every(b => b.tools.some(tool => tool.name === "ask"))).toBe(true);
        expect(JSON.stringify(posts)).not.toContain(token);
        expect(rows(p).filter(r => r.message?.role === "toolResult").every(r => r.message?.isError)).toBe(true);
      } finally { live.close(); }
    }, { approval: { read: "prompt" }, approvalMs: 1200 });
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
          expect(text(messages[0]!)).toContain(call.name === "propose"
            ? "Tool propose not found" : "blocked by user policy");
          const terminal = progress(active, run.id).at(-1)!;
          expect(terminal).toMatchObject({ state: "failed", tool: call.name === "propose" ? "tool" : call.name, toolCallId: call.id });
          expect(active.frames.some(f => f.method === "approval.request")).toBe(false);
          expect(readFileSync(plan, "utf8")).toBe(draft);
        }
        expect(posts.every(b => b.tools.some(tool => tool.name === "read") && !b.tools.some(tool => tool.name === "propose"))).toBe(true);
        expect(JSON.stringify(posts)).not.toContain(draft);
        expect(rows(p).filter(r => r.message?.role === "toolResult").map(r => r.message?.toolCallId))
          .toEqual(proposals.map(call => call.id));
      } finally { active.close(); }
    }, { approval: { read: "prompt", write: "deny", bash: "deny" } });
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
    }, { approval: { read: "prompt" } });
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


const diagnosticPolicy = "  approval:\n    lsp: prompt\n";
const diagnosticSources = "astGrep:\n  enabled: true\nlsp:\n  projectConfig: false\n  localBinaries: false\n" +
  "  workspaceDiagnostics: false\n  lazy: true\n  shared: false\n" +
  "  formatOnWrite: false\n  diagnosticsOnWrite: false\n  diagnosticsOnEdit: false\n";

function languageServer(fileType = ".ompdiag") {
  return JSON.stringify({ servers: { "omp-local": {
    command: process.execPath,
    args: ["--no-env-file", "--no-install", "--config=" + join(realpathSync(process.env.V5_SDK_ROOT!), "bunfig.toml"),
      join(import.meta.dir, "lsp-fixture.ts")],
    fileTypes: [fileType], rootMarkers: ["."], languageId: "typescript",
  } } });
}
test("compare syntax search edits and diagnostics from the SDK", async () => {
  const marker = "entry_" + nonce();
  const source = "source.ts", sample = "check.ompdiag";
  const before = "const " + marker + " = 42;\n", after = before.replace(marker, "fixed");
  const invalid = before + "const other = ;\n";
  const lookup = command("grep", { pattern: marker, path: source });
  const ast = command("ast_grep", { pat: marker, path: source });
  const diagnostic = command("lsp", { action: "diagnostics", file: sample });
  const edit = command("edit", { path: source, old_string: marker, new_string: "fixed" });
  const calls = [lookup, ast, diagnostic, edit];
  const steps = [{ prompt: "定位并修正 " + nonce(), reply: "DONE_" + nonce(),
    calls: calls.map(call => [call]), approvals: [true] }];
  const pairs: (readonly [Live, Live])[] = [];
  for (const configured of [true, false]) {
    const pair = await twins({
      steps, toolSettings: diagnosticPolicy, config: diagnosticSources,
      files: { ["workspace/" + source]: before, ["workspace/" + sample]: invalid,
        ...(configured && { "agent/lsp.json": languageServer() }) },
      inspect(sampleRun, p) {
        expect(readFileSync(join(p.workspace, source), "utf8")).toBe(after);
        expect(readFileSync(join(p.workspace, sample), "utf8")).toBe(invalid);
        expect(sampleRun.effects.map(item => (item as string[])[0])).toEqual([source]);
      },
    });
    for (const run of pair) {
      expect(run.requests).toHaveLength(calls.length + 1);
      expect(run.requests[0]!.body.tools.map(tool => tool.name)).toEqual(expect.arrayContaining(calls.map(call => call.name)));
      const results = execution(run);
      expect(results.map(row => [row.toolCallId, !!row.isError])).toEqual(calls.map(call => [call.id, false]));
      const approvals = (run.rows as SDKRow[]).filter(row => row.customType === "tool_approval_requested");
      expect(approvals.map(row => row.data?.toolCallId)).toEqual([diagnostic.id]);
      const decisions = (run.rows as SDKRow[]).filter(row => row.customType === "tool_approval_resolved");
      expect(decisions.map(row => [row.data?.toolCallId, row.data?.approved])).toEqual([[diagnostic.id, true]]);
      const returned = calls.map((call, index) => {
        const result = lastResults(run.requests[index + 1]!.body)[0]!;
        expect(result.tool_use_id).toBe(call.id);
        return text(result);
      });
      expect(returned[0]).toContain(before.trim());
      expect(returned[1]).toContain("1|" + marker);
      expect(returned[2]).toContain(configured ? "2:16 [error] [omp-ts] Unexpected ;" : "No language server handles .ompdiag");
      if (run.view) expect(run.view.decisions).toEqual([{ call: diagnostic.id, allow: true }]);
    }
    pairs.push(pair);
  }
  compareRuns("M3.0.5-09", pairs);
}, 150000);
