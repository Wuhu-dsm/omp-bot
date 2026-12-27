import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run, alive, until, type Peer } from "./fixture.ts";
import { history, search, collect, readAll, type Page } from "./transcript.ts";
import { corpus } from "./transcript.ts";

type Accepted = { id: string; duplicate: boolean };
const now = (p: Peer) => p.rpc<Page>("sessions.history", { conversation: "a" });
const move = (p: Peer, target: string, version: string, request: string) =>
  p.rpc<Accepted>("sessions.checkout", { conversation: "a", target, version, request });
const say = (p: Peer, text: string, version: string, request: string = crypto.randomUUID()) =>
  p.rpc<Accepted>("runs.submit", { conversation: "a", request, text, version });

test(
  "fork navigate and resume both branches without contaminating context",
  () =>
    run(async (lab) => {
      await lab.start();
      const a = await lab.connect(),
        other = await lab.connect();
      await a.wait((await a.submit("V5_TRUNK")).id);
      const root = await now(a),
        fork = root.items.at(-1)!.id;
      const live = await a.submit("V5_HOLDMAIN");
      await a.event("message.delta", (f) => f.params?.id === live.id);
      await expect(move(other, fork, root.version, "too-early")).rejects.toThrow("busy");
      lab.model.release("V5_HOLDMAIN");
      await a.wait(live.id);
      const main = await now(a),
        right = main.items.at(-1)!.id;
      await expect(move(other, fork, root.version, "stale")).rejects.toThrow("stale_version");
      const first = await move(a, fork, main.version, "fork");
      await a.wait(first.id);
      expect(await move(other, fork, main.version, "fork")).toMatchObject({
        id: first.id,
        duplicate: true,
      });
      await expect(move(other, right, main.version, "fork")).rejects.toThrow("request_conflict");
      await expect(say(other, "V5_WRONG", main.version)).rejects.toThrow("stale_version");
      await expect(other.submit("V5_BLIND")).rejects.toThrow("version_required");
      expect(lab.model.posts).toHaveLength(2);
      const forked = await now(a);
      expect(forked.items.map((m) => m.id)).toEqual(root.items.map((m) => m.id));
      const next = await say(a, "V5_SIDE", forked.version, "append-side");
      await a.wait(next.id);
      expect((await say(other, "V5_SIDE", forked.version, "append-side")).id).toBe(next.id);
      const side = await now(a),
        left = side.items.at(-1)!.id;
      const sideBody = JSON.stringify(lab.model.posts[2]!.messages);
      expect(sideBody).toContain("FINISH_V5_TRUNK");
      expect(sideBody).not.toContain("V5_HOLDMAIN");
      expect(sideBody).not.toContain("omp-bot.v5");
      const pid = await lab.runnerPid(a);
      await a.rpc("runner.release");
      await until(() => !alive(pid));
      await lab.stopServer();
      await lab.start();
      const cold = await lab.connect(),
        before = await cold.status();
      const branches = await collect(cold, "sessions.branches", { conversation: "a", limit: 1 });
      expect(branches.find((v) => v.id === left)).toMatchObject({ active: true, canSelect: true });
      expect(branches.find((v) => v.id === right)).toMatchObject({ active: false, canSelect: true });
      expect((await now(cold)).items.map((i) => i.id)).toEqual(side.items.map((i) => i.id));
      expect((await history(cold, "a", right)).map((i) => i.id)).toEqual(main.items.map((i) => i.id));
      expect(await search(cold, "HOLDMAIN", "a")).toEqual([]);
      expect(await search(cold, "HOLDMAIN", "a", right)).toHaveLength(2);
      expect(await search(cold, "V5_SIDE", "a", right)).toHaveLength(0);
      await expect(history(cold, "a", "no-such-node")).rejects.toThrow("invalid_branch");
      expect(await cold.status()).toMatchObject({ changes: before.changes, runnerPid: null });
      const back = await move(cold, right, (await now(cold)).version, "back");
      await cold.wait(back.id);
      expect(lab.model.posts).toHaveLength(3);
      const restored = await now(cold);
      expect(restored.items.map((i) => i.id)).toEqual(main.items.map((i) => i.id));
      await cold.wait((await say(cold, "V5_CONTINUE", restored.version)).id);
      const mainBody = JSON.stringify(lab.model.posts.at(-1)!.messages);
      expect(mainBody).toContain("FINISH_V5_HOLDMAIN");
      expect(mainBody).not.toContain("V5_SIDE");
      const toSide = await move(cold, left, (await now(cold)).version, "back-side");
      await cold.wait(toSide.id);
      await cold.wait((await say(cold, "V5_LAST", (await now(cold)).version)).id);
      const last = JSON.stringify(lab.model.posts.at(-1)!.messages);
      expect(last).toContain("FINISH_V5_SIDE");
      expect(last).not.toContain("V5_CONTINUE");
      expect(last).not.toContain("V5_HOLDMAIN");
      const tips = await collect(cold, "sessions.branches", { conversation: "a" });
      expect(tips).toHaveLength(2);
      expect(tips.find((t) => t.active)?.text).toContain("FINISH_V5_LAST");
      expect(tips.find((t) => !t.active)?.text).toContain("FINISH_V5_CONTINUE");
      const wrong = await move(cold, root.items[0]!.id, (await now(cold)).version, "invalid");
      expect((await cold.wait(wrong.id, "failed")).reason).toBe("invalid_branch");
      expect((await now(cold)).items.at(-1)!.text).toContain("FINISH_V5_LAST");
      expect(lab.model.posts).toHaveLength(5);
      expect(lab.sql("SELECT * FROM conversations")).toHaveLength(1);
      expect(
        lab.sql("SELECT input FROM runs WHERE kind='checkout' AND state='completed' AND input IS NOT NULL"),
      ).toHaveLength(0);
    }),
  30000,
);

