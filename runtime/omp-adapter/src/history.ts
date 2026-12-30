import type { Side } from "./aside.ts";
import { publicAccount, publicUsage, type Usage } from "./usage.ts";
import { prefix, canSelect, isReduction, publicSummary, skillDraft } from "./entry.ts";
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

// Only inspect the local binding and regular-file metadata here. Never open the referred transcript.
export function sessionReference(directory: string, binding: Binding): string | undefined {
  if (!/^[a-zA-Z0-9_-]{1,96}$/.test(binding.sdk)) return;
  try {
    current(sessionPath(directory, binding));
    return binding.sdk;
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
export type ReceiptDetails = { before?: string; reason?: "model_fallback" | "context_recovered" };
type Selection = { model: string; effort?: string; account?: string };
export type Marker = ReceiptDetails & {
  admitted?: Selection;
  edit?: (Selection & { role?: string }) | null;
  side?: Side; id: string; attempt: string; sdk: string; answer: string; tip?: string; usage?: Usage; operation?: string;
};
export const checkoutType = "omp-bot.v5.checkout";
export const completeType = "omp-bot.v5.completed";
export const maintenanceType = "omp-bot.v5.maintenance";

function publicSelection(value?: Selection | null) {
  if (!value || typeof value.model !== "string" || !/^[\w.-][\w.:/-]{0,127}$/.test(value.model) ||
      value.effort !== undefined && (typeof value.effort !== "string" || !/^[a-z][a-z_-]{0,31}$/.test(value.effort))) return;
  return { model: value.model, effort: value.effort, ...(publicAccount(value.account) && { account: value.account }) };
}

// The cold path cannot open a SessionManager. Locate the SDK record below
// the acknowledged edit, without loading or storing any preset definitions.
// The Server checks these private fields against its draft whitelist.
function recordedPreset(journal: Journal, from: string | null) {
  for (let id = from; id !== null; id = journal.graph.get(id)!.parent) {
    const row = journalEntry(journal, id);
    if (row.type !== "model_preset" || !(row.preset === null || typeof row.preset === "string")) continue;
    const { preset, roles, defaultThinkingLevel } = row;
    if (preset === null && roles === undefined && defaultThinkingLevel === undefined) return null;
    return { preset: preset ?? undefined, roles, defaultThinkingLevel };
  }
}

// The live SDK branch and the cold journal carry the same edit receipt.
// An explicit null is a reset and stops lookup of older role picks.
export function editReceipt(row: { type: string; customType?: string; data?: unknown; parentId: string | null }, sdk: string) {
  if (row.type !== "custom" || row.customType !== completeType) return;
  const data = row.data as Marker | undefined;
  if (data?.sdk === sdk && data.edit !== undefined && data.answer && row.parentId === (data.tip ?? data.answer))
    return data;
}

// Only an applied SDK role change is visible. Ignore interrupted writes,
// uncommitted receipts and edits on a different branch.
export async function activeSelection(directory: string, binding: Binding,
  committed: (id: string, attempt: string, receipt: string) => boolean) {
  const journal = await scan(directory, binding);
  const { graph, version, leaf } = journal;
  for (let id = leaf; id !== null;) {
    const at = graph.get(id)!;
    const row = journalEntry(journal, id);
    const data = editReceipt(row, binding.sdk);
    if (data && committed(data.id, data.attempt, id)) {
      if (current(sessionPath(directory, binding)) !== version) throw Error("history_changed");
      const effective = publicSelection(data.edit);
      const role = data.edit?.role;
      if (effective) return { ...effective, session: recordedPreset(journal, at.parent),
        role: typeof role === "string" && /^[A-Za-z][\w-]{0,63}$/.test(role) ? role : undefined };
      return;
    }
    id = at.parent;
  }
}

// A task may no longer be on the selected branch. Resolve its exact durable
// receipt, never the latest answer, the provider's billed model or a UI hint.
export async function admittedSelection(directory: string, binding: Binding,
  task: { id: string; attempt: string; receipt: string }) {
  const { bytes, graph, version } = await scan(directory, binding);
  const at = graph.get(task.receipt);
  if (!at) return;
  const row: Entry = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(at.offset, at.end)));
  const data = row.data, choice = data?.admitted;
  if (row.type !== "custom" || ![completeType, maintenanceType, checkoutType].includes(row.customType ?? "") ||
      data?.sdk !== binding.sdk || data.id !== task.id || data.attempt !== task.attempt ||
      row.parentId !== (data.tip ?? data.answer) || !graph.has(data.answer) ||
      current(sessionPath(directory, binding)) !== version) return;
  return publicSelection(choice);
}
export type Page = {
  side?: Side;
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
  preset?: unknown;
  roles?: unknown;
  defaultThinkingLevel?: unknown;
  provider?: string;
  hash?: string;
  message?: { role: string; content: unknown; provider?: string; model?: string; stopReason?: string; richText?: unknown; ompBotPromptChips?: unknown };
  customType?: string;
  data?: Marker;
  firstKeptEntryId?: string;
  method?: string;
  purpose?: string;
  summary?: string;
  stopReason?: string;
  tokensBefore?: number;
};

function compacted(row: Entry, answer: string, graph: Map<string, { parent: string | null }>) {
  if (!row.summary?.trim() || !row.firstKeptEntryId || !row.method ||
      !Number.isSafeInteger(row.tokensBefore) || row.tokensBefore! < 0) return false;
  // An existing entry from another fork is not a retained ancestor.
  for (let id: string | null = answer; id; id = graph.get(id)?.parent ?? null) {
    if (id === row.firstKeptEntryId) return true;
  }
  return false;
}
type Journal = Awaited<ReturnType<typeof scan>>;
function journalEntry({ bytes, graph }: Journal, id: string): Entry {
  const item = graph.get(id)!;
  return JSON.parse(bytes.toString("utf8", item.offset, item.end));
}

