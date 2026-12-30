import type { Prepare, PromptImage } from "../execution.ts";
import type { Request } from "../protocol.ts";

type Chunk = Extract<Request, { method: "attachments.put" }>["params"];
type PartialImage = Omit<Chunk, "data"> & { parts: Buffer[] };
const budget = 20 * 1024 * 1024;

function media(bytes: Buffer) {
  if (bytes.length < 16) return;
  if (bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (bytes.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (/^GIF8[79]a$/.test(bytes.toString("ascii", 0, 6))) return "image/gif";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
}

// A desktop connection owns one editable conversation and at most one incomplete intent.
// Names and paths stay in the window. A malformed part invalidates the entire intent.
export class Uploads {
  private images: PartialImage[] = [];
  private expires = 0;
  private timer?: ReturnType<typeof setTimeout>;

  clear() {
    clearTimeout(this.timer);
    this.images = [];
    this.expires = 0;
  }
  private reject(): never {
    this.clear();
    throw Error("attachment_unavailable");
  }
  put(chunk: Chunk, now = performance.now()) {
    const { data, ...meta } = chunk;
    const { conversation, request, index, mimeType, sha256, total, offset } = meta;
    const start = this.images[0];
    if (start && (now >= this.expires || start.conversation !== conversation || start.request !== request))
      this.clear();
    if (index === this.images.length) {
      const previous = this.images.at(-1);
      if (offset || (previous && previous.total !== previous.offset) ||
          this.images.reduce((n, img) => n + img.total, total) > budget) this.reject();
      this.images.push({ ...meta, parts: [] });
    }
    const image = this.images[index];
    if (!image || index !== this.images.length - 1 || image.offset !== offset ||
        image.sha256 !== sha256 || image.total !== total || image.mimeType !== mimeType) this.reject();
    const part = Buffer.from(data, "base64");
    if (!part.length || part.length > 128 * 1024 || offset + part.length > total ||
        part.toString("base64") !== data) this.reject();
    image.parts.push(part);
    image.offset += part.length;
    if (image.offset === total) {
      const bytes = Buffer.concat(image.parts);
      if (media(bytes) !== mimeType || new Bun.SHA256().update(bytes).digest("hex") !== sha256) this.reject();
      image.parts = [bytes];
    }
    this.expires = now + 120000;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.clear(), 120000);
    this.timer.unref();
    return { next: image.offset };
  }
  take(conversation: string, request: string, manifest: string[], now = performance.now()): PromptImage[] {
    const { images, expires } = this;
    this.clear();
    if (now >= expires || manifest.length !== images.length) this.reject();
    return images.map(({ conversation: name, request: key, offset, total, parts, sha256, mimeType }, i) => {
      if (name !== conversation || request !== key || offset !== total || sha256 !== manifest[i]) this.reject();
      return { type: "image", mimeType, data: parts[0]!.toString("base64") };
    });
  }
}

export function unpack(raw: string | Uint8Array): {
  input: string; taskModel?: string; working?: true; images?: PromptImage[]; sourceVersion?: string; chips?: Prepare["chips"]; replaced?: Prepare["replaced"];
} {
  return typeof raw === "string" ? { input: raw } : JSON.parse(Buffer.from(raw).toString());
}
