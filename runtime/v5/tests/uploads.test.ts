import { expect, test } from "bun:test";
import { Uploads } from "../server/uploads.ts";
import { photo, upload } from "./photo.ts";

test("isolate expire and reassemble selected images within the frame limit", () => {
  const a = new Uploads(), b = new Uploads(), bytes = photo();
  const first = upload(bytes), other = upload(photo(16), "b");
  b.put(other);
  for (let offset = 0; offset < bytes.length; offset += 128 * 1024) {
    const piece = bytes.subarray(offset, offset + 128 * 1024);
    const part = { ...first, offset, data: piece.toString("base64") };
    expect(JSON.stringify(part).length).toBeLessThan(512 * 1024);
    expect(a.put(part).next).toBe(offset + piece.length);
  }
  expect(a.take("a", "photo", [first.sha256])[0]?.data === first.data).toBe(true);
  expect(() => a.take("a", "photo", [first.sha256])).toThrow("attachment_unavailable");
  expect(b.take("b", "photo", [other.sha256])[0]?.data).toBe(other.data);
  const small = upload(photo(32));
  a.put(small, 0);
  expect(() => a.take("a", "photo", [small.sha256], 120001)).toThrow("attachment_unavailable");
  a.put(small);
  expect(() => a.put({...small, index: 1, mimeType: "image/jpeg"})).toThrow("attachment_unavailable");
  expect(() => a.take("a", "photo", [small.sha256])).toThrow("attachment_unavailable");
});
