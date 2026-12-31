import { draftBinding } from "../model-center.ts";
import { createHash } from "node:crypto";
import type { PromptChip, Request, State, Submit } from "../protocol.ts";
import type { Uploads } from "./uploads.ts";
import type { Prepare, Result, Key, PromptImage } from "../execution.ts";
import type { Page } from "@omp-bot/omp-adapter/history";
import type { Ledger } from "./ledger.ts";
import { unpack } from "./uploads.ts";
import { active, retentionMs } from "./migration.ts";

export type Choice = { model?: string; effort?: string; account?: string };
export const targets = " LEFT JOIN model_choices ON scope='run' AND subject=runs.id ";
export function chosen(task: { model?: string | null; effort?: string | null }): Choice {
  return { ...task.model && { model: task.model }, ...task.effort && { effort: task.effort } };
}
export type Task = {
  model?: string | null;
  effort?: string | null;
  account?: string | null;
  id: string;
  conversation: string;
  state: State;
  attempt: string | null;
  worker: string | null;
  input: string | Uint8Array | null;
  kind: "prompt" | "checkout" | "maintenance" | "local";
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
    proof.checkout !== (task.kind === "checkout") ||
    !!proof.operation !== (task.kind === "maintenance" || task.kind === "local")
  )
    return;
  if (proof.operation && (!task.input || proof.operation !== JSON.parse(task.input as string).operation ||
      proof.before !== task.checkpoint)) return;
  if (proof.checkout && proof.answer !== JSON.parse(task.input as string).target) return;
  return proof.receipt;
}

type Target = { conversation: string; id: string };
type Change = Target & { request: string; text: string; chips?: PromptChip[]; keepImages?: number[] };
type Mode = "steer" | "followUp";
type Row = Task & { reason: Mode };
type Edit = { request: string; digest: string };
// A protected reference needs a fresh tool-free turn. The active SDK
// session cannot borrow another submission's authorization.
const protectedTurn = (chips?: PromptChip[]) => chips?.some(chip => chip.reference?.grant);
const pendingModes = "('steer','followUp')";
const queued = `state='queued' AND reason IN ${pendingModes} AND worker IS NULL`;
const withdrawnPending = (row: string) =>
  `${row}.state='cancelled' AND ${row}.worker IS NULL AND coalesce(${row}.reason,'') IN ${pendingModes}`;
export const sidebarState = `CASE WHEN ${withdrawnPending("r")} THEN (
  SELECT prior.state FROM runs prior
  LEFT JOIN runs owner ON owner.attempt=prior.worker AND owner.conversation=prior.conversation
  WHERE prior.conversation=r.conversation AND prior.seq<r.seq AND NOT (${withdrawnPending("prior")})
  ORDER BY (prior.state='uncertain') DESC, (prior.state IN ${active}) DESC,
    coalesce(owner.seq,prior.seq) DESC, prior.seq DESC LIMIT 1
) END`;
export const publicTask = ({ id, conversation, seq, reason, state, model, effort }: Task) =>
  ({ id, conversation, seq, reason, state, ...chosen({ model, effort }) });

