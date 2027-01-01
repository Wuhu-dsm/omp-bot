import type { ReferenceAPI } from "./references.ts";
import type { AsideAPI } from "./aside.ts";
import type { InputAPI } from "./submission.ts";
import type { PromptChip } from "./prompt-chips.ts";
import type { PromptImage } from "./model.ts";

type Mention = { type: "mention"; category: string; label: string; url: string };
type Model = { type: "model"; selector: string; name: string };
type Part = string | Mention | Model | { type: "image"; n: number; dims?: { w: number; h: number } }
  | { type: "paste"; n: number; content: string[]; wrapped: boolean };
type Block = { type: "text"; text: string } | PromptImage;
export type User = {
  role: "user"; timestamp: number; content: Block[]; richText?: Part[];
  ompBotPromptChips?: PromptChip[]; ompBotAside?: true;
};
type Branch = { getBranch(): unknown[] };
export type RichSDK = AsideAPI & InputAPI & ReferenceAPI & {
  buildSessionContext(entries: unknown[], leaf?: string | null): { messages: Turn[] };
  SessionAtomRefs: new () => {
    syncFromBranch(entries: unknown[]): void;
    bindSubmission(parts: Part[], images: PromptImage[]): { richText: Part[] };
  };
  typedRichTextRanges(text: string, options: {
    mentionHost: { sessionTitle(): string };
    resolveModel(selector: string): Omit<Model, "type">;
  }): { from: number; to: number; atom: Mention | Model }[];
  compactImageAtoms(parts: Part[], images: PromptImage[]): { richText: Part[]; keep: number[] } | null;
  richTextToPlainCopy(parts: Part[]): string;
  readImageHeaderDimensions(bytes: Uint8Array): { width: number; height: number } | undefined;
  btwPromptMessage(question: string, images: PromptImage[], flags: { inject: boolean; working?: boolean }, timestamp: number): User;
  createSessionDateCwdReminderJournal(store: Branch): { load(): { reminder: string }[] };
  isDateCwdReminderControl(message: unknown): boolean;
};

// Preserve selection order, chip ranges and unbound rich atoms. The session
// allocates refs once, after applying its normal input policy. In private
// chat, unwrapped paste protects literal text from shortcut parsing.
export function draft(sdk: RichSDK, text: string, images: PromptImage[] = [], chips: PromptChip[] = [], literalText = false) {
  const parts: Part[] = [];
  const used = new Set<number>();
  let cursor = 0, pastes = 0, gap = "";
  const literal = (s: string) => { if (s) parts.push(literalText ? { type: "paste", n: ++pastes, content: [s], wrapped: false } : s); };
  const local = chips.map(chip => {
    // A selected document is ordinary inline text. Only a collapsed paste has ATT semantics.
    const index = chip.imageIndex;
    const ref = chip.reference?.kind !== "file" ? chip.reference : undefined;
    if (index === undefined && !ref && !chip.label.startsWith("〔粘贴 #")) return chip;
    literal(gap + text.slice(cursor, chip.offset));
    cursor = chip.offset + chip.length;
    gap = " "; // The TUI composer leaves one separator after an inserted atom.
    if (chip.verbatim) {
      parts.push({ type: "paste", n: ++pastes, content: [text.slice(chip.offset, cursor)], wrapped: false });
      gap = "";
      return chip;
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
      return { ...chip, reference: { kind: ref.kind, title: ref.title } };
    }
    if (index === undefined) {
      parts.push({ type: "paste", n: ++pastes, content: [text.slice(chip.offset, cursor)], wrapped: true });
      return chip;
    }
    const image = images[index];
    if (!image || used.has(index)) throw Error("attachment_unavailable");
    used.add(index);
    const size = sdk.readImageHeaderDimensions(Buffer.from(image.data, "base64"));
    parts.push({ type: "image", n: index + 1, ...(size && { dims: { w: size.width, h: size.height } }) });
    return chip;
  });
  const rich = parts.length > 0 || literalText;
  if (rich) literal(gap + text.slice(cursor));
  const compact = rich && images.length ? sdk.compactImageAtoms(parts, images) : undefined;
  const visible = local.filter(c => !c.verbatim).map(chip => compact && chip.imageIndex !== undefined
    ? { ...chip, imageIndex: compact.keep.indexOf(chip.imageIndex) }
    : chip);
  return {
    richText: rich ? compact?.richText ?? parts : undefined,
    images: compact ? compact.keep.map(index => images[index]!) : images,
    chips: visible.length ? visible : undefined,
  };
}

// Bind the turn from the active SDK branch, including after a rewind.
export function composeTurn(sdk: RichSDK, store: Branch, aside = false) {
  let refs: InstanceType<RichSDK["SessionAtomRefs"]> | undefined;
  const prepare = (text: string, images: PromptImage[] = [], chips?: PromptChip[], literal = false) => {
    const value = draft(sdk, text, images, chips?.filter(c => !c.verbatim), literal);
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
