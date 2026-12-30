import type { ReferenceAPI } from "./references.ts";
import type { Secret, ProtectedAPI } from "./protected-input.ts";
import type { AsideAPI } from "./aside.ts";
import type { InputAPI } from "./submission.ts";
import type { PromptChip } from "./prompt-chips.ts";
import type { PromptImage } from "./model.ts";
import { scan, type Binding } from "./journal.ts";

type Mention = { type: "mention"; category: string; label: string; url: string };
type Model = { type: "model"; selector: string; name: string };
type Part = string | Secret | Mention | Model | { type: "image"; n: number; dims?: { w: number; h: number } }
  | { type: "paste"; n: number; content: string[]; wrapped: boolean };
type Block = { type: "text"; text: string } | PromptImage;
export type User = {
  role: "user"; timestamp: number; content: Block[]; richText?: Part[];
  ompBotPromptChips?: PromptChip[]; ompBotAside?: true;
};
type Branch = { getBranch(): unknown[] };
export type RichSDK = AsideAPI & InputAPI & ProtectedAPI & ReferenceAPI & {
  buildSessionContext(entries: unknown[], leaf?: string | null): { messages: Turn[] };
  SessionAtomRefs: new () => {
    syncFromBranch(entries: unknown[]): void;
    bindSubmission(parts: Part[], images: PromptImage[]): { richText: Part[] };
  };
  typedRichTextRanges(text: string, options: {
    mentionHost: { sessionTitle(): string };
    resolveModel(selector: string): Omit<Model, "type">;
  }): { from: number; to: number; atom: Mention | Model }[];
  richTextToPlainCopy(parts: Part[]): string;
  readImageHeaderDimensions(bytes: Uint8Array): { width: number; height: number } | undefined;
  btwPromptMessage(question: string, images: PromptImage[], flags: { inject: boolean; working?: boolean }, timestamp: number): User;
  createSessionDateCwdReminderJournal(store: Branch): { load(): { reminder: string }[] };
  isDateCwdReminderControl(message: unknown): boolean;
};

// Preserve selection order, chip ranges and unbound rich atoms. The session
// allocates refs once, after applying its normal input policy. In private
// chat, unwrapped paste protects literal text from shortcut parsing.
export function draft(sdk: RichSDK, text: string, images: PromptImage[] = [], chips: PromptChip[] = [], literalText = false, secrets?: Map<string, Secret>) {
  const parts: Part[] = [], ordered: PromptImage[] = [];
  // In partially tagged legacy records keep the original image slots.
  const partial = chips.filter(c => c.imageIndex !== undefined).length < images.length;
  if (partial) ordered.push(...images);
  const used = new Set<number>();
  let cursor = 0, pastes = 0, gap = "";
  const literal = (s: string) => { if (s) parts.push(literalText ? { type: "paste", n: ++pastes, content: [s], wrapped: false } : s); };
  const local = chips.map(chip => {
    // A selected document is ordinary inline text. Only a collapsed paste has ATT semantics.
    const index = chip.imageIndex;
    const protectedRef = chip.reference?.kind === "s" && chip.reference.grant ? chip.reference : undefined;
    const ref = chip.reference?.kind !== "file" && chip.reference?.kind !== "s" ? chip.reference : undefined;
    if (index === undefined && !ref && !protectedRef && !chip.label.startsWith("〔粘贴 #")) return chip;
    literal(gap + text.slice(cursor, chip.offset));
    cursor = chip.offset + chip.length;
    gap = " "; // The TUI composer leaves one separator after an inserted atom.
    if (chip.verbatim) {
      parts.push({ type: "paste", n: ++pastes, content: [text.slice(chip.offset, cursor)], wrapped: false });
      gap = "";
      return chip;
    }
    if (protectedRef) {
      const atom = secrets?.get(protectedRef.grant!);
      if (!atom) throw Error("attachment_unavailable");
      parts.push(atom);
      gap = "";
      // Admission checked the full SDK replacement. Keep its separator outside the ephemeral atom.
      const alias = text.slice(chip.offset, cursor);
      cursor = chip.offset + alias.trimEnd().length;
      return { ...chip, reference: { kind: "s" as const, title: protectedRef.title }, alias };
    }
    if (ref) {
      // Only the selected span is parsed. The completion suffix remains literal.
      const raw = text.slice(chip.offset, cursor);
      const ranges = sdk.typedRichTextRanges(raw, {
        mentionHost: { sessionTitle: () => ref.title },
        resolveModel: selector => ({ selector, name: ref.title }),
      });
      const match = ranges[0];
      if (ranges.length !== 1 || match?.from !== 0 || raw.slice(match.to).trim()) throw Error("attachment_unavailable");
      parts.push(match.atom);
      cursor = chip.offset + match.to;
      gap = "";
      return { ...chip, reference: { kind: ref.kind, title: ref.title }, ...(ref.kind === "chat" && { exactChatText: true }) };
    }
    if (index === undefined) {
      parts.push({ type: "paste", n: ++pastes, content: [text.slice(chip.offset, cursor)], wrapped: true });
      return chip;
    }
    const image = images[index];
    if (!image || used.has(index)) throw Error("attachment_unavailable");
    used.add(index);
    const size = sdk.readImageHeaderDimensions(Buffer.from(image.data, "base64"));
    const n = partial ? index + 1 : ordered.push(image);
    parts.push({ type: "image", n, ...(size && { dims: { w: size.width, h: size.height } }) });
    return { ...chip, imageIndex: n - 1 };
  });
  const rich = parts.length > 0 || literalText;
  if (rich) literal(gap + text.slice(cursor));
  const visible = local.filter(c => !c.verbatim);
  return { richText: rich ? parts : undefined, images: ordered, chips: visible.length ? visible : undefined };
}

