// A second local client switches prewarmed sessions while the first traverses
// whole archives or reassembles public SDK data. Do not include the driver or
// its loopback model in the reported service footprint.
import { strict as assert } from "node:assert";
import { seed } from "./archive.ts";
import { run, type Peer } from "./fixture.ts";
import { footprint } from "./footprint.ts";
import { corpus, history, readAll, type Page } from "./transcript.ts";

const rounds = Number(process.argv[2] ?? 8);
assert(Number.isSafeInteger(rounds) && rounds >= 2 && rounds <= 40 && rounds % 2 === 0);
const now = () => performance.now();
const elapsed = (start: number) => now() - start;
const archive = "archive10000";

async function traverse(peer: Peer, search: boolean) {
  let cursor: string | undefined;
  const times: number[] = [];
  const seen = new Set<string>();
  let at = 0;
  const expected = search ? 11100 : 10000;
  do {
    const start = now();
    const page: Page = await (search
      ? peer.rpc<Page>("sessions.search", { query: "本机历史记录", limit: 100, cursor })
      : peer.rpc<Page>("sessions.history", { conversation: archive, limit: 73, cursor }));
    times.push(elapsed(start));
    assert(page.items.length > 0);
    for (const row of search ? page.items : page.items.reverse()) {
      const [size, base] = !search
        ? ([10000, 0] as const)
        : at < 100
          ? ([100, 0] as const)
          : at < 1100
            ? ([1000, 100] as const)
            : ([10000, 1100] as const);
      const index = size - 1 - (at - base);
      assert.equal(row.conversation, "archive" + size);
      assert.equal(row.text, "line-" + size + "-" + index + " " + "本机历史记录 ".repeat(15));
      seen.add(row.conversation + "/" + row.id);
      at++;
    }
    assert(at <= expected);
    cursor = page.next ?? undefined;
  } while (cursor);
  assert.equal(seen.size, expected);
  assert.equal(at, expected);
  return { entries: at, pages: times };
}

async function switching(peer: Peer, finished: () => boolean) {
  const times: number[] = [];
  let i = 0;
  while (!finished()) {
    const n = i++ % 2 ? 100 : 10000;
    const start = now();
    const snap = await peer.page("archive" + n);
    times.push(elapsed(start));
    assert.equal(snap.items.length, 50);
    assert(snap.items[0]!.text.startsWith("line-" + n + "-" + (n - 50) + " "));
    assert(snap.items.at(-1)!.text.startsWith("line-" + n + "-" + (n - 1) + " "));
  }
  return times;
}

await run(async (lab) => {
  await seed(lab);
  const data = await corpus(lab);
  await lab.start();
  const peer = await lab.connect(),
    reader = await lab.connect();
  const status = await reader.status();
  assert.equal(status.runnerPid, null);
  const initial = await footprint(lab, [status.pid]);
  const rich = await history(peer, "rich"),
    spill = await history(peer, "artifact");
  const tool = rich.find((i) => i.id === data.result)!,
    media = rich.find((i) => i.id === data.media)!;
  const external = spill.find((i) => i.id === data.spillEntry)!;
  const largest = data.blobs.reduce((top, next, i) => (next.size > data.blobs[top]!.size ? i : top), 0);
  assert(tool.truncated && tool.sha256);
  const preflight = [];
  for (const conversation of [archive, "archive100"]) {
    const t = now();
    const snap = await reader.page(conversation);
    preflight.push(elapsed(t));
    assert.equal(snap.items.length, 50);
  }
  const jobs = {
    history: () => traverse(peer, false),
    search: () => traverse(peer, true),
    absent: async () => {
      const result = await peer.rpc<Page>("sessions.search", { query: "MISSING_5C90_4A61" });
      assert.equal(result.items.length, 0);
      assert.equal(result.next, null);
      return { entries: 0 };
    },
    tool: async () => {
      const transfer = await readAll(peer, tool);
      assert.equal(transfer.sha256, tool.sha256);
      const detail = JSON.parse(transfer.bytes.toString());
      assert.equal(new Bun.SHA256().update(detail.text).digest("hex"), data.textHash);
      return { bytes: transfer.bytes.length, parts: transfer.parts };
    },
    media: async () => {
      const transfer = await readAll(peer, media, largest);
      assert.equal(transfer.sha256, data.blobs[largest]!.hash);
      assert.equal(transfer.bytes.length, data.blobs[largest]!.size);
      return { bytes: transfer.bytes.length, parts: transfer.parts };
    },
    spill: async () => {
      const transfer = await readAll(peer, external, 0);
      assert.equal(transfer.sha256, data.spillHash);
      return { bytes: transfer.bytes.length, parts: transfer.parts };
    },
  };
  const samples = [];
  for (let round = 0; round < rounds; round++) {
    const groups = Object.entries(jobs);
    if (round % 2) groups.reverse();
    const row = [];
    for (const [name, work] of groups) {
      let finished = false;
      const start = now();
      const task = work()
        .then((payload) => ({ payload, ms: elapsed(start) }))
        .finally(() => {
          finished = true;
        });
      const [result, reads] = await Promise.all([task, switching(reader, () => finished)]);
      assert(reads.length > 0);
      row.push({ name, ...result, reads });
    }
    const after = await peer.status();
    assert.equal(after.changes, status.changes);
    assert.equal(after.runnerPid, null);
    assert.equal(after.pid, status.pid);
    assert.equal(lab.model.posts.length, 0);
    samples.push({ round, row, footprint: await footprint(lab, [status.pid]) });
    console.error("completed mixed workload", round + 1);
  }
  console.log(
    JSON.stringify({ platform: process.platform, bun: Bun.version, initial, preflight, samples }),
  );
});
