import type { PromptChip } from "./prompt-chips.ts";
import type { PromptImage } from "./model.ts";

type Part = string | { type: "image"; n: number; dims?: { w: number; h: number } }
  | { type: "paste"; n: number; content: string[]; wrapped: true };
type Block = { type: "text"; text: string } | PromptImage;
export type User = {
  role: "user"; timestamp: number; content: Block[]; richText?: Part[];
  ompBotPromptChips?: PromptChip[]; ompBotAside?: true;
};
type Branch = { getBranch(): unknown[] };
export type RichSDK = {
  SessionAtomRefs: new () => {
    syncFromBranch(entries: unknown[]): void;
    bindSubmission(parts: Part[], images: PromptImage[]): { richText: Part[] };
  };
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
      // A selected document is ordinary inline text. Only a collapsed paste has ATT semantics.
      const index = chip.imageIndex;
      if (index === undefined && !chip.label.startsWith("〔粘贴 #")) return chip;
      literal(gap + text.slice(cursor, chip.offset));
      cursor = chip.offset + chip.length;
      gap = " "; // The TUI composer leaves one separator after an inserted atom.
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
    if (!parts.length) return message;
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

// The SDK has already projected richText via convertToLlm. Never send local display
// annotations or the SDK's journaled workspace reminder through the provider boundary.
export function providerProjection(sdk: RichSDK, store: Branch) {
  const journal = sdk.createSessionDateCwdReminderJournal(store);
  return (input: unknown) => {
    const context = input as { messages: Turn[] };
    const reminders = new Set(journal.load().map(p => p.reminder));
    return { ...context, messages: context.messages.filter(m => !sdk.isDateCwdReminderControl(m)).map(m => {
      if (m.role !== "user") return m;
      const { ompBotAside, ompBotPromptChips: _chips, ...turn } = m;
      const blocks: Block[] = typeof turn.content === "string" ? [{ type: "text", text: turn.content }] : turn.content;
      const head = blocks[0];
      if (blocks.length > 1 && head?.type === "text" && reminders.has(head.text)) turn.content = blocks.slice(1);
      if (!ompBotAside) return turn;
      if (!Array.isArray(turn.content) || turn.content[0]?.type !== "text") throw Error("invalid_side_turn");
      const images = turn.content.filter((b): b is PromptImage => b.type === "image");
      return sdk.btwPromptMessage(turn.content[0].text, images, { inject: true }, turn.timestamp);
    }) };
  };
}
