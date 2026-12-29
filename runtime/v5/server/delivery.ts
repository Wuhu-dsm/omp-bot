import { createHash } from "node:crypto";
import type { PromptChip, Request, State, Submit } from "../protocol.ts";
import type { Uploads } from "./uploads.ts";
import type { Prepare, Result, Key, PromptImage } from "../execution.ts";
import type { Page } from "@omp-bot/omp-adapter/history";
import type { Ledger } from "./ledger.ts";
import { unpack } from "./uploads.ts";
import { active } from "./migration.ts";

export type Task = {
  id: string;
  conversation: string;
  state: State;
  attempt: string | null;
  worker: string | null;
  input: string | Uint8Array | null;
  kind: "prompt" | "checkout";
  checkpoint: string | null;
  retryVersion: string | null;
  receipt: string | null;
  reason: string | null;
  seq: number;
};
// The same completion test must govern crash recovery and a later manual review.
export function receiptFor(task: Task, proof: Page["proof"]) {
  if (
    !proof ||
    proof.id !== task.id ||
    proof.attempt !== task.attempt ||
    proof.checkout !== (task.kind === "checkout")
  )
    return;
  if (proof.checkout && proof.answer !== JSON.parse(task.input as string).target) return;
  return proof.receipt;
}

type Target = { conversation: string; id: string };
type Change = Target & { request: string; text: string; chips?: PromptChip[]; keepImages?: number[] };
type Mode = "steer" | "followUp";
type Row = Task & { reason: Mode };
type Edit = { request: string; digest: string };
const queued = "state='queued' AND reason IN ('steer','followUp') AND worker IS NULL";
export const publicTask = ({ id, conversation, seq, reason, state }: Task) => ({ id, conversation, seq, reason, state });

function layout(text: string, imageCount: number, chips?: PromptChip[]) {
  if (!text && !imageCount) throw Error("invalid_request");
  let end = 0;
  const usedImages = new Set<number>();
  for (const part of chips ?? []) {
    if (part.offset < end || part.offset + part.length > text.length) throw Error("invalid_request");
    end = part.offset + part.length;
    const index = part.imageIndex;
    if (/[\uDC00-\uDFFF]/.test(text.charAt(part.offset)) || /[\uDC00-\uDFFF]/.test(text.charAt(end)) ||
        (index === undefined && part.label.startsWith("〔图片 #")) ||
        (!part.length && part.label.startsWith("〔粘贴 #"))) throw Error("attachment_unavailable");
    const ref = part.reference;
    if (!!ref !== part.label.startsWith("〔引用 #")) throw Error("attachment_unavailable");
    if (ref) {
      const value = text.slice(part.offset, end);
      const prefix = ref.kind === "chat" ? "session://" : ref.kind === "file" ? "@" : "@" + ref.kind + ":";
      if (!value.startsWith(prefix) || value.length <= prefix.length || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value) ||
          (ref.kind === "s" && (!/^[\p{L}\p{Nd}_-]{1,48}$/u.test(ref.title) || value !== prefix + ref.title)))
        throw Error("attachment_unavailable");
    }
    if (index !== undefined) {
      if (index >= imageCount || usedImages.has(index) || part.length !== 0 || !part.label.startsWith("〔图片 #"))
        throw Error("attachment_unavailable");
      usedImages.add(index);
    }
  }
  return chips;
}

export function admission(intent: Submit, images?: PromptImage[]) {
  const { conversation, version } = intent;
  const checkout = "target" in intent;
  const kind = checkout ? "checkout" : "prompt";
  const text = checkout ? JSON.stringify({ target: intent.target, version }) : intent.text;
  const mode = checkout ? undefined : intent.mode;
  const chips = checkout ? undefined : layout(text, images?.length ?? 0, intent.chips);
  const pending = !checkout && (images || version || chips)
    ? Buffer.from(JSON.stringify({ input: text, images, sourceVersion: version, chips })) : text;
  const digest = createHash("sha256")
    .update(JSON.stringify(version ? [conversation, kind, text, version] : [conversation, text]))
    .update(images ? JSON.stringify(images) : "")
    .update(checkout ? "" : mode ?? intent.retryOf ?? "")
    .update(chips ? JSON.stringify(chips) : "")
    .digest("hex");
  return { checkout, kind, mode, pending, digest };
}