test(
  "recover a durable branch move without another write",
  () =>
    run(async (lab) => {
      await corpus(lab);
      await lab.start("beforeFinish");
      const peer = await lab.connect();
      const source = await peer.rpc<Page>("sessions.history", { conversation: "compact" });
      const target = source.items.find((r) => r.role === "compaction")!;
      const cmd = {
        target: target.id,
        version: source.version,
        conversation: "compact",
        request: "switch",
      };
      const job = await peer.rpc<Accepted>("sessions.checkout", cmd);
      const pid = await lab.runnerPid(peer);
      await until(() => existsSync(lab.barrier), 16000);
      await lab.stopServer();
      await lab.stopRunner(pid);
      const b = lab.sql<{ file: string }>("SELECT file FROM conversations WHERE id='compact'")[0]!;
      const journal = () => readFileSync(join(lab.p.sessions, b.file), "utf8");
      const after = journal();
      expect(after.match(/omp-bot\.v5\.checkout/g)).toHaveLength(1);
      await lab.start();
      const again = await lab.connect();
      await again.wait(job.id);
      expect(await again.rpc("sessions.checkout", cmd)).toMatchObject({ id: job.id, duplicate: true });
      expect((await history(again, "compact")).at(-1)!.id).toBe(target.id);
      expect((await again.status()).runnerPid).toBeNull();
      expect(lab.model.posts).toHaveLength(0);
      expect(journal()).toBe(after);
      const version = (await again.rpc<Page>("sessions.history", { conversation: "compact" })).version;
      const query = await again.rpc<Accepted>("runs.submit", {
        conversation: "compact",
        request: "resume",
        text: "V5_FOLLOW",
        version,
      });
      await again.wait(query.id);
      expect(lab.model.posts).toHaveLength(1);
      const context = JSON.stringify(lab.model.posts[0]!.messages);
      expect(context).toContain("SUMMARY_MARK");
      expect(context).toContain("KEPT_REPLY");
      expect(context).not.toContain("BEFORE_ARCHIVE");
      expect(context).not.toContain("AFTER_REPLY");
    }),
  30000,
);

test(
  "require the exact target in a recovered checkout receipt",
  () =>
    run(async (lab) => {
      const fixture = await corpus(lab);
      await lab.start("beforeFinish");
      const peer = await lab.connect();
      const source = await peer.rpc<Page>("sessions.history", { conversation: "compact" });
      const target = source.items.find((r) => r.role === "compaction")!;
      const job = await peer.rpc<Accepted>("sessions.checkout", {
        target: target.id,
        version: source.version,
        conversation: "compact",
        request: "corrupt",
      });
      const pid = await lab.runnerPid(peer);
      await until(() => existsSync(lab.barrier), 16000);
      await lab.stopServer();
      await lab.stopRunner(pid);
      const file = join(lab.p.sessions, fixture.rows[0]!.file);
      const data = readFileSync(file, "utf8");
      const altered = data.replace(
        '"answer":"' + target.id + '"',
        '"answer":"' + source.items[1]!.id + '"',
      );
      expect(altered).not.toBe(data);
      writeFileSync(file, altered);
      await lab.start();
      const again = await lab.connect();
      await again.wait(job.id, "uncertain");
      const ticket = await again.rpc<{ token: string; canRetry: boolean; target: string }>("runs.review", {
        id: job.id,
      });
      expect(ticket.canRetry).toBe(false);
      expect(ticket.target).toBe(target.id);
      await expect(
        again.rpc("runs.resolve", {
          id: job.id,
          token: ticket.token,
          request: "retry",
          action: "retry",
          acceptReplayRisk: true,
        }),
      ).rejects.toThrow("unsafe_retry");
      expect(lab.model.posts).toHaveLength(0);
      expect((await again.status()).runnerPid).toBeNull();
    }),
  30000,
);

