import type { Page, Item } from "./transcript.ts";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { seed, burst } from "./archive.ts";
import { run, alive, until } from "./fixture.ts";
import { Ledger } from "../server/ledger.ts";

test(
  "read a bounded page from large SDK files without running the agent",
  () =>
    run(async (lab) => {
      const rows = await seed(lab);
      const files = () =>
        rows.map((r) =>
          createHash("sha256")
            .update(readFileSync(join(lab.p.sessions, r.file)))
            .digest("hex"),
        );
      const original = files();
      await lab.start();
      const peer = await lab.connect();
      const st = await peer.status();
      expect(st.runnerPid).toBeNull();
      const list = await peer.rpc<{ conversation: string; seq: number }[]>("sessions.list");
      expect(list.map((r) => r.seq)).toEqual(Array.from({ length: 32 }, (_, idx) => 1000 - idx));
      expect(list[0]!.conversation).toBe("archive10000");
      for (const { count } of rows) {
        const name = "archive" + count;
        const replies = await Promise.all(Array.from({ length: 3 }, () => peer.page(name)));
        expect(replies[0]).toHaveProperty("hasEarlier", true);
        expect(replies[0]!.items.map((i) => i.text)).toEqual(
          Array.from(
            { length: 50 },
            (_, i) => "line-" + count + "-" + (count - 50 + i) + " " + "本机历史记录 ".repeat(15),
          ),
        );
        expect(replies[1]).toEqual(replies[0]);
        expect(replies[2]).toEqual(replies[0]);
      }
      expect(files()).toEqual(original);
      expect(lab.model.posts).toHaveLength(0);
      expect(await peer.status()).toMatchObject({ changes: st.changes, runnerPid: null });
    }),
  30000,
);

test(
  "maintain the disposable tail index outside the read path",
  () =>
    run(async (lab) => {
      const rows = await seed(lab, "padded");
      expect(rows[0]!.bytes).toBeGreaterThan(1024 * 1024);
      await lab.start();
      const peer = await lab.connect();
      const task = await peer.submit("V5_INDEX", "archive100");
      await peer.wait(task.id);
      const pid = await lab.runnerPid(peer);
      await peer.rpc("runner.release");
      await until(() => !alive(pid));
      const hints = lab.sql<{ hint: string }>("SELECT hint FROM display_offsets");
      expect(hints).toHaveLength(1);
      expect(hints[0]!.hint).not.toContain("V5_INDEX");
      await lab.stopServer();
      await lab.start();
      const fresh = await lab.connect(),
        before = await fresh.status();
      const fast = await fresh.page("archive100");
      expect(fast).toHaveProperty("hasEarlier", true);
      expect(fast.items.at(-1)?.text).toContain("FINISH_V5_INDEX");
      expect(await fresh.status()).toMatchObject({
        changes: before.changes,
        indexHits: 1,
        runnerPid: null,
      });
      await lab.stopServer();
      const db = new Ledger(lab.p.db);
      try {
        db.db.run("DELETE FROM display_offsets");
      } finally {
        db.close();
      }
      await lab.start();
      const fallback = await lab.connect(),
        restored = await fallback.status();
      expect(await fallback.page("archive100")).toEqual(fast);
      expect(await fallback.status()).toMatchObject({
        changes: restored.changes,
        indexHits: 0,
        runnerPid: null,
      });
      expect((await fallback.get(task.id)).state).toBe("completed");
      expect(lab.model.posts).toHaveLength(1);
    }),
  30000,
);

test(
  "enumerate every workspace search hit across a restart",
  () =>
    run(async (lab) => {
      const files = await seed(lab);
      const query = "本机历史记录";
      // Derive expected order and public text from physical rows written by SessionManager.
      // These three archives are linear and each input has fifteen occurrences.
      const expected = files.flatMap((b) =>
        readFileSync(join(lab.p.sessions, b.file), "utf8")
          .trimEnd()
          .split("\n")
          .map((line) => JSON.parse(line))
          .filter((entry) => entry.type === "message")
          .reverse()
          .map((entry) => {
            const msg = entry.message;
            const text = typeof msg.content === "string" ? msg.content : msg.content[0].text;
            if (text.split(query).length !== 16) throw Error("bad seed");
            return ["archive" + b.count, entry.id, msg.role, text];
          }),
      );
      expect(expected).toHaveLength(11100);
      await lab.start();
      const a = await lab.connect();
      const before = await a.status();
      const first = await a.rpc<Page>("sessions.search", { query, limit: 99 });
      expect(first.items).toHaveLength(99);
      expect(first.next).toBeTruthy();
      expect(await a.status()).toMatchObject({ changes: before.changes, runnerPid: null });
      await lab.stopServer();
      await lab.start();
      const b = await lab.connect();
      const state = await b.status();
      const values: Item[] = [...first.items];
      let cursor = first.next;
      const seen = new Set();
      while (cursor) {
        if (seen.has(cursor) || seen.size >= 160) throw Error("cursor did not advance");
        seen.add(cursor);
        const reply: Page = await b.rpc("sessions.search", { query, limit: 97, cursor });
        if (!reply.items.length || reply.items.length > 97 || reply.version !== first.version)
          throw Error("broken search page");
        values.push(...reply.items);
        cursor = reply.next;
      }
      expect(values.length).toBe(11100);
      expect(values.map((m) => [m.conversation, m.id, m.role, m.text])).toEqual(expected);
      expect(await b.status()).toMatchObject({ changes: state.changes, runnerPid: null });
      expect(lab.model.posts).toHaveLength(0);
      await b.wait((await b.submit("V5_ADDED", "newroom")).id);
      await expect(b.rpc("sessions.search", { query, cursor: first.next })).rejects.toThrow("stale_cursor");
      expect(lab.model.posts).toHaveLength(1);
    }),
  30000,
);