export function payload(task: Task): Pick<Prepare, "input" | "images" | "mode" | "chips"> {
  const { input, images, chips } = unpack(task.input!);
  const mode = task.reason === "steer" || task.reason === "followUp" ? task.reason : undefined;
  return { input, images, mode, chips };
}

export class Delivery {
  constructor(private ledger: Ledger) {}

  list(conversation: string) {
    const db = this.ledger.db;
    const parent = db.query<Task, [string]>(`SELECT id,conversation,seq,reason,state FROM runs WHERE conversation=? AND state IN ${active}`).get(conversation);
    const items = [];
    for (const row of db.query<Row, [string]>(`SELECT id,reason,input FROM runs WHERE conversation=? AND ${queued} ORDER BY seq`).iterate(conversation)) {
      const value = unpack(row.input!);
      items.push({ id: row.id, mode: row.reason, text: value.input, images: value.images?.length ?? 0, chips: value.chips });
    }
    if (items.length > 32 || Buffer.byteLength(JSON.stringify(items)) > 420 * 1024) throw Error("busy");
    return { items, active: parent ? publicTask(parent) : undefined };
  }

  add(intent: { conversation: string; request: string; text: string; mode: Mode; version?: string; chips?: PromptChip[] },
      validate: (version: string) => void, images?: PromptImage[]) {
    return this.ledger.db.transaction(() => {
      const result = this.ledger.submit(intent, version => {
        // The current writer may already have appended to its own journal. Its admitted
        // version is still valid while that exact prompt owns the single-writer lease.
        const owner = this.ledger.db.query<Pick<Task, "input">, [string]>(
          "SELECT input FROM runs WHERE conversation=? AND kind='prompt' AND state IN ('running','waiting')",
        ).get(intent.conversation);
        if (!owner?.input || unpack(owner.input).sourceVersion !== version) validate(version);
      }, images);
      this.list(intent.conversation);
      return result;
    }).immediate();
  }

  private find({ id, conversation }: Target) {
    const row = this.ledger.db.query<Row, [string, string]>(
      `SELECT * FROM runs WHERE id=? AND conversation=? AND ${queued}`).get(id, conversation);
    if (!row || !row.input) throw Error("not_found");
    return row;
  }

  edit(change: Change, append: PromptImage[] = []) {
    const { request, text, id, conversation } = change;
    const db = this.ledger.db;
    db.transaction(() => {
      const prior = unpack(this.find(change).input!) as ReturnType<typeof unpack> & { edits?: Edit[] };
      const { chips, keepImages } = change;
      const payload = keepImages ? [text, append, chips, keepImages] : chips ? [text, append, chips] : [text, append];
      const digest = new Bun.SHA256().update(JSON.stringify(payload)).digest("hex");
      const edits = prior.edits ?? [], match = edits.find(e => e.request === request);
      if (match && match.digest !== digest) throw Error("request_conflict");
      if (match) return;
      const existing = prior.images ?? [];
      if (keepImages?.some((index, i) => index >= existing.length || (i > 0 && index <= keepImages[i - 1]!)))
        throw Error("attachment_unavailable");
      const images = [...(keepImages?.map(index => existing[index]!) ?? existing), ...append];
      layout(text, images.length, chips);
      this.ledger.checkReferences(text, chips);
      if (images.length > 16 || images.reduce((n, image) => n + Buffer.byteLength(image.data, "base64"), 0) > 20 * 1024 * 1024)
        throw Error("attachment_unavailable");
      if (edits.length >= 128) throw Error("busy");
      edits.push({ request, digest });
      const input = Buffer.from(JSON.stringify({ input: text, images: images.length ? images : undefined,
        edits, sourceVersion: prior.sourceVersion, chips }));
      db.run("UPDATE runs SET input=? WHERE id=?", [input, id]);
      this.list(conversation);
    }).immediate();
  }

  remove(target: Target) {
    this.ledger.cancel(this.find(target).id);
  }

  advance(target: Target) {
    this.find(target);
    this.ledger.db.run("UPDATE runs SET reason='steer' WHERE id=?", [target.id]);
  }

