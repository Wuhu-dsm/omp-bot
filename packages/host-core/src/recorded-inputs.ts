/** 无需启动 SDK：只用活动父链的原生原子和桌面结算核对图片。 */
import { DESKTOP_TURN, isInputOffset, type InputReceipt, type RecordedTurn } from "@omp-bot/protocol";
import type { SessionRow } from "./session-path.ts";

type RecordedInput = NonNullable<RecordedTurn["inputs"]>[number];

interface NativeUserMessage {
  /** SDK 消息角色。 */ role?: string;
  /** 原生用户富文本。 */ richText?: unknown;
  /** 原有内容块。 */ content?: unknown;
}

interface NativeAtom {
  /** SDK 写入的原子类别，由原生条目提供。 */ type?: string;
  /** Markdown 原子内容；普通字符串不具备此类别。 */ data?: string;
  /** 媒体下标，只用于核对已有块。 */ n?: number;
  /** 媒体在当前会话里的原件引用。 */ link?: string;
  /** 嵌套粘贴内容。 */ content?: unknown;
  /** SDK 命名秘密 ID。 */ id?: string;
  /** 临时秘密绝不进入可复制正文。 */ ephemeral?: boolean;
  /** 模型选择器。 */ selector?: string;
  /** 技能名称。 */ name?: string;
  /** SDK 提及的原始地址。 */ url?: string;
}

/** 镜像锁定版 SDK 的 plain-copy 语义，只读取正文相关字段，不读取媒体字节。 */
function plainAtom(value: unknown): string {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return "";
  if (Array.isArray(value)) return value.map(plainAtom).join("");
  const atom = value as NativeAtom;
  switch (atom.type) {
    case "md": return typeof atom.data === "string" ? atom.data : "";
    case "secret": return !atom.ephemeral && typeof atom.id === "string" && atom.id ? `@s:${atom.id}` : "";
    case "paste": return plainAtom(atom.content);
    case "model": return typeof atom.selector === "string" && atom.selector ? `^${atom.selector}` : "";
    case "skill": return typeof atom.name === "string" ? `/skill:${atom.name}` : "";
    case "mention": return typeof atom.url === "string" ? atom.url : "";
    default: return "";
  }
}

function positioned(item: InputReceipt): boolean {
  return item?.kind === "image" && item.offset !== undefined;
}

/** 旧原生正文维持旧布局；对带下标的图片要求每个核验回执对应实际原子。 */
function authoredText(message: NativeUserMessage, input: RecordedInput): string | undefined {
  if (!Array.isArray(message.richText)) return;
  const placed = input.items.filter(positioned);
  const mediaCount = Array.isArray(message.content) ? message.content.reduce((count, block) => count + (block?.type === "image" ? 1 : 0), 0) : 0;
  let cursor = 0;
  let text = "";
  const offsets: number[] = [];
  for (const part of message.richText) {
    const atom = part && typeof part === "object" ? part as NativeAtom : undefined;
    if (atom?.type === "md" && atom.data === "\n\n") break;
    const item = placed[cursor];
    const ref = item?.ref;
    if (atom && typeof ref === "string" && /^local:\/\/attached-image-[a-z0-9-]+\.(?:avif|bmp|gif|hei[cf]|ico|jpe?g|png|tiff?|webp)$/iu.test(ref) &&
        (item.delivery === "original" ? atom.type === "image" && atom.link === ref &&
          typeof atom.n === "number" && Number.isSafeInteger(atom.n) && atom.n >= 1 && atom.n <= mediaCount
          : item.delivery === "reference" && atom.type === "md" && atom.data === `附件（图片）：${ref}（当前模型不支持图片，仅保留原件引用）`)) {
      offsets.push(text.length);
      cursor++;
    } else text += plainAtom(part);
  }
  if (cursor !== placed.length) return;
  const patched = typeof input.displayText === "string";
  const display = patched ? input.displayText! : text;
  for (let i = 0; i < placed.length; i++) {
    const offset = placed[i]!.offset!;
    if (!isInputOffset(display, offset) || (!patched && offset !== offsets[i]) || (i > 0 && offset < placed[i - 1]!.offset!)) return;
  }
  return display;
}

export class RecordedInputs {
  private texts?: Map<string, string>;
  private corrected?: Map<RecordedTurn, RecordedTurn["inputs"]>;

  constructor(rows: readonly SessionRow[]) {
    let users: Map<string, { /** 原生用户条目。 */ message: NativeUserMessage; /** 在已验证父链中的位置。 */ order: number }> | undefined;
    for (let order = 0; order < rows.length; order++) {
      const row = rows[order]!;
      if (row.type !== "custom" || row.customType !== DESKTOP_TURN) continue;
      const record = row.data as RecordedTurn | undefined;
      if (!record?.anchorId || !Array.isArray(record.activities) || !Array.isArray(record.inputs) ||
          !record.inputs.some(input => Array.isArray(input?.items) && input.items.some(positioned))) continue;
      if (!users) {
        users = new Map();
        for (let i = 0; i < rows.length; i++) {
          const entry = rows[i]!;
          if (entry.type !== "message" || !entry.id) continue;
          const message = entry.message as NativeUserMessage | undefined;
          if (message?.role === "user") users.set(entry.id, { message, order: i });
        }
      }
      const anchor = users.get(record.anchorId);
      if (!anchor || anchor.order >= order) continue;
      let invalid = false;
      const inputs: RecordedInput[] = [];
      for (const input of record.inputs) {
        if (!Array.isArray(input?.items)) continue;
        if (!input.items.some(positioned)) { inputs.push(input); continue; }
        const user = users.get(input.entryId);
        const text = user && user.order >= anchor.order && user.order < order &&
          Array.isArray(record.userEntryIds) && record.userEntryIds.includes(input.entryId)
          ? authoredText(user.message, input) : undefined;
        if (text !== undefined) {
          (this.texts ??= new Map()).set(input.entryId, text);
          inputs.push(input);
        } else {
          invalid = true;
          const items = input.items.filter(item => !positioned(item));
          if (items.length) inputs.push({ entryId: input.entryId, items });
        }
      }
      if (invalid) (this.corrected ??= new Map()).set(record, inputs.length ? inputs : undefined);
    }
  }

  text(entryId: string | undefined): string | undefined {
    return entryId === undefined ? undefined : this.texts?.get(entryId);
  }

  record(record: RecordedTurn): RecordedTurn {
    return this.corrected?.has(record) ? { ...record, inputs: this.corrected.get(record) } : record;
  }
}

/** 未结算的旧消息不猜位置，但不能因为没有文本而丢失其用户条目。 */
export function hasNativeUserMedia(content: unknown): boolean {
  return Array.isArray(content) && content.some(item => item?.type === "image" || item?.type === "audio");
}
