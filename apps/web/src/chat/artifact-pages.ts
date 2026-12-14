/** 宿主先按会话和通道验证完整工件；渲染端仅保存当前页及未完成的 UTF-8 字节。 */
import type { ArtifactPage, ArtifactRef } from "@omp-bot/contracts";

export interface VerifiedPage {
  /** 读取区间的起点（包含）。 */
  readonly from: number;
  /** 读取区间的终点（不包含）。 */
  readonly through: number;
  /** 下次读取的偏移，无后续页时为空。 */
  readonly next: number | null;
  /** 当前页的文本，图片工件则为原始字节的十六进制。 */
  readonly text: string;
}

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const canonicalBase64 = /^(?:[a-z0-9+/]{4})*(?:[a-z0-9+/]{2}==|[a-z0-9+/]{3}=)?$/i;

function validBase64(base64: string): string {
  if (!canonicalBase64.test(base64)) throw new Error("工件分页编码无效");
  const raw = atob(base64);
  if (btoa(raw) !== base64) throw new Error("工件分页编码无效");
  return raw;
}

function utf8Boundary(bytes: Uint8Array): number {
  let head = bytes.length - 1;
  while (head >= 0 && ((bytes[head] ?? 0) & 0xc0) === 0x80) head -= 1;
  const lead = bytes[head];
  if (lead === undefined) return bytes.length;
  const width = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
  return bytes.length - head < width ? head : bytes.length;
}

function hexRows(raw: string): string {
  const rows: string[] = [];
  for (let index = 0; index < raw.length; index += 16) {
    let row = "";
    for (let at = index; at < Math.min(raw.length, index + 16); at += 1) {
      row += `${at === index ? "" : " "}${raw.charCodeAt(at).toString(16).padStart(2, "0")}`;
    }
    rows.push(row);
  }
  return rows.join("\n");
}

/** 一次只翻阅一份工件的一个通道；无效页不会推进读取位置。 */
export class ArtifactPager {
  #next: number | null = 0;
  #carry: Uint8Array | undefined;
  readonly #read: (offset: number) => Promise<ArtifactPage>;
  readonly #ref: ArtifactRef;

  /** 使用已绑定会话和具体通道的只读桥。 */
  constructor(ref: ArtifactRef, read: (offset: number) => Promise<ArtifactPage>) {
    this.#ref = ref;
    this.#read = read;
  }

  /** 读取下一页；可重置到开头而不合并整个工件。 */
  async read(restart = false): Promise<VerifiedPage> {
    const from = restart ? 0 : this.#next;
    if (from === null) throw new Error("已读至工件末尾");
    const { base64, next } = await this.#read(from);
    const raw = validBase64(base64);
    const through = from + raw.length;
    if (
      !raw.length ||
      through > this.#ref.byteLength ||
      next !== (through === this.#ref.byteLength ? null : through)
    ) {
      throw new Error("工件分页位置或长度无效");
    }
    const text =
      this.#ref.channel === "image_payload"
        ? hexRows(raw)
        : this.#decodeText(raw, next === null, restart);
    this.#next = next;
    return { from, through, next, text };
  }

  #decodeText(raw: string, last: boolean, restart: boolean): string {
    const carry = restart ? undefined : this.#carry;
    const start = carry?.length ?? 0;
    const bytes = new Uint8Array(start + raw.length);
    if (carry) bytes.set(carry);
    for (let index = 0; index < raw.length; index += 1)
      bytes[start + index] = raw.charCodeAt(index);
    const end = last ? bytes.length : utf8Boundary(bytes);
    const text = decoder.decode(bytes.subarray(0, end));
    this.#carry = end < bytes.length ? bytes.slice(end) : undefined;
    return text;
  }
}
