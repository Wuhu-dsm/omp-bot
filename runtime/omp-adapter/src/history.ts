import { publicUsage, type Usage } from "./usage.ts";
import { prefix, canSelect, isReduction, publicSummary } from "./entry.ts";
import { displayPrompt, promptChips, type PromptChip } from "./prompt-chips.ts";
import { createHash } from "node:crypto";
import { constants, openSync, closeSync } from "node:fs";
import { dlopen } from "bun:ffi";
import { open } from "node:fs/promises";
import { sessionPath, current, stamp, scan, appendedVersion, type Binding } from "./journal.ts";
export { sessionPath, current, type Binding } from "./journal.ts";

const { lockf } = dlopen("/usr/lib/libSystem.B.dylib", {
  lockf: { args: ["i32", "i32", "i64"], returns: "i32" },
}).symbols;
const F_TEST = 3;
export function externalWriter(directory: string, binding: Binding) {
  const path = sessionPath(directory, binding);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    return lockf(fd, F_TEST, 0) !== 0;
  } finally {
    closeSync(fd);
  }
}

// TUI buildSessionItem is private. The public atoms API validates and projects this URL in the Runner.
// Only inspect the local binding and regular-file metadata here. Never open the referred transcript.
export function sessionReference(directory: string, binding: Binding): string | undefined {
  if (!/^[a-zA-Z0-9_-]{1,96}$/.test(binding.sdk)) return;
  try {
    current(sessionPath(directory, binding));
    return "session://" + binding.sdk;
  } catch { return }
}

export type Message = {
  id: string;
  role: "user" | "assistant";
  text: string;
  thinking?: string;
  truncated?: true;
  chips?: PromptChip[];
};
export type Marker = { id: string; attempt: string; sdk: string; answer: string; tip?: string; usage?: Usage };
export const checkoutType = "omp-bot.v5.checkout";
export const completeType = "omp-bot.v5.completed";
export type Page = {
  version: string;
  items: Message[];
  usage?: Usage;
  hasEarlier?: true;
  proof?: Marker & { receipt: string; checkout: boolean };
  checkpointFound?: boolean;
  hint?: string;
};
type Range = [string, number, number];
export const indexThreshold = 1024 * 1024;
const maxSpan = 1024 * 1024,
  maxHint = 8192;
const checksum = (raw: string) => createHash("sha256").update(raw).digest("hex");

type Entry = {
  type: string;
  id: string;
  parentId: string | null;
  activeLeafId?: string | null;
  message?: { role: string; content: unknown; stopReason?: string; richText?: unknown; ompBotPromptChips?: unknown };
  customType?: string;
  data?: Marker;
};
function text(content: unknown) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((x) => x?.type === "text" && typeof x.text === "string")
    .map((x) => x.text)
    .join("\n");
}

function visible(row: Entry): Message | undefined {
  if (row.type !== "message" || !row.message) return;
  const { role, content } = row.message;
  if (role !== "assistant" && role !== "user") return;
  const value = role === "user" ? displayPrompt(text(content), row.message) : text(content);
  const message: Message = { id: row.id, role, text: prefix(value, 16384) };
  if (role === "user") message.chips = promptChips(row.message.ompBotPromptChips, message.text.length);
  const thinking = role === "assistant" ? publicSummary(content) : undefined;
  if (thinking) message.thinking = prefix(thinking, 4096);
  const rich = Array.isArray(content) && content.some(item => ["image", "video", "toolCall"].includes(item?.type));
  if (rich || message.text.length < value.length || thinking !== message.thinking) message.truncated = true;
  return message;
}

function encodeHint(b: Binding, version: string, ranges: Range[], earlier: boolean, receipt?: Range) {
  if (!ranges.length || (receipt ?? ranges.at(-1)!)[2] - ranges[0]![1] > maxSpan) return;
  const data = JSON.stringify([3, b.sdk, b.file, version, ranges, earlier, receipt]);
  if (Buffer.byteLength(data) + 64 > maxHint) return;
  return checksum(data) + data;
}

/** Strictly read-only adapter for v3 JSONL. Never import the agent, repair or open a SessionManager here. */
export async function project(
  directory: string,
  binding: Binding,
  checkpoint?: string | null,
): Promise<Page> {
  const path = sessionPath(directory, binding);
  const { bytes, graph, version, leaf: active } = await scan(directory, binding);
  let leaf = active;
  const decode = new TextDecoder("utf-8", { fatal: true });
  const items: Message[] = [],
    ranges: Range[] = [];
  let size = 0,
    marker: Page["proof"],
    proof: Page["proof"];
  let allowReceipt = true, earlier = false;
  let receipt: Range | undefined;
  while (leaf !== null) {
    const item = graph.get(leaf)!;
    const row: Entry = JSON.parse(decode.decode(bytes.subarray(item.offset, item.end)));
    if (marker && !proof) {
      if (marker.answer === row.id) {
        if (canSelect(row) && (marker.checkout || row.type === "message")) proof = marker;
        marker = undefined;
      } else if (!isReduction(row) || marker.checkout) marker = undefined;
    }
    if (
      row.type === "custom" &&
      (row.customType === completeType || row.customType === checkoutType) &&
      allowReceipt
    ) {
      // Only a recorded SDK reduction chain may separate an answer from its receipt.
      allowReceipt = false;
      if (row.data?.sdk === binding.sdk && row.parentId === (row.data.tip ?? row.data.answer)) {
        const checkout = row.customType === checkoutType;
        if (row.data.usage) receipt = [row.id, item.offset, item.end];
        marker = { ...row.data, receipt: row.id, checkout };
      }
    }
    if (row.type === "message" || row.type === "compaction" || isReduction(row)) allowReceipt = false;
    const message = visible(row);
    if (message) {
      const length = Buffer.byteLength(JSON.stringify(message));
      if (size + length > 192 * 1024 || items.length === 50) {
        earlier = true;
        break;
      }
      items.push(message);
      ranges.push([message.id, item.offset, item.end]);
      size += length;
    }
    if (row.type === "reset_boundary") {
      earlier = item.parent !== null;
      break;
    }
    leaf = item.parent;
  }
  if (current(path) !== version) throw Error("history_changed");
  const hint = bytes.length >= indexThreshold ? encodeHint(binding, version, ranges.reverse(), earlier, proof && receipt) : undefined;
  let checkpointFound: boolean | undefined;
  if (checkpoint) {
    let cursor = active;
    let passedAnswer = false;
    while (cursor !== null && cursor !== checkpoint) {
      if (cursor === proof?.answer) passedAnswer = true;
      cursor = graph.get(cursor)!.parent;
    }
    checkpointFound = cursor === checkpoint;
    // A valid-looking parent/answer pair on a different branch or before
    // authorization cannot complete the current turn.
    if (proof && !proof.checkout && (!checkpointFound || !passedAnswer)) proof = undefined;
  }
  return { version, items: items.reverse(), proof, usage: publicUsage(proof?.usage), hint, checkpointFound, ...(earlier && { hasEarlier: true }) };
}

