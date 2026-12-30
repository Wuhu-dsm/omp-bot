import { isUtf8 } from "node:buffer";
import { constants, lstatSync, type BigIntStats } from "node:fs";
import { open } from "node:fs/promises";
import { setImmediate as yieldTurn } from "node:timers/promises";
import { basename, join } from "node:path";

export type Binding = { sdk: string; file: string };
export type Pointer = { parent: string | null; offset: number; end: number };
export function sessionPath(directory: string, b: Binding) {
  if (!b.file.endsWith(".jsonl") || basename(b.file) !== b.file || /[\\/:\0]/.test(b.file))
    throw Error("bad_session_path");
  return join(directory, b.file);
}

export function stamp(s: BigIntStats) {
  if (!s.isFile()) throw Error("not_regular");
  return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":");
}
export function current(file: string) {
  return stamp(lstatSync(file, { bigint: true }));
}

// Both versions must come from the same regular file. Growth alone does not
// prove the new records are valid, so callers must still validate the journal.
export function appendedVersion(path: string, version: string, error: unknown) {
  if (!(error instanceof Error) || !["changed_or_oversized", "incomplete", "history_changed"].includes(error.message))
    return;
  const [dev, ino, size] = version.split(":");
  const next = lstatSync(path, { bigint: true });
  if (dev === String(next.dev) && ino === String(next.ino) && next.size > BigInt(size!)) return stamp(next);
}

type Entry = { type: string; id: string; parentId: string | null; activeLeafId?: string | null };

// Concurrent projections can share one immutable parse. Never retain the bytes
// after the read settles or share between profiles, SDK identities or versions.
const loading = new Map<string, ReturnType<typeof readJournal>>();
export async function scan(directory: string, binding: Binding) {
  const path = sessionPath(directory, binding);
  const version = current(path);
  const key = JSON.stringify([path, binding.sdk, version]);
  const pending = loading.get(key);
  if (pending) return pending;
  const load = readJournal(path, binding, version).finally(() => {
    loading.delete(key);
  });
  loading.set(key, load);
  return load;
}

// The SDK owns a separate session id for this single named advisor. The
// exact parent binding, regular directory and SDK filename bound our read.
export async function advisorJournal(directory: string, parent: Binding, file: string) {
  const folder = sessionPath(directory, parent).slice(0, -".jsonl".length);
  const dir = lstatSync(folder, { throwIfNoEntry: false });
  if (!dir) return;
  if (!dir.isDirectory()) throw Error("unsafe_artifacts");
  const path = sessionPath(folder, { file, sdk: "" });
  const meta = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!meta) return;
  if (meta.nlink !== 1n) throw Error("unsafe_advisor");
  return readJournal(path, undefined, stamp(meta));
}

async function readJournal(path: string, binding: Binding | undefined, version: string) {
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const meta = await file.stat({ bigint: true });
    if (stamp(meta) !== version || meta.size > 64n * 1024n * 1024n) throw Error("changed_or_oversized");
    const bytes = await file.readFile();
    if (!bytes.length || bytes.at(-1) !== 10 || stamp(await file.stat({ bigint: true })) !== version)
      throw Error("incomplete");
    const graph = new Map<string, Pointer>();
    let offset = 0,
      leaf: string | null = null,
      header = false;
    // Validate the entire file, including inactive branches. Pass byte slices to
    // the native JSONL parser instead of allocating a JS string for each batch.
    if (!isUtf8(bytes)) throw Error("invalid_utf8");
    const stride = 384 * 1024;
    while (offset < bytes.length) {
      // Select complete physical lines. Check both the parser result and line count:
      // Bun.JSONL can otherwise return a successfully parsed prefix of a damaged file.
      const boundary = bytes.indexOf(10, Math.min(bytes.length - 1, offset + stride)) + 1;
      if (boundary <= offset || boundary - offset > 8 * 1024 * 1024 + stride + 1)
        throw Error("invalid_line");
      const chunk = Bun.JSONL.parseChunk(bytes.subarray(offset, boundary));
      if (chunk.error || !chunk.done) throw Error("invalid_batch");
      for (const entry of chunk.values) {
        const end = bytes.indexOf(10, offset);
        if (end <= offset || end >= boundary || end - offset > 8 * 1024 * 1024) throw Error("invalid_line");
        const row = entry as Entry & {
          v?: number;
          pad?: string;
          title?: string;
          updatedAt?: string;
          version?: number;
        };
        if (!offset && row.type === "title") {
          if (
            end !== 255 ||
            row.v !== 1 ||
            typeof row.pad !== "string" ||
            typeof row.title !== "string" ||
            typeof row.updatedAt !== "string"
          )
            throw Error("bad_title_slot");
        } else if (!header) {
          if (row.type !== "session" || !row.id || typeof row.id !== "string" ||
              binding && row.id !== binding.sdk || row.version !== 3)
            throw Error("wrong_session");
          header = true;
        } else {
          if (row.type === "session" || row.type === "title") throw Error("unexpected_header");
          if (
            typeof row.id !== "string" ||
            !row.id ||
            row.id.length > 256 ||
            typeof row.type !== "string" ||
            (row.parentId !== leaf && row.parentId !== null && !graph.has(row.parentId))
          )
            throw Error("broken_graph");
          // The active leaf, when set, was already validated. Avoid a
          // second lookup for both that common parent and the unique new ID.
          const size = graph.size;
          graph.set(row.id, { parent: row.parentId, offset, end });
          if (size === graph.size) throw Error("broken_graph");
          if (row.activeLeafId === undefined) leaf = row.id;
          else {
            leaf = row.activeLeafId;
            if (leaf !== null && !graph.has(leaf)) throw Error("broken_leaf");
          }
        }
        offset = end + 1;
      }
      if (offset !== boundary) throw Error("invalid_batch");
      if (offset < bytes.length) await yieldTurn();
    }
    if (!header) throw Error("missing_header");
    if (current(path) !== version) throw Error("history_changed");
    return { bytes, graph, leaf, version };
  } finally {
    await file.close();
  }
}