// Recovery and per-account usage must agree on the actual answered message.
// scan() has already rejected duplicate ids and forward or missing parents.
export function confirmedAnswer(binding: Binding, journal: Journal, receipt: string): Page["proof"] {
  const row = journalEntry(journal, receipt);
  const { data, customType } = row;
  if (row.type !== "custom" || data?.sdk !== binding.sdk || row.parentId !== (data.tip ?? data.answer)) return;
  const checkout = customType === checkoutType;
  if (data.reason !== undefined && (customType !== completeType || data.side !== undefined ||
      (data.reason !== "model_fallback" && data.reason !== "context_recovered"))) return;
  if (customType === maintenanceType) {
    if (typeof data.operation === "string" && data.operation && typeof data.before === "string" &&
        data.before && !data.tip && row.parentId === data.answer) return { ...data, receipt, checkout: false };
    return;
  }
  if ((!checkout && customType !== completeType) || data.operation !== undefined || data.before !== undefined) return;

  let expectedUsage: string | undefined, pinned: string | undefined;
  for (let id: string | null = row.parentId; id !== null;) {
    const entry = journalEntry(journal, id);
    if (entry.id === data.answer) {
      if (!canSelect(entry) || (!checkout && entry.type !== "message")) return;
      if (pinned && pinned !== entry.message?.provider) return;
      if ((data.reason || data.usage?.account !== undefined) && data.usage &&
          (typeof entry.message?.model !== "string" || data.usage.model !== entry.message.model)) return;
      return { ...data, receipt, checkout };
    }
    if (checkout) {
      if (entry.type !== "branch_summary" || entry.id !== data.tip || entry.parentId !== data.answer) return;
    } else if (entry.type === "credential_pin") {
      // recordCredentialPin runs after message persistence only on an account change.
      if (entry.parentId !== data.answer || typeof entry.provider !== "string" || !entry.provider ||
          typeof entry.hash !== "string" || !/^[a-f0-9]{64}$/.test(entry.hash)) return;
      pinned = entry.provider;
    } else if (entry.type === "compaction" && entry.id === data.tip && compacted(entry, data.answer, journal.graph)) {
      expectedUsage = "compaction:" + entry.method;
    } else if (entry.type === "model_usage" && expectedUsage && entry.purpose === expectedUsage &&
               entry.stopReason === "stop") {
      if (entry.parentId !== data.answer &&
          (!entry.parentId || journalEntry(journal, entry.parentId).type !== "credential_pin")) return;
      expectedUsage = undefined;
    } else if (!isReduction(entry)) return;
    id = entry.parentId;
  }
}

function text(content: unknown) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((x) => x?.type === "text" && typeof x.text === "string")
    .map((x) => x.text)
    .join("\n");
}

function visible(row: Entry): Message | undefined {
  const source: Entry["message"] = row.type === "message" ? row.message : skillDraft(row);
  if (!source) return;
  const { role, content } = source;
  if (role !== "assistant" && role !== "user") return;
  const value = role === "user" ? displayPrompt(text(content), source) : text(content);
  const message: Message = { id: row.id, role, text: prefix(value, 16384) };
  if (role === "user") message.chips = promptChips(source.ompBotPromptChips, message.text.length);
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
  const journal = await scan(directory, binding);
  const { bytes, graph, version, leaf: active } = journal;
  let leaf = active;
  const items: Message[] = [], ranges: Range[] = [];
  let size = 0, allowReceipt = true, earlier = false;
  let proof: Page["proof"], receipt: Range | undefined;
  while (leaf !== null) {
    const item = graph.get(leaf)!;
    const row = journalEntry(journal, leaf);
    if (allowReceipt && row.type === "custom" &&
        (row.customType === completeType || row.customType === checkoutType || row.customType === maintenanceType)) {
      allowReceipt = false;
      proof = confirmedAnswer(binding, journal, row.id);
      if (proof?.usage) receipt = [row.id, item.offset, item.end];
    }
    if (row.type === "message" || row.type === "compaction" || isReduction(row) || skillDraft(row)) allowReceipt = false;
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
    if (proof && !proof.checkout &&
        (!checkpointFound || (proof.operation ? proof.before !== checkpoint : !passedAnswer))) proof = undefined;
  }
  return { version, items: items.reverse(), proof, side: proof?.side, usage: publicUsage(proof?.usage), hint, checkpointFound, ...(earlier && { hasEarlier: true }) };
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
    let usage: Usage | undefined, side: Side | undefined;
    if (receipt) {
      const [id, start, stop] = receipt;
      const row: Entry = JSON.parse(decode.decode(bytes.subarray(start - from, stop - from)));
      if (row.id !== id || row.type !== "custom" || row.data?.sdk !== b.sdk ||
          (row.customType !== completeType && row.customType !== checkoutType && row.customType !== maintenanceType)) throw Error("mismatched_entry");
      usage = publicUsage(row.data.usage);
      side = row.data.side;
    }
    return { version, items, usage, side, ...(earlier && { hasEarlier: true }) };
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
    const visible = { version: page.version, items: page.items, ...(page.side && { side: page.side }), ...(page.usage && { usage: page.usage }), ...(page.hasEarlier && { hasEarlier: true as const }) };
    this.cache.delete(key);
    this.cache.set(key, visible);
    if (this.cache.size > 32) this.cache.delete(this.cache.keys().next().value!);
    return visible;
  }
}