function layout(text: string, imageCount: number, chips?: PromptChip[]) {
  if (!text && !imageCount) throw Error("invalid_request");
  let end = 0;
  const usedImages = new Set<number>(), keys = new Set<string>();
  for (const part of chips ?? []) {
    if (part.offset < end || part.offset + part.length > text.length) throw Error("invalid_request");
    end = part.offset + part.length;
    const index = part.imageIndex;
    if (part.verbatim && !part.label.startsWith("〔粘贴 #")) throw Error("attachment_unavailable");
    if (part.imageKey !== undefined) {
      const key = part.imageKey.toLowerCase();
      if (index === undefined || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(key) || keys.has(key))
        throw Error("attachment_unavailable");
      keys.add(key);
    }
    if (/[\uDC00-\uDFFF]/.test(text.charAt(part.offset)) || /[\uDC00-\uDFFF]/.test(text.charAt(end)) ||
        (index === undefined && part.label.startsWith("〔图片 #")) ||
        (!part.length && part.label.startsWith("〔粘贴 #"))) throw Error("attachment_unavailable");
    const ref = part.reference;
    if (!!ref !== part.label.startsWith("〔引用 #")) throw Error("attachment_unavailable");
    if (ref) {
      const value = text.slice(part.offset, end);
      if (ref.generation && ref.kind !== "int") throw Error("attachment_unavailable");
      // Other object selections were checked against live SDK results before admission.
      if (!value.trim() || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value) ||
          (ref.kind === "s" && !/^[\p{L}\p{Nd}_-]{1,48}$/u.test(ref.title)))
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
  const prompt = "text" in intent, checkout = "target" in intent;
  const kind = prompt ? "prompt" : checkout ? "checkout" :
    intent.operation === "compact" || intent.operation === "handoff" ? "maintenance" : "local";
  const text = prompt ? intent.text : JSON.stringify(checkout
    ? { target: intent.target, version, ...(intent.summarize && { summarize: true }) }
    : { operation: intent.operation, argument: intent.argument, version });
  const mode = prompt ? intent.mode : undefined;
  const chips = prompt ? layout(text, images?.length ?? 0, intent.chips) : undefined;
  const { working, taskModel } = prompt ? intent : {};
  const pending = prompt && (images || version || chips || working || taskModel)
    ? Buffer.from(JSON.stringify({ input: text, images, sourceVersion: version, chips, working, taskModel })) : text;
  const digest = createHash("sha256")
    .update(JSON.stringify(version ? [conversation, kind, text, version] : [conversation, text]))
    .update(images ? JSON.stringify(images) : "")
    .update(prompt ? mode ?? intent.retryOf ?? "" : "")
    .update(working ? "working" : "")
    .update(taskModel ? JSON.stringify({ taskModel }) : "")
    .update(chips ? JSON.stringify(chips) : "")
    .update((intent.model || intent.effort) ? JSON.stringify([intent.model, intent.effort]) : "")
    .digest("hex");
  return { exclusive: !prompt, kind, mode, pending, digest };
}

export function pendingEdit(db: Ledger["db"], conversation: string) {
  const row = db.query<{ model: string; effort: string | null; account: string | null; session: string | null }, [string]>(
    "SELECT model,effort,account,session FROM model_choices WHERE scope='edit' AND subject=?",
  ).get(conversation);
  if (row) return { model: row.model, effort: row.effort ?? undefined, account: row.account ?? undefined,
    ...row.session !== null && draftBinding.parse(JSON.parse(row.session)) };
}

export function payload(task: Task): Pick<Prepare, "working" | "taskModel" | "input" | "images" | "mode" | "chips" | "replaced" | "model" | "effort" | "account"> {
  const { input, images, chips, replaced, working, taskModel } = unpack(task.input!);
  const mode = task.reason === "steer" || task.reason === "followUp" ? task.reason : undefined;
  return { input, images, mode, chips, replaced, working, taskModel, ...chosen(task), account: task.account ?? undefined };
}

export class Delivery {
  constructor(private ledger: Ledger) {}

  sidebarSummary(conversation: string) {
    const row = this.ledger.db.query<{ id: string; state: State | null }, [string]>(
      `SELECT r.id,${sidebarState} AS state FROM runs r WHERE r.conversation=? ORDER BY r.seq DESC LIMIT 1`,
    ).get(conversation);
    return row?.state ? { id: row.id, state: row.state } : undefined;
  }

  list(conversation: string) {
    const db = this.ledger.db;
    const parent = db.query<Task, [string]>(`SELECT id,conversation,seq,reason,state,model,effort FROM runs ${targets} WHERE conversation=? AND state IN ${active}`).get(conversation);
    const items = [];
    for (const row of db.query<Row, [string]>(`SELECT id,reason,input,model,effort FROM runs ${targets} WHERE conversation=? AND ${queued} ORDER BY seq`).iterate(conversation)) {
      const value = unpack(row.input!);
      items.push({ ...chosen(row), id: row.id, mode: row.reason, text: value.input, images: value.images?.length ?? 0, chips: value.chips });
    }
    if (items.length > 32 || Buffer.byteLength(JSON.stringify(items)) > 420 * 1024) throw Error("busy");
    return { items, active: parent ? publicTask(parent) : undefined };
  }

  add(intent: Choice & { conversation: string; request: string; text: string; mode: Mode; version?: string; chips?: PromptChip[] },
      validate: (version: string) => void, images?: PromptImage[], resolved?: Choice) {
    if (intent.mode === "steer" && protectedTurn(intent.chips)) throw Error("attachment_unavailable");
    return this.ledger.db.transaction(() => {
      const result = this.ledger.submit(intent, version => {
        // The current writer may already have appended to its own journal. Its admitted
        // version is still valid while that exact prompt owns the single-writer lease.
        const owner = this.ledger.db.query<Pick<Task, "input">, [string]>(
          "SELECT input FROM runs WHERE conversation=? AND kind='prompt' AND state IN ('running','waiting')",
        ).get(intent.conversation);
        if (!owner?.input || unpack(owner.input).sourceVersion !== version) validate(version);
      }, images, resolved);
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
    return db.transaction(() => {
      const row = this.find(change);
      const prior = unpack(row.input!) as ReturnType<typeof unpack> & { edits?: Edit[] };
      const { chips, keepImages } = change;
      const payload = keepImages ? [text, append, chips, keepImages] : chips ? [text, append, chips] : [text, append];
      const digest = new Bun.SHA256().update(JSON.stringify(payload)).digest("hex");
      const edits = prior.edits ?? [], match = edits.find(e => e.request === request);
      if (match && match.digest !== digest) throw Error("request_conflict");
      if (match) return false;
      if (row.reason === "steer" && protectedTurn(chips)) throw Error("attachment_unavailable");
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
      // Keep only the kinds of previously bound atoms, never content from the old draft.
      const replaced = prior.replaced ?? [];
      const atoms = prior.chips?.flatMap<"image" | "paste">(chip =>
        chip.imageIndex !== undefined ? ["image"] : !chip.verbatim && chip.label.startsWith("〔粘贴 #") ? ["paste"] : []);
      if (atoms?.length) replaced.push(atoms);
      const input = Buffer.from(JSON.stringify({ input: text, images: images.length ? images : undefined,
        edits, taskModel: prior.taskModel, sourceVersion: prior.sourceVersion, chips, replaced: replaced.length ? replaced : undefined }));
      db.run("UPDATE runs SET input=? WHERE id=?", [input, id]);
      this.list(conversation);
      return true;
    }).immediate();
  }

  remove(target: Target) {
    this.ledger.cancel(this.find(target).id);
  }

  advance(target: Target) {
    const pending = unpack(this.find(target).input!);
    if (protectedTurn(pending.chips)) throw Error("attachment_unavailable");
    const owner = this.ledger.db.query<Task, [string]>(
      `SELECT id,input,model,effort,account FROM runs ${targets} WHERE conversation=? AND state IN ${active}`,
    ).get(target.conversation);
    const queuedItem = this.ledger.get(target.id)!;
    if (owner && (owner.model !== queuedItem.model || owner.effort !== queuedItem.effort || owner.account !== queuedItem.account ||
        pending.taskModel !== (owner.input ? unpack(owner.input).taskModel : undefined)))
      throw Error("request_conflict");
    this.ledger.db.run("UPDATE runs SET reason='steer' WHERE id=?", [target.id]);
  }

  retry({ id, conversation, request, version }: Target & { request: string; version?: string }, validate?: (v: string) => void) {
    const row = this.ledger.get(id);
    if (!row || row.conversation !== conversation || row.kind !== "prompt" || row.state !== "failed" || !row.input)
      throw Error("unsafe_retry");
    // Preserve untouched follow-ups. A more recent turn, branch change or retry fences this failure.
    if (!this.ledger.lookup(request) && this.ledger.db.query(
      `SELECT 1 FROM runs WHERE conversation=? AND seq>? AND
       NOT (state='queued' AND coalesce(reason,'') IN ${pendingModes} AND worker IS NULL) LIMIT 1`,
    ).get(conversation, row.seq)) throw Error("unsafe_retry");
    const { input, images, chips, taskModel } = unpack(row.input);
    const choice = chosen(row);
    return this.ledger.submit({ ...choice, conversation, request, version, text: input, retryOf: id, chips, taskModel },
      validate, images, { ...choice, account: row.account ?? undefined });
  }

  // A steer joins an executing attempt. The pending row is fenced *before* writing to the
  // socket. Only a matching, known result can retire it or prove it was never delivered.
  claim(target: Target, worker: string): Prepare | undefined {
    const db = this.ledger.db;
    return db.transaction(() => {
      const row = this.find(target);
      if (row.reason !== "steer") return;
      const parent = db.query<Key & Choice, [string, string]>(
        "SELECT id,attempt,model,effort,account FROM runs " + targets +
        "WHERE conversation=? AND worker=? AND state IN ('running','waiting') AND kind='prompt'",
      ).get(target.conversation, worker);
      if (!parent) return;
      const pending = this.ledger.get(target.id)!;
      if (parent.model !== pending.model || parent.effort !== pending.effort || parent.account !== pending.account) return;
      const attempt = crypto.randomUUID();
      const { input, images, chips, replaced } = unpack(row.input!);
      if (protectedTurn(chips)) return;
      db.run("UPDATE runs SET worker=?,attempt=? WHERE id=?", [parent.attempt, attempt, target.id]);
      return { ...target, attempt, parent: { id: parent.id, attempt: parent.attempt }, input, images, chips, replaced, binding: null };
    }).immediate();
  }
}

export function finishDelivery(ledger: Ledger, key: Key, result: Result) {
  const db = ledger.db;
  const children = db.query<{ id: string }, [string]>(
    "SELECT id FROM runs WHERE state='queued' AND reason='steer' AND worker=? ORDER BY seq",
  ).all(key.attempt);
  if (!children.length) return [];
  type Outcome = "completed" | "cancelled" | "failed" | "uncertain";
  const outcomes = new Map<string, Outcome>();
  const mark = (ids: string[] | undefined, state: Outcome) => {
    for (const id of ids ?? []) outcomes.set(id, outcomes.has(id) ? "uncertain" : state);
  };
  // Only live, successful settlement has a complete list. A recovered parent
  // receipt alone says nothing about steering. Repeated or conflicting IDs
  // never make the corresponding task eligible for delivery again.
  const verified = result.state === "completed" && result.joined !== undefined;
  if (verified) {
    mark(result.joined, "completed");
    mark(result.consumed, "cancelled");
    mark(result.rejected, "failed");
  }
  for (const { id } of children) {
    const state = verified ? outcomes.get(id) : "uncertain";
    if (!state) {
      db.run("UPDATE runs SET worker=NULL,attempt=NULL WHERE id=?", [id]);
      continue;
    }
    const reason = state === "uncertain" ? "owner_lost" : state === "failed" ? "input_unavailable" : null;
    db.run(`UPDATE runs SET state=?, input=CASE WHEN ? IN ('completed','cancelled') THEN NULL ELSE input END,
      reason=?,receipt=?,inputExpiresAt=? WHERE id=?`, [state, state, reason,
      state === "completed" ? result.receipt! : null, state === "failed" ? Date.now() + retentionMs : null, id]);
  }
  return children.map(row => row.id);
}


type QueueCommand = Extract<Request, { method: `queue.${string}` | "runs.retry" }>;
export function queueCommand(q: QueueCommand, queue: Delivery, configured: boolean, uploads: Uploads | undefined,
  validate: (version: string) => void, changed: (id: string, steer: boolean) => void, resolved?: Choice) {
  const { conversation } = q.params;
  if (q.method === "queue.list") return queue.list(conversation);
  if (q.method === "queue.remove") {
    queue.remove(q.params);
    changed(q.params.id, false);
  } else {
    if (!configured) {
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
        if (queue.edit(q.params, selected)) changed(q.params.id, false);
      } else {
        const result = queue.add(q.params, validate, selected, resolved);
        if (!result.duplicate) changed(result.id, q.params.mode === "steer");
      }
    }
  }
  return queue.list(conversation);
}