// Literal-only legacy chat cannot use prompt(): it auto-reads @files. Let
// the SDK bind this turn from the active branch, including after a rewind.
export function composeTurn(sdk: RichSDK, store: Branch, aside = false, secrets?: Map<string, Secret>) {
  let refs: InstanceType<RichSDK["SessionAtomRefs"]> | undefined;
  const prepare = (text: string, images: PromptImage[] = [], chips?: PromptChip[], literal = false) => {
    const value = draft(sdk, text, images, chips?.filter(c => !c.verbatim), literal, secrets);
    if (value.richText) {
      if (!refs) {
        refs = new sdk.SessionAtomRefs();
        refs.syncFromBranch(store.getBranch());
      }
      value.richText = refs.bindSubmission(value.richText, value.images).richText;
    }
    return value;
  };
  const user = (text: string, images: PromptImage[] = [], chips?: PromptChip[]): User => {
    const message: User = { role: "user", timestamp: Date.now(), content: [{ type: "text", text }, ...images] };
    if (aside) message.ompBotAside = true;
    if (!chips?.length) return message;
    const value = prepare(text, images, chips);
    message.ompBotPromptChips = value.chips;
    if (!value.richText) return message;
    const richText = value.richText;
    message.richText = richText;
    message.content = [{ type: "text", text: sdk.richTextToPlainCopy(richText) }, ...value.images];
    return message;
  };
  // TUI follow-ups bind when queued and bind again after withdrawal and
  // editing. A saved desktop edit reaches the SDK only when dispatchable.
  // Replay the withdrawn shapes on a fresh SDK allocator. The session honors
  // these already-bound references and advances its own branch counters.
  const rebind = (value: ReturnType<typeof draft>, replaced?: ("image" | "paste")[][]) => {
    if (!value.richText || !replaced?.length) return value;
    const allocator = new sdk.SessionAtomRefs();
    allocator.syncFromBranch(store.getBranch());
    for (const version of replaced) {
      let images = 0, pastes = 0;
      allocator.bindSubmission(version.map((type): Part => type === "image" ?
        { type, n: ++images } : { type, n: ++pastes, content: [], wrapped: true }), []);
    }
    value.richText = allocator.bindSubmission(value.richText, value.images).richText;
    return value;
  };
  return Object.assign(user, { prepare, rebind });
}

type Turn = { role: string; timestamp: number; content: string | Block[]; ompBotAside?: true; ompBotPromptChips?: unknown };

// Resolve the SDK's active model branch without opening a writer. Only a running
// parent needs its in-memory branch: its first prompt may still be unflushed.
type Active = { busy: boolean; invalid: boolean; binding: Binding; store: Branch };
export async function mainContext(sdk: RichSDK, directory: string, binding: Binding | null, active?: Active) {
  if (!binding) return [];
  const entries = active?.busy && !active.invalid && active.binding.sdk === binding.sdk &&
    active.binding.file === binding.file ? active.store.getBranch() : undefined;
  const build = async () => {
    const { bytes, graph, leaf } = await scan(directory, binding);
    const rows = Array.from(graph.values(), p => JSON.parse(bytes.toString("utf8", p.offset, p.end)));
    return sdk.buildSessionContext(rows, leaf);
  };
  const { messages } = entries ? sdk.buildSessionContext(entries) : await build();
  const result: Turn[] = [];
  for (const m of messages) {
    if ((m.role !== "user" && m.role !== "assistant") || sdk.isDateCwdReminderControl(m)) continue;
    const content: Block[] = typeof m.content === "string" ? [{ type: "text", text: m.content }]
      : m.content.filter(b => b.type === "text" && b.text.length > 0);
    if (content.length) result.push({ role: m.role, timestamp: m.timestamp, content });
  }
  return result;
}

// The SDK has already projected richText via convertToLlm. Never send local display
// annotations or the SDK's journaled workspace reminder through the provider boundary.
export type AsideView = { main?: Turn[] };
export function providerProjection(sdk: RichSDK, store: Branch, view: AsideView, project = false) {
  const journal = sdk.createSessionDateCwdReminderJournal(store);
  return (input: unknown) => {
    const context = input as { messages: Turn[] };
    if (project && !view.main) {
      const messages = context.messages.map(m => {
        if (m.ompBotPromptChips === undefined) return m;
        const { ompBotPromptChips: _chips, ...rest } = m;
        return rest;
      });
      return { ...context, messages };
    }
    const reminders = new Set(journal.load().map(p => p.reminder));
    const messages = context.messages.filter(m => !sdk.isDateCwdReminderControl(m)).map(m => {
      if (m.role !== "user") return m;
      const { ompBotAside, ompBotPromptChips: _chips, ...turn } = m;
      const blocks: Block[] = typeof turn.content === "string" ? [{ type: "text", text: turn.content }] : turn.content;
      const head = blocks[0];
      if (blocks.length > 1 && head?.type === "text" && reminders.has(head.text)) turn.content = blocks.slice(1);
      if (!ompBotAside) return turn;
      if (!Array.isArray(turn.content) || turn.content[0]?.type !== "text") throw Error("invalid_side_turn");
      const images = turn.content.filter((b): b is PromptImage => b.type === "image");
      return sdk.btwPromptMessage(turn.content[0].text, images, { inject: true }, turn.timestamp);
    });
    return view.main ? { ...context, tools: [], messages: [...view.main, ...messages] } : { ...context, messages };
  };
}
