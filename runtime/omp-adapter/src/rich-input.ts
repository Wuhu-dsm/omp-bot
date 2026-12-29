import type { PromptChip } from "./prompt-chips.ts";
import type { PromptImage } from "./model.ts";
import { scan, type Binding } from "./journal.ts";

type Mention = { type: "mention"; category: string; label: string; url: string };
type Model = { type: "model"; selector: string; name: string };
type Part = string | Mention | Model | { type: "image"; n: number; dims?: { w: number; h: number } }
  | { type: "paste"; n: number; content: string[]; wrapped: true };
type Block = { type: "text"; text: string } | PromptImage;
export type User = {
  role: "user"; timestamp: number; content: Block[]; richText?: Part[];
  ompBotPromptChips?: PromptChip[]; ompBotAside?: true;
};
type Branch = { getBranch(): unknown[] };
export type RichSDK = {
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
  btwPromptMessage(question: string, images: PromptImage[], flags: { inject: true }, timestamp: number): User;
  createSessionDateCwdReminderJournal(store: Branch): { load(): { reminder: string }[] };
  isDateCwdReminderControl(message: unknown): boolean;
};

// A single allocator per attempt also covers messages joined during streaming.
// Re-seed from the active branch *after* a rewind, never from the UI badge number.
export function composeTurn(sdk: RichSDK, store: Branch, aside = false) {
  let refs: InstanceType<RichSDK["SessionAtomRefs"]> | undefined;
  return (text: string, images: PromptImage[] = [], chips?: PromptChip[]): User => {
    const message: User = { role: "user", timestamp: Date.now(), content: [{ type: "text", text }, ...images] };
    if (aside) message.ompBotAside = true;
    if (!chips?.length) return message;
    const parts: Part[] = [], ordered: PromptImage[] = [];
    // In partially tagged legacy records keep the original image slots.
    const partial = chips.filter(c => c.imageIndex !== undefined).length < images.length;
    if (partial) ordered.push(...images);
    const used = new Set<number>();
    let cursor = 0, pastes = 0, gap = "";
    const literal = (s: string) => { if (s) parts.push(s); };
    const local = chips.map(chip => {
      // Documents, file paths and protected aliases remain literal, even when a
      // filename or the surrounding prose happens to contain another trigger.
      const index = chip.imageIndex;
      const ref = chip.reference;
      if (ref?.kind === "file" || ref?.kind === "s") return chip;
      if (index === undefined && !ref && !chip.label.startsWith("〔粘贴 #")) return chip;
      literal(gap + text.slice(cursor, chip.offset));
      if (ref) {
        // Admission has checked the target. Resolve it without activating a
        // prelude or registering a delegate. Only parse the selected span.
        const raw = text.slice(chip.offset, chip.offset + chip.length);
        const ranges = sdk.typedRichTextRanges(raw, {
          mentionHost: { sessionTitle: () => ref.title },
          resolveModel: selector => ({ selector, name: ref.title }),
        });
        const match = ranges[0];
        if (ranges.length !== 1 || match?.from !== 0 || raw.slice(match.to).trim()) throw Error("attachment_unavailable");
        parts.push(match.atom);
        // Leave any completion suffix in the original text for the next literal.
        cursor = chip.offset + match.to;
        gap = "";
        return ref.kind === "chat" ? { ...chip, exactChatText: true } : chip;
      }
      cursor = chip.offset + chip.length;
      gap = " "; // Only pasted content and images still need an implicit separator.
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
    message.ompBotPromptChips = local;
    if (!parts.length && !chips.some(c => c.reference)) return message;
    literal(gap + text.slice(cursor));
    if (!refs) {
      refs = new sdk.SessionAtomRefs();
      refs.syncFromBranch(store.getBranch());
    }
    const { richText } = refs.bindSubmission(parts, ordered);
    message.richText = richText;
    message.content = [{ type: "text", text: sdk.richTextToPlainCopy(richText) }, ...ordered];
    return message;
  };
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
export function providerProjection(sdk: RichSDK, store: Branch, view: AsideView) {
  const journal = sdk.createSessionDateCwdReminderJournal(store);
  return (input: unknown) => {
    const context = input as { messages: Turn[] };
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
