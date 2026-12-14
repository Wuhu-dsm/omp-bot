import { validateWireFrameBudget } from "@omp-bot/contracts";
import type { ReplyChunk, ReplyCursor } from "../transport/protocol.js";

const MAX_CHUNK_UNITS = 60_000;

/** 按需发送已序列化的响应，不重复序列化完整大结果。 */
export class ReplyStream {
  #offset = 0;
  #index = 0;
  readonly #id: number;
  readonly #text: string;

  constructor(id: number, text: string) {
    this.#id = id;
    this.#text = text;
  }

  /** 顺序核对后返回下一帧，按外层转义后的最终 JSON 字节计费。 */
  take(cursor?: ReplyCursor): ReplyChunk | null {
    if (cursor ? cursor.id !== this.#id || cursor.index !== this.#index : this.#index !== 0) {
      return null;
    }
    if (this.#offset >= this.#text.length) return null;

    let length = Math.min(MAX_CHUNK_UNITS, this.#text.length - this.#offset);
    for (;;) {
      let end = this.#offset + length;
      const lastCode = this.#text.charCodeAt(end - 1);
      const nextCode = this.#text.charCodeAt(end);
      if (lastCode >= 0xd800 && lastCode <= 0xdbff && nextCode >= 0xdc00 && nextCode <= 0xdfff) {
        end -= 1;
      }
      const frame: ReplyChunk = {
        id: this.#id,
        index: this.#index,
        chunk: this.#text.slice(this.#offset, end),
        last: end === this.#text.length,
      };
      if (validateWireFrameBudget(frame).ok) {
        this.#offset = end;
        this.#index += 1;
        return frame;
      }
      // 固定信封和一个码点必定小于预算，因此总能收敛。
      length = Math.floor(length / 2);
    }
  }
}
