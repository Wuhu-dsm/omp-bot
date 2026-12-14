import { createHash } from "node:crypto";
import type { DesktopBridge, DesktopRequest, ExtensionUIRequest } from "@omp-bot/contracts";
import { expect, it } from "vitest";
import { loadPromptArtifact } from "../prompt-artifact.js";

const original = {
  sessionId: "本会话",
  leaseEpoch: 4,
  workerInstanceId: "内核",
  requestId: "审批卡",
  primitive: "approve",
  prompt: { full: "执行当前项目确认的文件修改。", compact: "当前修改", session: "本次会话" },
} satisfies ExtensionUIRequest;

function fixture(payload: unknown = original) {
  const bytes = Buffer.from(JSON.stringify(payload));
  const shell = {
    ...original,
    prompt: { ...original.prompt, full: "审批内容见附件" },
    promptRef: {
      artifactId: "41dd7e9b-cc08-4d6f-8fb3-a06ea00dcab9",
      sha256: createHash("sha256").update(bytes).digest("hex"),
      byteLength: bytes.length,
      channel: "ui_prompt",
      previewText: "",
      truncated: true,
    },
  } satisfies ExtensionUIRequest;
  const request = (async (call: DesktopRequest) => {
    if (call.type !== "artifact") throw new Error("只应读取工件");
    expect(call.sessionId).toBe(original.sessionId);
    const end = Math.min(call.offset + 7, bytes.length);
    return {
      base64: bytes.subarray(call.offset, end).toString("base64"),
      next: end === bytes.length ? null : end,
    };
  }) as DesktopBridge["request"];
  return { shell, bytes, request };
}

it("用字节偏移重组跨页中文完整审批，不把预览替换成实际执行范围", async () => {
  const { shell, request } = fixture();
  await expect(loadPromptArtifact(shell, request, new AbortController().signal)).resolves.toEqual(
    original,
  );
});

it("拒绝等长字节篡改、提前结束的工件和完整但改变许可范围的审批", async () => {
  const { shell, bytes, request } = fixture();
  bytes[0] = 0x20;
  await expect(loadPromptArtifact(shell, request, new AbortController().signal)).rejects.toThrow(
    "摘要不符",
  );
  const early = (async () => ({ base64: "e30=", next: null })) as DesktopBridge["request"];
  await expect(loadPromptArtifact(shell, early, new AbortController().signal)).rejects.toThrow(
    "分页无效",
  );
  for (const changed of [
    { ...original, prompt: { ...original.prompt, session: "永久许可" } },
    { ...original, leaseEpoch: original.leaseEpoch + 1 },
    { ...original, primitive: "confirm", title: "替换原语", message: "确认" },
  ]) {
    const mismatch = fixture(changed);
    await expect(
      loadPromptArtifact(mismatch.shell, mismatch.request, new AbortController().signal),
    ).rejects.toThrow("待答请求不符");
  }
});
