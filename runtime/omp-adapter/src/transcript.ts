import { constants } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { setImmediate as yieldTurn } from "node:timers/promises";
import { current, scan, sessionPath, stamp, appendedVersion, type Binding, type Pointer } from "./journal.ts";
import {
  digest,
  prefix,
  display,
  fold,
  matches,
  contentBytes,
  sliceBytes,
  spillVersion,
  type Detail,
  type Row,
} from "./entry.ts";

export type Source = Binding & { conversation: string };
type View = Source & { path: string; version: string };
type Index = { graph: Map<string, Pointer>; leaf: string | null; version: string };
type List = { leaf?: string; cursor?: string; limit?: number; query?: string };
type Mode = "history" | "search" | "branches";
type Position = { file: number; id: string };
type PartRequest = { id: string; leaf?: string; version: string; offset?: number; index?: number };
const pageBytes = 224 * 1024;

function cursor(scope: string, at: Position) {
  const raw = Buffer.from(JSON.stringify(at)).toString("base64url");
  return digest(scope + raw) + raw;
}
function resume(value: string, scope: string): Position {
  try {
    const [hash, raw] = [value.slice(0, 64), value.slice(64)];
    if (hash !== digest(scope + raw)) throw Error();
    const at = JSON.parse(Buffer.from(raw, "base64url").toString());
    if (!Number.isSafeInteger(at.file) || at.file < 0 || typeof at.id !== "string") throw Error();
    return at;
  } catch {
    throw Error("stale_cursor");
  }
}

// Position cache hits only re-read a small window of the authoritative journal.
// Retain no payload in the index, including tool output and attachment data.
class Reader {
  private from = 0;
  private decoder = new TextDecoder("utf8", { fatal: true });
  constructor(
    readonly index: Index,
    private file: FileHandle,
    private window: Buffer,
  ) {}

  async row(id: string): Promise<Row> {
    const ref = this.index.graph.get(id);
    if (!ref) throw Error("invalid_branch");
    const { offset, end } = ref;
    if (offset < this.from || end > this.from + this.window.length) {
      this.from = Math.max(0, offset - 128 * 1024);
      const size = end - this.from;
      this.window = Buffer.allocUnsafe(size);
      if ((await this.file.read(this.window, 0, size, this.from)).bytesRead !== size)
        throw Error("incomplete");
    }
    const row = JSON.parse(this.decoder.decode(this.window.subarray(offset - this.from, end - this.from)));
    if (row.id !== id) throw Error("history_changed");
    return row as Row;
  }

  // An arbitrary leaf is a read-only preview. Moving the actual leaf is a separate SDK command.
  *walk(leaf?: string) {
    let id = leaf ?? this.index.leaf;
    while (id !== null) {
      const item = this.index.graph.get(id);
      if (!item) throw Error("invalid_branch");
      yield id;
      id = item.parent;
    }
  }

  async tips() {
    const { graph, leaf } = this.index;
    // The parser requires every parent to precede its child. Do both in a
    // single pass and let an already prepared snapshot reach its client.
    const ends = new Set<string>();
    let steps = 0;
    for (const [id, { parent }] of graph) {
      if (++steps % 512 === 0) await yieldTurn();
      ends.add(id);
      if (parent) ends.delete(parent);
    }
    const visible = new Map<string, boolean>();
    const visited = new Set<string>();
    if (leaf) ends.delete(leaf);
    for (const start of [leaf, ...ends]) {
      if (!start) continue;
      for (const id of this.walk(start)) {
        if (visited.has(id)) break;
        visited.add(id);
        if (visited.size % 256 === 0) await yieldTurn();
        if (display(await this.row(id))) {
          visible.set(id, start === leaf);
          break;
        }
      }
    }
    // Returning to an answer may leave its old receipt as a physical leaf next
    // to the new continuation. Only a selected ancestor is still a visible tip.
    const ancestors = new Set<string>();
    for (const end of visible.keys()) {
      let id = graph.get(end)!.parent;
      while (id && !ancestors.has(id)) {
        if (++steps % 512 === 0) await yieldTurn();
        ancestors.add(id);
        id = graph.get(id)!.parent;
      }
    }
    for (const [id, active] of visible) if (!active && ancestors.has(id)) visible.delete(id);
    return visible;
  }
}

function summarize(item: Detail) {
  const raw = JSON.stringify(item);
  if (Buffer.byteLength(raw) <= 32 * 1024) return item;
  // A preview still needs the call ID and references to public resources.
  // Keep even these fields bounded for malformed or legacy journals.
  const tool = item.tool;
  const attachments = tool && item.parts.filter(part => part.type === "attachment");
  // This explicitly marked preview has a lossless sessions.detail byte stream.
  return {
    id: item.id,
    role: item.role,
    category: item.category,
    canSelect: item.canSelect,
    text: prefix(item.text, 1024),
    ...(tool && Buffer.byteLength(JSON.stringify(tool)) <= 512 && { tool }),
    ...(attachments?.length && Buffer.byteLength(JSON.stringify(attachments)) <= 4096 && { parts: attachments }),
    truncated: true,
    bytes: Buffer.byteLength(raw),
    sha256: digest(raw),
  };
}

export class Transcripts {
  private indexes = new Map<string, Index>();
  private pending = 0;
  constructor(
    private directory: string,
    private agent: string,
  ) {}

  private view(b: Source): View {
    const path = sessionPath(this.directory, b);
    return { ...b, path, version: current(path) };
  }

  private async inspect<T>(view: View, use: (r: Reader) => Promise<T>): Promise<T> {
    try {
      return await this.read(view, use);
    } catch (error) {
      return this.rejectChange(view, error);
    }
  }

