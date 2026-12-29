import { strict as assert } from "node:assert";
import { join } from "node:path";
import { childEnv } from "../profile.ts";
import { Ledger } from "../server/ledger.ts";
import type { Lab, Peer } from "./fixture.ts";
import type { PromptChip } from "../protocol.ts";

export type Item = {
  id: string;
  conversation: string;
  version: string;
  text: string;
  role: string;
  canSelect: boolean;
  active?: boolean;
  truncated?: true;
  sha256?: string;
  chips?: PromptChip[];
  parts?: {
    type: string;
    id?: string;
    name?: string;
    arguments?: unknown;
    hasPreview?: boolean;
    originalStored?: false;
  }[];
  tool?: { call: string; name: string; isError: boolean };
  firstKeptEntryId?: string;
};
export type Page = { items: Item[]; version: string; next: string | null };
export type Block = {
  offset: number;
  total: number;
  next: number | null;
  mimeType: string;
  sha256: string;
  data: string;
};
type Corpus = {
  rows: { conversation: string; sdk: string; file: string; ids: string[] }[];
  context: string;
  transcript: string;
  resetContext: string;
  kept: string;
  media: string;
  call: string;
  result: string;
  side: string;
  textHash: string;
  spillHash: string;
  spillFile: string;
  spillEntry: string;
  blobs: { size: number; hash: string }[];
  indexFile: string;
  sync: { outcome: string };
  hits: string[];
  omitted: string[];
  inactive: string[];
};
type Reduction = Pick<Corpus, "rows" | "textHash"> & {
  tip: string;
  kind: string;
  images: number;
  removed: number;
  mediaHash: string;
  modelHasTool: boolean;
  modelHasImage: boolean;
  originalHasTool: boolean;
  originalHasImage: boolean;
  usedArtifact: boolean;
};
export async function corpus(lab: Lab): Promise<Corpus>;
export async function corpus(lab: Lab, mode: "shake"): Promise<Reduction>;
export async function corpus(
  lab: Lab,
  mode: "soft",
): Promise<Pick<Corpus, "rows" | "kept"> & { summary: string }>;
export async function corpus(lab: Lab, mode?: "soft" | "shake") {
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      "--config=" + join(lab.sdkRoot, "bunfig.toml"),
      join(import.meta.dir, "../../omp-adapter/tests/corpus.ts"),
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
  const output = await new Response(child.stdout).text();
  assert.equal(await child.exited, 0);
  const result: Corpus & Reduction & { summary: string } = JSON.parse(output);
  const store = new Ledger(lab.p.db);
  try {
    for (const r of result.rows) {
      store.db.run("INSERT INTO conversations(id,sdk,file) VALUES(?,?,?)", [r.conversation, r.sdk, r.file]);
    }
  } finally {
    store.close();
  }
  return result;
}

export async function collect(peer: Peer, method: string, params: object) {
  const all: Item[] = [];
  let cursor: string | null = null;
  const seen = new Set<string>();
  do {
    const page: Page = await peer.rpc<Page>(method, { ...params, cursor: cursor ?? undefined });
    if (method === "sessions.history") all.unshift(...page.items);
    else all.push(...page.items);
    cursor = page.next;
    if (cursor) {
      assert(page.items.length > 0 && !seen.has(cursor));
      seen.add(cursor);
    }
  } while (cursor);
  return all;
}

export function history(peer: Peer, conversation: string, leaf?: string) {
  return collect(peer, "sessions.history", { conversation, limit: 3, leaf });
}

export function search(peer: Peer, query: string, conversation?: string, leaf?: string) {
  return collect(peer, "sessions.search", { query, conversation, leaf, limit: 1 });
}

export async function readAll(peer: Peer, item: Item, index?: number) {
  const { id, conversation, version } = item;
  let offset = 0,
    first: Block | undefined;
  const blocks: Buffer[] = [];
  for (;;) {
    const part: Block = await peer.rpc(index === undefined ? "sessions.detail" : "attachments.read", {
      id,
      conversation,
      version,
      offset,
      index,
    });
    first ??= part;
    const bytes = Buffer.from(part.data, "base64");
    assert.equal(part.offset, offset);
    assert(bytes.length && bytes.length <= 128 * 1024);
    assert.equal(first.sha256, part.sha256);
    assert.equal(first.total, part.total);
    blocks.push(bytes);
    offset += bytes.length;
    if (part.next === null) break;
    assert.equal(part.next, offset);
  }
  const bytes = Buffer.concat(blocks);
  assert.equal(first.total, bytes.length);
  assert.equal(first.sha256, new Bun.SHA256().update(bytes).digest("hex"));
  return { bytes, sha256: first.sha256, parts: blocks.length, mime: first.mimeType };
}