  retry({ id, conversation, request, version }: Target & { request: string; version?: string }, validate?: (v: string) => void) {
    const row = this.ledger.get(id);
    if (!row || row.conversation !== conversation || row.kind !== "prompt" || row.state !== "failed" || !row.input)
      throw Error("unsafe_retry");
    // Preserve untouched follow-ups. A more recent turn, branch change or retry fences this failure.
    if (!this.ledger.lookup(request) && this.ledger.db.query(
      `SELECT 1 FROM runs WHERE conversation=? AND seq>? AND
       NOT (state='queued' AND coalesce(reason,'') IN ('steer','followUp') AND worker IS NULL) LIMIT 1`,
    ).get(conversation, row.seq)) throw Error("unsafe_retry");
    const { input, images, chips } = unpack(row.input);
    return this.ledger.submit({ conversation, request, version, text: input, retryOf: id, chips }, validate, images);
  }

  // A steer joins an executing attempt. The pending row is fenced *before* writing to the
  // socket. Only a matching, known result can retire it or prove it was never delivered.
  claim(target: Target, worker: string): Prepare | undefined {
    const db = this.ledger.db;
    return db.transaction(() => {
      const row = this.find(target);
      if (row.reason !== "steer") return;
      const parent = db.query<Key, [string, string]>(
        "SELECT id,attempt FROM runs WHERE conversation=? AND worker=? AND state='running' AND kind='prompt'",
      ).get(target.conversation, worker);
      if (!parent) return;
      const attempt = crypto.randomUUID();
      const { input, images, chips } = unpack(row.input!);
      db.run("UPDATE runs SET worker=?,attempt=? WHERE id=?", [parent.attempt, attempt, target.id]);
      return { ...target, attempt, parent, input, images, chips, binding: null };
    }).immediate();
  }
}

export function finishDelivery(ledger: Ledger, key: Key, result: Result) {
  const db = ledger.db;
  const children = db.query<{ id: string }, [string]>(
    "SELECT id FROM runs WHERE state='queued' AND reason='steer' AND worker=? ORDER BY seq",
  ).all(key.attempt);
  for (const { id } of children) {
    if (result.joined && !result.joined.includes(id)) {
      db.run("UPDATE runs SET worker=NULL,attempt=NULL WHERE id=?", [id]);
      continue;
    }
    const confirmed = result.state === "completed" && result.joined?.includes(id);
    const cancelled = result.state === "cancelled" && !!result.joined;
    const state = confirmed ? "completed" : cancelled ? "cancelled" : "uncertain";
    db.run(`UPDATE runs SET state=?, input=CASE WHEN ?='uncertain' THEN input END,
      reason=?,receipt=? WHERE id=?`, [state, state, state === "uncertain" ? "owner_lost" : null,
      confirmed ? result.receipt! : null, id]);
  }
  return children.map(row => row.id);
}


type QueueCommand = Extract<Request, { method: `queue.${string}` | "runs.retry" }>;
export function queueCommand(q: QueueCommand, queue: Delivery, model: string | undefined, uploads: Uploads | undefined,
  validate: (version: string) => void, changed: (id: string, steer: boolean) => void) {
  const { conversation } = q.params;
  if (q.method === "queue.list") return queue.list(conversation);
  if (q.method === "queue.remove") {
    queue.remove(q.params);
    changed(q.params.id, false);
  } else {
    if (!model || q.method === "queue.add" && q.params.model && q.params.model !== model) {
      uploads?.clear();
      throw Error("not_configured");
    }
    if (q.method === "runs.retry") {
      const result = queue.retry(q.params, validate);
      if (!result.duplicate) changed(result.id, false);
      return result;
    }
    if (q.method === "queue.advance") {
      queue.advance(q.params);
      changed(q.params.id, true);
    } else {
      const { request, images } = q.params;
      const selected = images && uploads?.take(conversation, request, images);
      if (images && !selected) throw Error("attachment_unavailable");
      if (!images) uploads?.clear();
      if (q.method === "queue.edit") {
        queue.edit(q.params, selected);
        changed(q.params.id, false);
      } else {
        const result = queue.add(q.params, validate, selected);
        if (!result.duplicate) changed(result.id, q.params.mode === "steer");
      }
    }
  }
  return queue.list(conversation);
}
