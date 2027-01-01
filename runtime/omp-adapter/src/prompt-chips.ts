const scopes = ["file", "m", "chat", "git", "int", "ssh"] as const;
type Reference = { generation?: string; kind: typeof scopes[number]; title: string };
export type PromptChip = { offset: number; length: number; label: string; imageIndex?: number; imageKey?: string; verbatim?: true; reference?: Reference };

/** Read only the bounded display annotations. They never participate in provider projection. */
export function promptChips(value: unknown, limit: number): PromptChip[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > 64) return;
  const chips: PromptChip[] = [];
  let end = 0;
  for (const item of value) {
    const { offset, length, label, imageIndex, imageKey, reference } = item ?? {};
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < end || length < 0 ||
        typeof label !== "string" || !/^〔(?:图片|文档|粘贴|引用) #[1-9][0-9]{0,8}〕$/u.test(label)) return;
    if (imageIndex !== undefined && (!Number.isSafeInteger(imageIndex) || imageIndex < 0 || imageIndex > 15 ||
        length !== 0 || !label.startsWith("〔图片 #"))) return;
    const chip: PromptChip = { offset, length, label };
    if (imageIndex !== undefined) chip.imageIndex = imageIndex;
    if (imageKey !== undefined) {
      if (imageIndex === undefined || typeof imageKey !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(imageKey)) return;
      chip.imageKey = imageKey;
    }
    if (label.startsWith("〔引用 #")) {
      const { kind, title } = reference ?? {};
      if (!length || !scopes.includes(kind) || typeof title !== "string" || !title || title.length > 64 ||
          /[\p{Cc}\p{Zl}\p{Zp}]/u.test(title)) return;
      chip.reference = { kind, title };
    } else if (reference !== undefined) return;
    end = offset + length;
    if (end <= limit) chips.push(chip);
  }
  return chips.length ? chips : undefined;
}

/** Undo only TUI-inserted separators for the desktop's original UTF-16 ranges. */
export function displayPrompt(text: string, msg?: { richText?: unknown; ompBotPromptChips?: unknown }) {
  if (!Array.isArray(msg?.richText)) return text;
  const saved = msg.ompBotPromptChips;
  if (!Array.isArray(saved)) return text;
  const chips = promptChips(saved, 32768);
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