async function offlineOffsets(
  stopWorker: boolean,
  checkOwner: (current: number | null, previous: number) => void,
) {
  await run(async (lab) => {
    const seeded = await seed(lab, "padded");
    const target = seeded[0]!;
    const file = join(lab.p.sessions, target.file);
    expect(target.bytes).toBeGreaterThan(1024 * 1024);
    await lab.start();
    const a = await lab.connect();
    const job = await a.submit("V5_HOLD287", "archive100");
    await a.event("message.delta");
    const pid = await lab.runnerPid(a);
    await lab.stopServer();
    lab.model.release("V5_HOLD287");
    await until(() => readFileSync(file, "utf8").includes("omp-bot.v5.completed"));
    if (stopWorker) await lab.stopRunner(pid);
    expect(lab.sql("SELECT hint FROM display_offsets")).toHaveLength(0);
    await lab.start();
    const b = await lab.connect();
    await b.wait(job.id);
    const st = await b.status();
    checkOwner(st.runnerPid, pid);
    const hints = lab.sql<{ hint: string }>("SELECT hint FROM display_offsets");
    expect(hints).toHaveLength(1);
    expect(hints[0]!.hint).not.toContain("V5_HOLD287");
    expect((await b.page("archive100")).items.at(-1)?.text).toContain("FINISH_V5_HOLD287");
    expect(await b.status()).toMatchObject({ changes: st.changes, indexHits: 1, runnerPid: st.runnerPid });
    expect(lab.model.posts).toHaveLength(1);
  });
}
test(
  "deliver the tail index with an offline completion",
  () => offlineOffsets(false, (current, previous) => expect(current).toBe(previous)),
  30000,
);
test(
  "recover offsets from the same validated receipt scan",
  () => offlineOffsets(true, (current) => expect(current).toBeNull()),
  30000,
);

test(
  "keep the queue live when index writes fail",
  () =>
    run(async (lab) => {
      const [target] = await seed(lab, "padded");
      expect(target!.bytes).toBeGreaterThan(1024 * 1024);
      const db = new Ledger(lab.p.db);
      try {
        db.db.exec(
          "CREATE TRIGGER reject_index BEFORE INSERT ON display_offsets " +
            "BEGIN SELECT RAISE(ABORT, 'index disabled'); END;",
        );
      } finally {
        db.close();
      }
      await lab.start();
      const a = await lab.connect();
      const first = await a.submit("V5_NOHINT1", "archive100");
      const second = await a.submit("V5_NOHINT2", "archive100");
      await a.wait(second.id);
      expect((await a.get(first.id)).state).toBe("completed");
      expect(lab.sql("SELECT hint FROM display_offsets")).toHaveLength(0);
      expect(lab.model.posts).toHaveLength(2);
      const before = await a.status();
      const page = await a.page("archive100");
      expect(page.items.at(-3)?.text).toContain("FINISH_V5_NOHINT1");
      expect(page.items.at(-1)?.text).toContain("FINISH_V5_NOHINT2");
      expect(await a.status()).toMatchObject({ changes: before.changes, indexHits: 0 });
    }),
  30000,
);

test(
  "keep snapshots serviceable under simultaneous cold queries",
  () =>
    run(async (lab) => {
      await seed(lab);
      await lab.start();
      const peer = await lab.connect();
      const before = await peer.status();
      const pending = burst(peer);
      const params = { conversation: "archive10000", limit: 2 };
      await expect(peer.rpc("sessions.history", params)).rejects.toThrow("read_busy");
      await pending;
      const retry = await peer.rpc<Page>("sessions.history", params);
      expect(retry.items).toHaveLength(2);
      expect(retry.items.at(-1)?.text).toContain("line-10000-9999 ");
      expect(await peer.status()).toMatchObject({ changes: before.changes, runnerPid: null, indexHits: 0 });
      expect(lab.model.posts).toHaveLength(0);
    }),
  30000,
);