test(
  "preserve SDK reductions across a branch round trip",
  () =>
    run(async (lab) => {
      const fixture = await corpus(lab, "shake");
      expect(fixture).toMatchObject({
        images: 2,
        removed: 1,
        kind: "shake-delta-v1",
        usedArtifact: true,
        modelHasImage: false,
        modelHasTool: false,
        originalHasImage: true,
        originalHasTool: true,
      });
      expect(lab.model.posts).toHaveLength(0);
      await lab.start();
      let peer = await lab.connect();
      const conversation = "reduced";
      const read = () => peer.rpc<Page>("sessions.history", { conversation });
      const select = async (target: string, request: string) => {
        const version = (await read()).version;
        const task = await peer.rpc<Accepted>("sessions.checkout", {
          conversation,
          target,
          request,
          version,
        });
        await peer.wait(task.id);
      };
      const prompt = async (text: string, request: string) => {
        const version = (await read()).version;
        const task = await peer.rpc<Accepted>("runs.submit", { conversation, request, version, text });
        await peer.wait(task.id);
      };
      const cold = await read();
      const ids = fixture.rows[0]!.ids;
      const original = cold.items.find((row) => row.id === ids[2])!;
      const result = cold.items.find((row) => row.id === ids[4])!;
      expect(cold.items.filter((row) => row.role === "contextReduction")).toHaveLength(2);
      expect((await readAll(peer, original, 0)).sha256).toBe(fixture.mediaHash);
      expect((await readAll(peer, result, 0)).sha256).toBe(fixture.mediaHash);
      const detail = JSON.parse((await readAll(peer, result)).bytes.toString());
      expect(new Bun.SHA256().update(detail.text).digest("hex")).toBe(fixture.textHash);
      expect((await search(peer, "REDUCED_TOOL_MIDDLE", conversation)).map((m) => m.id)).toEqual([ids[4]!]);
      expect((await peer.status()).runnerPid).toBeNull();
      await select(ids[1]!, "root");
      await prompt("V5_SEPARATE", "sibling");
      expect(JSON.stringify(lab.model.posts.at(-1)!.messages)).not.toContain("ATTACHMENT_INPUT");
      const branches = await collect(peer, "sessions.branches", { conversation, limit: 1 });
      const prior = branches.find((b) => !b.active)!;
      expect(prior.canSelect).toBe(true);
      const runner = await lab.runnerPid(peer);
      await lab.stopServer();
      await lab.start("beforeFinish");
      peer = await lab.connect();
      const back = await peer.rpc<Accepted>("sessions.checkout", {
        conversation,
        version: (await read()).version,
        target: prior.id,
        request: "back-to-reduced",
      });
      await until(() => existsSync(lab.barrier));
      await lab.stopServer();
      await lab.stopRunner(runner);
      await lab.start();
      peer = await lab.connect();
      await peer.wait(back.id);
      expect((await peer.status()).runnerPid).toBeNull();
      await prompt("V5_REDUCED", "follow-reduced");
      const post = JSON.stringify(lab.model.posts.at(-1)!.messages);
      expect(post).toContain("RECENT_RESPONSE_7");
      expect(post).not.toContain("V5_SEPARATE");
      expect(post.includes("REDUCED_TOOL_MIDDLE")).toBe(false);
      expect(prior.id).toBe(fixture.tip);
      expect(JSON.stringify(prior)).not.toMatch(/digest|replacement|shake-delta/);
      expect(lab.model.posts).toHaveLength(2);
      expect((await search(peer, "REDUCED_TOOL_MIDDLE", conversation)).map((m) => m.id)).toEqual([ids[4]!]);
    }),
  30000,
);
