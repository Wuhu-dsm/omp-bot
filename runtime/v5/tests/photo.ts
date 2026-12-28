import { crc32, deflateSync } from "node:zlib";
import { randomBytes } from "node:crypto";

// Noise keeps the valid PNG larger than one IPC frame without a fixture file.
export function photo(side = 470) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4), checksum = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side);
  header.writeUInt32BE(side, 4);
  header.set([8, 2], 8);
  const pixels = randomBytes(side * (3 * side + 1));
  for (let i = 0; i < side; i++) pixels[i * (3 * side + 1)] = 0;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
}

export function upload(raw: Buffer, conversation = "a", request = "photo") {
  return { conversation, request, index: 0, offset: 0, total: raw.length, mimeType: "image/png" as const,
    sha256: new Bun.SHA256().update(raw).digest("hex"), data: raw.toString("base64") };
}
