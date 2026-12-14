/** 冷读游标只定位投影，不允许通过字节偏移读取任意 JSONL 原文。 */
import { createHash } from "node:crypto";
import type { ProjectedMessage } from "@omp-bot/contracts";

// 给水位、用量及游标留足信封空间；JSON 字符串最坏为每码元六字节。
const bodyLimit = 126 * 1024;
const idLimit = 1024;
const maxUnits = Math.floor((bodyLimit - idLimit) / 6);

function cursor(
  sessionId: string,
  message: ProjectedMessage,
  index: number,
  offset: number,
): string {
  const hash = createHash("sha256")
    .update(JSON.stringify([sessionId, message.messageId, message.role, index, offset]))
    .update(message.text ?? "")
    .digest("hex");
  return `${index}:${offset}:${hash}`;
}

/** 按消息身份与文本摘要续读，长消息跨页保持原 ID，页面合并后只有一条消息。 */
export class HistoryPage {
  readonly messages: ProjectedMessage[] = [];
  #size = 0;
  readonly #position: number;
  #offset: number;
  #validated: boolean;
  #index = -1;
  #next: string | null = null;

  constructor(
    private readonly sessionId: string,
    private readonly after?: string,
  ) {
    const [position, offset] = after?.split(":") ?? [0, 0];
    this.#position = Number(position);
    this.#offset = Number(offset);
    this.#validated = after === undefined;
  }

  /** 已取够本页，无需对后续记录做投影。 */
  get full(): boolean {
    return this.#next !== null;
  }

  /** 跳过旧页正文的同时仍由调用方统计重号。 */
  advance(): boolean {
    this.#index++;
    return this.#index < this.#position;
  }

  /** 只有游标对应的原消息能继续显示正文，拒绝拼接已被替换的内容。 */
  add(message: ProjectedMessage): void {
    const text = message.text ?? "";
    const start = this.#offset;
    if (!this.#validated) {
      if (
        this.after !== cursor(this.sessionId, message, this.#index, start) ||
        start < 0 ||
        start >= text.length ||
        !Number.isSafeInteger(start)
      )
        throw new Error("历史游标已失效");
      this.#validated = true;
      this.#offset = 0;
    }
    let end = Math.min(text.length, start + maxUnits);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--;
    const part =
      start || end < text.length ? { ...message, text: text.slice(start, end) } : message;
    const bytes = Buffer.byteLength(JSON.stringify(part)) + 1;
    if (bytes > bodyLimit) throw new Error("历史消息标识超限");
    if (this.messages.length >= 100 || this.#size + bytes > bodyLimit) {
      this.#next = cursor(this.sessionId, message, this.#index, 0);
      return;
    }
    this.#size += bytes;
    this.messages.push(part);
    if (end < text.length) this.#next = cursor(this.sessionId, message, this.#index, end);
  }

  /** 扫描结束后仍未命中锚点，不能把损坏的游标当成空页。 */
  get next(): string | null {
    if (!this.#validated) throw new Error("历史游标已失效");
    return this.#next;
  }
}
