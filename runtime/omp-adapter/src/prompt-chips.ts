export type PromptChip = { offset: number; length: number; label: string; imageIndex?: number };

/** Read only the bounded display annotations. They never participate in provider projection. */
export function promptChips(value: unknown, limit: number): PromptChip[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > 64) return;
  const chips: PromptChip[] = [];
  let end = 0;
  for (const item of value) {
    const { offset, length, label, imageIndex } = item ?? {};
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < end || length < 0 ||
        typeof label !== "string" || !/^〔(?:图片|文档|粘贴) #[1-9][0-9]{0,8}〕$/u.test(label)) return;
    if (imageIndex !== undefined && (!Number.isSafeInteger(imageIndex) || imageIndex < 0 || imageIndex > 15 ||
        length !== 0 || !label.startsWith("〔图片 #"))) return;
    end = offset + length;
    if (end <= limit) chips.push({ offset, length, label, ...(imageIndex === undefined ? {} : { imageIndex }) });
  }
  return chips.length ? chips : undefined;
}

/** Undo only TUI-inserted separators for the desktop's original UTF-16 ranges. */
export function displayPrompt(text: string, msg?: { richText?: unknown; ompBotPromptChips?: unknown }) {
  if (!Array.isArray(msg?.richText)) return text;
  const chips = promptChips(msg.ompBotPromptChips, text.length);
  if (!chips) return text;
  let result = "", cursor = 0, gaps = 0;
  for (const chip of chips) {
    if (chip.imageIndex === undefined && !chip.label.startsWith("〔粘贴 #")) continue;
    const at = chip.offset + chip.length + gaps;
    if (text[at] !== " ") return text;
    result += text.slice(cursor, at);
    cursor = at + 1;
    gaps++;
  }
  return result + text.slice(cursor);
}
