import { expect } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { alive, until } from "./fixture.ts";
import { attach, instance, streamReply } from "./host.ts";
import { withoutRunner } from "./parity.ts";
import { capabilities, projectHost, rateLimit } from "./project-host.ts";
import { windowCase } from "./shell.ts";
import { thresholdConfig } from "./session-pair.ts";
import { callTools, command, faultProject, nonce, rows, startProject } from "./tool-scenario.ts";

const primary = "k3.2-flash", spare = "k3.1-pro";
const selection = { model: "kimi-code/" + primary, effort: "high" };

export function recoverFallback() {
  return recover("model_fallback", {
    files: { "workspace/.omp/config.yml": "retry:\n  enabled: true\n  baseDelayMs: 10\n  modelFallback: true\n" +
      "  fallbackChains:\n    kimi-code/k3.2-flash: [kimi-code/k3.1-pro]\n" },
    answer: (_, n) => n === 0 ? rateLimit() : streamReply(nonce()),
  });
}

export function recoverOverflow() {
  const file = "context.txt", token = nonce(), summary = nonce();
  const read = command("read", { i: "Read context", path: file });
  return recover("context_recovered", {
    config: thresholdConfig.replace("  thresholdTokens: 8192", "  thresholdTokens: 65536\n  methodOrder: [soft]"),
    files: { ["workspace/" + file]: token + ("\nABCDEFGHI1234567" + nonce() + nonce()).repeat(200) },
    answer(_, n) {
      if (n === 0) return callTools(read);
      if (n === 2) return Response.json({ type: "error", error: {
        type: "invalid_request_error", message: "prompt is too long: 1300000 tokens > 1048576 maximum",
      } }, { status: 400 });
      if (n === 3) return streamReply(summary);
      return streamReply(nonce());
    },
  }, ({ posts, p }) => {
    const messages = (n: number) => JSON.stringify(posts[n]!.messages);
    expect(messages(2)).toContain(token);
    expect(messages(3)).toContain(token);
    expect(messages(4)).toContain(summary);
    expect(messages(5)).toContain(summary);
    expect(messages(5)).not.toContain(token);
    expect(rows(p).filter(row => row.type === "compaction")).toHaveLength(1);
    expect(rows(p).filter(row => row.message?.toolCallId === read.id)).toHaveLength(1);
  });
}

type Fixture = Parameters<Parameters<typeof projectHost>[1]>[0];
async function recover(reason: "model_fallback" | "context_recovered", plan: Parameters<typeof projectHost>[0],
  check?: (fixture: Fixture) => void) {
  const overflow = reason === "context_recovered", actual = overflow ? primary : spare;
  const requests = overflow ? Array<string>(6).fill(primary) : [primary, spare];
  let warm = overflow;
  let fault: Awaited<ReturnType<typeof faultProject>> | undefined;
  try {
    await projectHost({ ...plan, async launch(options) {
      if (warm) await startProject(options);
      else fault = await faultProject(options, "beforeFinish");
    } }, async fixture => {
      const { options, p, posts } = fixture;
      let peer = fixture.peer;
      const conversation = "a", prompt = nonce();
      expect(await peer.rpc("models.choose", { conversation, ...selection })).toMatchObject(selection);
      if (warm) {
        await peer.wait((await peer.submit(nonce())).id);
        warm = false;
        peer = await fixture.restart();
      }
      if (!fault) throw Error("missing beforeFinish server");
      const run = await peer.submit(prompt);
      await until(() => existsSync(join(p.root, "barrier")), 20000, "SDK completion before Server commit");
      const runner = instance(options, "runner").pid;
      const journal = rows(p);
      fault.kill("SIGKILL");
      process.kill(runner, "SIGKILL");
      await fault.exited;
      await until(() => !alive(runner));
      peer.close();
      await startProject(options);
      const after = await attach(options, undefined, capabilities);
      try {
        const done = await after.wait(run.id);
        expect(posts.map(r => r.model)).toEqual(requests);
        expect(JSON.stringify(posts.at(-1)!.messages).split(prompt)).toHaveLength(2);
        expect(rows(p)).toEqual(journal);
        check?.(fixture);
        expect(done).toMatchObject({ ...selection, reason });
        const markers = journal.filter(row => row.customType === "omp-bot.v5.completed" && row.data?.id === run.id);
        expect(markers).toHaveLength(1);
        expect(markers[0]!.data).toMatchObject({ reason, usage: { model: actual } });
        expect(journal.find(r => r.id === markers[0]!.data!.answer)?.message).toMatchObject({
          role: "assistant", model: actual, stopReason: "stop",
        });
        await withoutRunner(p, async () => {
          for (const action of ["journey-project-recover", "journey-project-restored"]) {
            expect(await windowCase(action, p.root), action).toEqual({
              id: run.id, reason, model: actual,
              notice: overflow ? "" : "本轮由备用模型 " + spare + " 完成，后续仍使用原选择。",
              status: overflow ? "上下文超限，已自动压缩并继续" : "",
            });
          }
          expect(await after.rpc("sessions.snapshot", { conversation })).toMatchObject({ usage: { model: actual } });
          expect(await after.rpc("models.list", { conversation })).toMatchObject({ ...selection, source: "session" });
        });
        expect(rows(p)).toEqual(journal);
        expect(posts.map(r => r.model)).toEqual(requests);
        expect(await after.rpc("sessions.edit", { conversation })).toMatchObject({ access: "edit" });
        const next = await after.wait((await after.submit(nonce())).id);
        expect(next.reason).toBeNull();
        expect(posts.map(r => r.model)).toEqual([...requests, primary]);
        expect(posts.at(-1)!.output_config?.effort).toBe(selection.effort);
        expect(await after.get(run.id)).toMatchObject({ ...selection, reason });
      } finally { after.close(); }
    });
  } finally {
    if (fault && fault.exitCode === null) fault.kill("SIGKILL");
    if (fault) await fault.exited;
  }
}