  private async rejectChange(view: View, error: unknown): Promise<never> {
    // Only a fully validated successor can be offered for an explicit refresh.
    const next = appendedVersion(view.path, view.version, error);
    if (next && (await scan(this.directory, view)).version === next) throw Error("stale_version");
    throw error;
  }

  private async read<T>(view: View, use: (r: Reader) => Promise<T>): Promise<T> {
    const { path, version } = view,
      key = JSON.stringify([view.sdk, view.file]);
    let index = this.indexes.get(key),
      bytes: Buffer = Buffer.alloc(0);
    if (!index || index.version !== version) {
      const journal = await scan(this.directory, view);
      if (journal.version !== version) throw Error("history_changed");
      bytes = journal.bytes;
      index = { graph: journal.graph, version, leaf: journal.leaf };
      this.indexes.delete(key);
      if (index.graph.size <= 25000) this.indexes.set(key, index);
      if (this.indexes.size > 4) this.indexes.delete(this.indexes.keys().next().value!);
      // A concurrent, light snapshot can now be sent. Defer work that
      // traverses or formats the full graph until the next event loop turn.
      await yieldTurn();
    }
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      if (stamp(await file.stat({ bigint: true })) !== version) throw Error("history_changed");
      const result = await use(new Reader(index, file, bytes));
      if (current(path) !== version) throw Error("history_changed");
      return result;
    } finally {
      await file.close();
    }
  }

  private async bounded<T>(fn: () => Promise<T>) {
    if (this.pending >= 3) throw Error("read_busy");
    this.pending++;
    try {
      return await fn();
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (
        [
          "stale_cursor",
          "invalid_branch",
          "attachment_unavailable",
          "bad_offset",
          "stale_version",
          "not_found",
          "invalid_query",
        ].includes(message)
      )
        throw error;
      throw Error("history_unavailable");
    } finally {
      this.pending--;
    }
  }

  list(sources: () => Source[], mode: Mode, options: List) {
    return this.bounded(async () => {
      const query = fold(options.query ?? "");
      if (mode === "search" && !query.trim()) throw Error("invalid_query");
      const views = sources().map((b) => this.view(b));
      if (options.leaf && views.length !== 1) throw Error("invalid_branch");
      const scopeFor = async (files: View[]) => {
        const logs: Array<string | null> = [];
        if (mode === "search") for (const view of files) logs.push(await spillVersion(view.path));
        return digest(JSON.stringify([mode, options.leaf, query, files, logs]));
      };
      const scope = await scopeFor(views);
      const at = options.cursor ? resume(options.cursor, scope) : undefined;
      if (at && at.file >= views.length) throw Error("stale_cursor");
      const items: object[] = [];
      let size = 0,
        next: string | null = null;
      for (let i = at?.file ?? 0; i < views.length && !next; i++) {
        const view = views[i]!;
        await this.inspect(view, async (r) => {
          const tips = mode === "branches" ? await r.tips() : undefined;
          let waiting = i === at?.file,
            steps = 0;
          for (const id of tips?.keys() ?? r.walk(options.leaf)) {
            if (++steps % 128 === 0) await yieldTurn();
            if (waiting) {
              if (id !== at!.id) continue;
              waiting = false;
            }
            const projected = display(await r.row(id));
            if (!projected) continue;
            const item = projected.detail;
            if (!matches(item, query)) {
              const spill = projected.attachments.find((a) => a.type === "artifact");
              if (!spill) continue;
              const body = await contentBytes(this.agent, view.path, spill);
              if (!fold(new TextDecoder("utf8", { fatal: true }).decode(body)).includes(query)) continue;
            }
            const row = {
              conversation: view.conversation,
              version: view.version,
              ...(tips ? { active: tips.get(id) } : {}),
              ...summarize(item),
            };
            const length = Buffer.byteLength(JSON.stringify(row));
            if (items.length === (options.limit ?? 50) || size + length > pageBytes) {
              next = cursor(scope, { file: i, id });
              break;
            }
            items.push(row);
            size += length;
          }
          if (waiting) throw Error("stale_cursor");
        });
      }
      const latest = sources().map((b) => this.view(b));
      if ((await scopeFor(latest)) !== scope) {
        // The writer can append while the reader closes its file after the last stamp check.
        if (mode === "history" && !at && views.length === 1 && latest.length === 1) {
          const before = views[0]!, after = latest[0]!;
          if (before.conversation === after.conversation && before.sdk === after.sdk && before.file === after.file)
            return this.rejectChange(before, Error("history_changed"));
        }
        throw Error("stale_cursor");
      }
      return {
        items: mode === "history" ? items.reverse() : items,
        next,
        version: views.length === 1 ? views[0]!.version : scope,
      };
    });
  }

  part(source: Source, q: PartRequest) {
    return this.bounded(async () => {
      const view = this.view(source);
      if (view.version !== q.version) throw Error("stale_version");
      return this.inspect(view, async (r) => {
        let steps = 0;
        for (const id of r.walk(q.leaf)) {
          if (++steps % 1024 === 0) await yieldTurn();
          if (id !== q.id) continue;
          const value = display(await r.row(id));
          if (!value) break;
          if (q.index !== undefined) {
            const ref = value.attachments[q.index];
            if (!ref) throw Error("not_found");
            return sliceBytes(await contentBytes(this.agent, view.path, ref), q.offset ?? 0, ref.mimeType);
          }
          return sliceBytes(Buffer.from(JSON.stringify(value.detail)), q.offset ?? 0, "application/json");
        }
        throw Error("not_found");
      });
    });
  }
}
