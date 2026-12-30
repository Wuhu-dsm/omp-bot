import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { Lab } from "./fixture.ts";

export const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");

// A literal oracle for the pinned upstream steering envelope. Keep this
// independent of both the renderer and the product's provider adapter.
export const interjection = (text: string) => [
  "<system-notice>",
  "User interjection during work: priority; supersedes conflicting prior instructions. Re-read; ensure current work reflects user intent.",
  "</system-notice>", text,
].join("\n");

type Raw = { ompBotPromptChips?: { imageKey?: string }[]; steering?: true; role: string; content: { type: string; text?: string; data?: string }[]; richText?: unknown[] };
export function rawTurns(lab: Lab, id: string): Raw[] {
  const record = lab.sql<{id:string; file:string}>("SELECT id,file FROM conversations WHERE file IS NOT NULL")
    .find(row => row.id === id);
  if (!record) throw Error("missing SDK session");
  return readFileSync(join(lab.p.sessions, record.file), "utf8").trimEnd().split("\n")
    .map(line => JSON.parse(line).message).filter(m => m?.role === "user");
}

// Compare two independent observations. Never use the adapter or SDK renderer as an oracle.
export function richTurn(raw: Raw, request: Lab["model"]["posts"][number], plain: string,
  rich: unknown[], authored: string, images: Buffer[], side = false) {
  expect(raw.content[0]).toMatchObject({ type: "text", text: plain });
  expect(raw.richText).toEqual(rich);
  expect(raw.content.slice(1).map(x => [x.type, x.data])).toEqual(images.map(x => ["image", "blob:sha256:" + hash(x)]));
  const last = request.messages.findLast(m => m.role === "user")?.content;
  if (!Array.isArray(last)) throw Error("missing multimodal content");
  const blocks = last.filter(b => b.type === "text" && !b.text.startsWith("<system-reminder>"));
  expect(blocks).toHaveLength(1);
  const prompt = blocks[0].text as string;
  if (side) {
    expect(prompt.startsWith("<btw>\n")).toBe(true);
    expect(prompt.endsWith("Question:\n" + authored + "\n</btw>")).toBe(true);
    expect(prompt.split("<btw>")).toHaveLength(2);
  } else expect(prompt).toBe(authored);
  const urls = last.filter(b => b.type === "image_url").map(b => b.image_url.url);
  expect(urls.map(url => hash(Buffer.from(url.split(",")[1], "base64")))).toEqual(images.map(hash));
  const wire = JSON.stringify(request);
  // The system tool manual documents the generic local:// scheme. No user turn may use it.
  expect(JSON.stringify(request.messages.filter(m => m.role === "user"))).not.toContain("local://");
  for (const secret of ["ompBotPromptChips", "〔图片", "〔粘贴", "〔文档", "sample.png", "other.png", "doc.txt",
    "private selection", "local://paste/", "local://picked-", "file://", "path=\\\"/", "/Users/", "/private/tmp/ov5-"])
    expect(wire.includes(secret), secret).toBe(false);
}
