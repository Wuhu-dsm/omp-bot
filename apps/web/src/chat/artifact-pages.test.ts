import type { ArtifactRef } from "@omp-bot/contracts";
import { describe, expect, it } from "vitest";
import { ArtifactPager } from "./artifact-pages.js";

function artifact(channel: ArtifactRef["channel"], byteLength: number): ArtifactRef {
  return {
    channel,
    byteLength,
    artifactId: "c082505b-2a11-4ddf-8629-acde8fa3a389",
    sha256: "a".repeat(64),
    previewText: "",
    truncated: true,
  };
}

function base64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

describe("工件分页", () => {
  it("分别读取正文和详情，单通道失败不污染另一通道；跨页字符只解码一次", async () => {
    const text = new TextEncoder().encode("落笔");
    const actualOffsets: number[] = [];
    const content = new ArtifactPager(artifact("content", text.length), async (offset) => {
      actualOffsets.push(offset);
      return offset === 0
        ? { base64: base64(text.subarray(0, 4)), next: 4 }
        : { base64: base64(text.subarray(4)), next: null };
    });
    const details = new ArtifactPager(artifact("details", 6), async () => {
      throw new Error("工件摘要不符");
    });

    expect(await content.read()).toMatchObject({ text: "落", from: 0, through: 4, next: 4 });
    await expect(details.read()).rejects.toThrow("摘要不符");
    expect(await content.read()).toMatchObject({ text: "笔", from: 4, through: 6, next: null });
    expect(await content.read(true)).toMatchObject({ text: "落", from: 0 });
    expect(actualOffsets).toEqual([0, 4, 0]);
  });

  it.each([
    { base64: "QQ==", next: 0 },
    { base64: "QQ==", next: null },
    { base64: "", next: 1 },
    { base64: "QR==", next: 1 },
    { base64: "QUJD", next: null },
  ])("拒绝偏移、长度或编码不正确的页，不推进游标：%o", async (malformed) => {
    const offsets: number[] = [];
    const pager = new ArtifactPager(artifact("details", 2), async (offset) => {
      offsets.push(offset);
      return offsets.length === 1 ? malformed : { base64: "QUI=", next: null };
    });
    await expect(pager.read()).rejects.toThrow("工件分页");
    expect(await pager.read()).toEqual({ text: "AB", from: 0, through: 2, next: null });
    expect(offsets).toEqual([0, 0]);
  });

  it("二进制图片工件保留原始字节而不假装是 UTF-8 正文", async () => {
    const pager = new ArtifactPager(artifact("image_payload", 3), async () => ({
      base64: "/wCA",
      next: null,
    }));
    expect(await pager.read()).toMatchObject({ text: "ff 00 80", through: 3, next: null });
  });
});