/** Optional, disposable display offsets. Never return a completion marker from this path. */
export async function indexed(directory: string, b: Binding, hint: string): Promise<Page> {
  if (hint.length > maxHint || hint.slice(0, 64) !== checksum(hint.slice(64))) throw Error("invalid_hint");
  const [format, sdk, name, version, ranges, earlier, receipt] = JSON.parse(hint.slice(64)) as [
    number,
    string,
    string,
    string,
    Range[],
    boolean,
    Range | null,
  ];
  const path = sessionPath(directory, b);
  if (
    format !== 3 ||
    typeof earlier !== "boolean" ||
    sdk !== b.sdk ||
    name !== b.file ||
    version !== current(path) ||
    !Array.isArray(ranges) ||
    !ranges.length ||
    ranges.length > 50
  )
    throw Error("stale_hint");
  let end = 0;
  for (const [id, a, b] of receipt ? [...ranges, receipt] : ranges) {
    if (typeof id !== "string" || !Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a <= end || a >= b)
      throw Error("bad_offset");
    end = b;
  }
  const from = ranges[0]![1],
    length = end - from;
  if (length > maxSpan) throw Error("large_span");
  const f = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (stamp(await f.stat({ bigint: true })) !== version) throw Error("stale_hint");
    const bytes = Buffer.allocUnsafe(length);
    if ((await f.read(bytes, 0, length, from)).bytesRead !== length) throw Error("incomplete");
    const decode = new TextDecoder("utf-8", { fatal: true });
    const items = ranges.map(([id, a, b]) => {
      const row = JSON.parse(decode.decode(bytes.subarray(a - from, b - from))) as Entry;
      const message = visible(row);
      if (!message || message.id !== id) throw Error("mismatched_entry");
      return message;
    });
    if (current(path) !== version) throw Error("history_changed");
    let usage: Usage | undefined;
    if (receipt) {
      const [id, start, stop] = receipt;
      const row: Entry = JSON.parse(decode.decode(bytes.subarray(start - from, stop - from)));
      if (row.id !== id || row.type !== "custom" || row.data?.sdk !== b.sdk ||
          (row.customType !== completeType && row.customType !== checkoutType)) throw Error("mismatched_entry");
      usage = publicUsage(row.data.usage);
    }
    return { version, items, usage, ...(earlier && { hasEarlier: true }) };
  } finally {
    await f.close();
  }
}

/** Concurrent readers share one validated page. No writes, cache fills stay in memory. */
export class Pages {
  private cache = new Map<string, Page>();
  private loading = new Map<string, Promise<Page>>();
  hits = 0;
  constructor(
    private directory: string,
    private hint?: (binding: Binding) => string | undefined,
  ) {}
  private async load(b: Binding) {
    try {
      const hint = this.hint?.(b);
      if (hint) {
        const page = await indexed(this.directory, b, hint);
        this.hits++;
        return page;
      }
    } catch {
      /* Only a full parse can replace an unusable offset cache. */
    }
    // The next prompt and its reply can each interrupt the previous turn's snapshot.
    // Only display pages may restart a full read. Cursors and proofs stay version-bound.
    const path = sessionPath(this.directory, b);
    let version = current(path);
    for (let retries = 0; ; retries++) {
      try {
        return await project(this.directory, b);
      } catch (error) {
        const next = retries < 2 && appendedVersion(path, version, error);
        if (!next) throw error;
        version = next;
      }
    }
  }
  async read(b: Binding) {
    const key = JSON.stringify([b.sdk, b.file]);
    const old = this.cache.get(key);
    let page = old;
    if (!page || current(sessionPath(this.directory, b)) !== page.version) {
      this.cache.delete(key);
      let pending = this.loading.get(key);
      if (!pending) {
        if (this.loading.size >= 4) throw Error("read_busy");
        pending = this.load(b).finally(() => this.loading.delete(key));
        this.loading.set(key, pending);
      }
      page = await pending;
    }
    const visible = { version: page.version, items: page.items, ...(page.usage && { usage: page.usage }), ...(page.hasEarlier && { hasEarlier: true as const }) };
    this.cache.delete(key);
    this.cache.set(key, visible);
    if (this.cache.size > 32) this.cache.delete(this.cache.keys().next().value!);
    return visible;
  }
}
