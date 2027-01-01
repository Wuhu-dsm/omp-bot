import { completeType } from "@omp-bot/omp-adapter/history";
import { Database } from "bun:sqlite";
import { expect } from "bun:test";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { until, type Peer } from "./fixture.ts";
import { heldReply, streamReply } from "./host.ts";
import { projectHost } from "./project-host.ts";
import { readSessions } from "./session-pair.ts";
import { windowCase } from "./shell.ts";

const a = "k3.2-flash", b = "k3.1-pro";
type Choice = { model: string; effort: string; source: string; items: { id: string }[] };
type Queued = { conversation: string; parent: string; id: string };
type Result = { conversation: string; parent: string; queued: string; question: string; next: string; follow: string };
type Run = { id: string; seq: number; state: string; reason?: string };

async function source(peer: Peer, conversation: string, changed: boolean, revoked: boolean) {
  const project = await peer.rpc<Choice>("models.list");
  expect(project).toMatchObject({ source: "project", model: "kimi-code/" + (changed ? a : b), effort: changed ? "low" : "high" });
  const selected = await peer.rpc<Choice>("models.list", { conversation });
  expect(selected).toMatchObject({ source: "session", model: "kimi-code/" + a, effort: "max" });
  for (const choice of [project, selected])
    expect(choice.items.map(item => item.id).sort()).toEqual((revoked ? [a] : [a, b]).map(id => "kimi-code/" + id).sort());
}

export async function queuedChoice(revoke: boolean) {
  const release = Promise.withResolvers<void>();
  const config = "workspace/.omp/config.yml";
  const enabled = (models: string[]) => "enabledModels: " + JSON.stringify(models.map(id => "kimi-code/" + id)) + "\n";
  const role = (selector: string) => "modelRoles:\n  default: kimi-code/" + selector + "\n";
  await projectHost({
    conversation: "", files: { [config]: role(b + ":high") + enabled([a, b]) },
    async answer(post, index) {
      if (index === 0) return heldReply("首段", "结束", () => release.promise);
      const reply = streamReply(index === 1 && !revoke ? "已按本轮选择回复" : "继续会话成功");
      // A synthetic provider reports the actual requested model in message_start.
      return new Response((await reply.text()).replace('"model":"' + a + '"', '"model":"' + post.model + '"'),
        { headers: reply.headers });
    },
  }, async ({ p, peer, posts, paths, sources, restart }) => {
    const file = (name: string) => join(p.root, name);
    const driver = windowCase<Result>("journey-project-queued-" + (revoke ? "revoke" : "allow"), p.root);
    const waitFor = (marker: string) => Promise.race([
      driver.then(() => { throw Error("driver exited before " + marker); }),
      until(() => existsSync(file(marker)), 14000, marker),
    ]);
    let target: Queued;
    try {
      await waitFor("queued-target");
      target = JSON.parse(readFileSync(file("queued-target"), "utf8"));
      const { id, conversation, parent } = target;
      expect(await peer.get(parent)).toMatchObject({ conversation, state: "running" });
      expect(await peer.get(id)).toMatchObject({ conversation, state: "queued", reason: "followUp" });
      await source(peer, conversation, false, false);
      // The public queue deliberately omits the idempotency key. Read only that key
      // to replay the same native enqueue call from the original editing connection.
      const db = new Database(p.db, { readonly: true });
      try {
        const row = db.query<{ request: string }, [string]>("SELECT request FROM runs WHERE id=?").get(id);
        if (!row?.request) throw Error("no persisted request for queued task");
        writeFileSync(file("replay.tmp"), row.request, { mode: 0o600 });
        renameSync(file("replay.tmp"), file("queued-request"));
      } finally { db.close(); }
      await waitFor("replay-checked");
      writeFileSync(file(config), role(a + ":low") + enabled(revoke ? [a] : [a, b]));
      await source(peer, conversation, true, revoke);
      expect((await peer.get(id)).state).toBe("queued");
      expect(posts).toHaveLength(1);
    } finally { release.resolve(); }
    const result = await driver;
    const { conversation, parent, queued, question, next, follow } = result;
    expect({ conversation, parent, id: queued }).toEqual(target);
    const turns = [
      { id: parent, model: a, effort: "max", text: "确认会话选择" },
      ...revoke ? [] : [{ id: queued, model: b, effort: "low", text: question }],
      { id: next, model: a, effort: "max", text: follow },
    ];
    await source(peer, conversation, true, revoke);
    const cold = await restart();
    await source(cold, conversation, true, revoke);
    expect(await windowCase("journey-project-queued-reopen", p.root)).toEqual({ conversation, next });
    const runs = await cold.rpc<Run[]>("runs.list", { conversation });
    expect(runs.sort((x, y) => x.seq - y.seq).map(x => [x.id, x.state])).toEqual([
      [parent, "completed"], [queued, revoke ? "failed" : "completed"], [next, "completed"],
    ]);
    if (revoke) expect(runs[1]!.reason).toBe("not_configured");
    expect(paths).toEqual(turns.map(() => "/v1/messages"));
    expect(sources).toEqual(turns.map(() => "https://api.kimi.com/coding/v1/messages"));
    expect(posts).toHaveLength(turns.length);
    const sessions = readSessions(p);
    expect(sessions).toHaveLength(1);
    const { rows } = sessions[0]!;
    const receipts = rows.filter(row => row.customType === completeType);
    const responses = rows.filter(row => row.message?.role === "assistant");
    expect(receipts.map(row => row.data?.id)).toEqual(turns.map(turn => turn.id));
    expect(responses).toHaveLength(turns.length);
    if (revoke) {
      expect(JSON.stringify(posts)).not.toContain(question);
      expect(JSON.stringify(rows)).not.toContain(question);
    }
    for (const [i, { model, effort, text }] of turns.entries()) {
      const body = posts[i]!;
      expect(body).toMatchObject({ model, thinking: { type: "adaptive" }, output_config: { effort }, stream: true });
      expect(JSON.stringify(body.messages.at(-1))).toContain(text);
      expect(JSON.stringify(body.messages)).not.toContain("^" + b);
      expect(receipts[i]!.data).toMatchObject({ usage: { model } });
      expect(responses[i]!.message).toMatchObject({ provider: "kimi-code", model });
    }
  });
}
