import { join } from "node:path";
import { strict as assert } from "node:assert";
import { childEnv } from "../profile.ts";
import { Ledger } from "../server/ledger.ts";
import type { Page } from "./transcript.ts";
import type { Lab, Peer } from "./fixture.ts";

// Preseed the test profile before timing or starting the service. Never edit SDK files directly.
export async function seed(lab: Lab, mode?: "padded" | "window" | "dashboard" | "cold") {
  const proc = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      "--config=" + join(lab.sdkRoot, "bunfig.toml"),
      join(import.meta.dir, "../../omp-adapter/tests/archive.ts"),
      ...(mode ? [mode] : []),
    ],
    {
      env: childEnv(lab.options),
      cwd: lab.p.workspace,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "inherit",
    },
  );
  const data = await new Response(proc.stdout).text();
  assert.equal(await proc.exited, 0);
  const rows = JSON.parse(data) as { count: number; file: string; sdk: string; bytes: number; truth?: [string, string, string][] }[];
  assert.deepEqual(
    rows.map((r) => r.count),
    mode === "padded" ? [100] : [100, 1000, 10000],
  );
  const ledger = new Ledger(lab.p.db);
  try {
    ledger.db.transaction(() => {
      const add = ledger.db.prepare("INSERT INTO conversations(id,sdk,file) VALUES(?,?,?)");
      for (const row of rows) add.run("archive" + row.count, row.sdk, row.file);
      // A thousand distinct, terminal product rows for the startup list.
      const total = 1000, firstArchive = total - rows.length;
      for (let i = 0; i < total; i++) {
        const conversation = i >= firstArchive ? "archive" + rows[i - firstArchive]!.count : "row" + i;
        const job = ledger.submit({ request: "seed" + i, text: "sample", conversation });
        ledger.cancel(job.id);
      }
    })();
  } finally {
    ledger.close();
  }
  return rows;
}

// Compare a single burst with awaiting the snapshot before issuing heavy queries.
export async function burst(peer: Peer, snapshotFirst = false) {
  const conversation = "archive10000",
    expected = "line-10000-";
  const take = async (method: string, params: object) => {
    const t = performance.now();
    const page = await peer.rpc<Page>(method, { conversation, ...params });
    return { ms: performance.now() - t, page };
  };
  const start = performance.now();
  const requested = take("sessions.snapshot", {});
  if (snapshotFirst) await requested;
  const [snapshot, history, search, branches] = await Promise.all([
    requested,
    take("sessions.history", { limit: 73 }),
    take("sessions.search", { query: expected + "1 " }),
    take("sessions.branches", {}),
  ]);
  const allDone = performance.now() - start;
  assert.equal(snapshot.page.items.length, 50);
  assert(snapshot.page.items[0]!.text.startsWith(expected + "9950 "));
  assert.equal(history.page.items.length, 73);
  assert(history.page.items[0]!.text.startsWith(expected + "9927 "));
  assert.equal(history.page.items.at(-1)!.id, snapshot.page.items.at(-1)!.id);
  assert.equal(search.page.items.length, 1);
  assert(search.page.items[0]!.text.startsWith(expected + "1 "));
  assert.equal(branches.page.items.length, 1);
  assert.equal(branches.page.items[0]!.id, snapshot.page.items.at(-1)!.id);
  assert(branches.page.items[0]!.active);
  for (const q of [history, search, branches]) assert.equal(q.page.version, snapshot.page.version);
  return { allDone, snapshot: snapshot.ms, history: history.ms, search: search.ms, branches: branches.ms };
}
