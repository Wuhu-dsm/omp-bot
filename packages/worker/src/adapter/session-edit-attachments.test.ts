/** 真实同文件导航回收图片与富文本，桌面只还原原附件，不重发正文。 */
import { expect } from "bun:test";
import { join } from "node:path";
import { SessionManager, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import { richTextToLlmText } from "@oh-my-pi/pi-coding-agent/atoms";
import { imageAttachmentSource } from "@oh-my-pi/pi-coding-agent/utils/image-source";
import { DESKTOP_TURN, type InputReceipt, type RecordedTurn } from "@omp-bot/protocol";
import { isolatedSession } from "../__tests__/isolated-session.ts";
import { SessionEdit } from "./session-edit.ts";
import { openDesktopSession } from "./session-bootstrap.ts";
import { attachmentSeparator, type NativeUser } from "./positioned-user-input.ts";

const test = isolatedSession(import.meta.path);
const sampleImage = {
  type: "image" as const,
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==",
  mimeType: "image/png",
};
const photo = "local://attached-image-first.png";

async function open(root: string, supportsImage = true) {
  await Bun.write(join(root, "models.yml"), JSON.stringify({ providers: { fixture: {
    api: "openai-completions", apiKey: "test-key", baseUrl: "http://127.0.0.1:1/v1",
    models: [{ id: "draft", name: "draft", input: supportsImage ? ["text", "image"] : ["text"] }],
  } } }));
  return (await openDesktopSession({ cwd: root, agentDir: root, requireS2: true, onUiRequest: async () => ({ cancelled: true }), onEvent() {} },
    { provider: "fixture", modelId: "draft", ephemeral: false, deferProviderRefresh: false })).session;
}

function record(session: AgentSession, user: NativeUser, receipts: InputReceipt[]) {
  const manager = session.sessionManager;
  const userId = manager.appendMessage(user);
  manager.appendMessage({
    role: "assistant", content: [{ type: "text", text: "旧回答" }], timestamp: 1001, provider: "fixture", model: "draft",
    api: "openai-completions", stopReason: "stop", usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  });
  const leaf = manager.appendCustomEntry(DESKTOP_TURN, {
    anchorId: userId, userEntryIds: [userId], started: 1000, ended: 1001, activities: [], inputs: [{ entryId: userId, items: receipts }],
  } satisfies RecordedTurn);
  return { userId, leaf };
}

test("A11a", "原生导航恢复旧版附件尾部，纯文本模型只带引用", async root => {
  const session = await open(root, false);
  const user: NativeUser = { role: "user", content: [{ type: "text", text: "帮我看看这张图" }, sampleImage],
    richText: ["帮我看看这张图", "\n\n", { type: "image", n: 1, link: photo }], timestamp: 1000 };
  const { userId } = record(session, user, [{ kind: "image", name: "测试图.png", delivery: "original", ref: photo }]);
  const edit = new SessionEdit(session, userId, () => {});
  try {
    await edit.navigate(() => {}, "仅根据路径继续说明");
    const { receipts, options } = edit.promptInput();
    expect(receipts).toEqual([{ kind: "image", name: "测试图.png", delivery: "reference", ref: photo }]);
    expect(options.images).toBeUndefined();
    expect(richTextToLlmText(options.richText!)).toBe(`仅根据路径继续说明\n\n附件（图片）：${photo}（当前模型不支持图片，仅保留原件引用）`);
  } finally {
    try { await edit.finish(); } finally { await session.dispose(); }
  }
});

test("A11b", "真实导航回收混合媒体，改发只替换正文，取消后冷重开仍取原分支", async root => {
  const session = await open(root);
  const manager = session.sessionManager;
  const file = manager.getSessionFile()!;
  const video = "local://attached-video-ff47.mp4";
  const audio = "local://attached-audio-858f.wav";
  const audioBlock = { type: "audio" as const, data: "UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==", mimeType: "audio/wav" };
  const videoFrame = { ...sampleImage, data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG1UAAAAASUVORK5CYII=" };
  // 保证历史中的原生来源通知确实属于这条用户消息。
  const timestamp = Date.now();
  manager.appendCustomMessageEntry("video-attachment", "原视频的抽帧", false, {
    index: 2, path: video, keptPath: video, videoId: "vid_original",
  }, "user", timestamp);
  const user: NativeUser = { role: "user", content: [{ type: "text", text: "原正文" }, sampleImage, videoFrame, audioBlock],
    timestamp, richText: [
      { type: "image", n: 1, ref: 6, link: photo }, "原正文", { type: "image", n: 1, ref: 6, link: photo },
      attachmentSeparator, { type: "video", n: 2, ref: 10, link: video }, "（仅抽帧）",
      attachmentSeparator, { type: "audio", n: 1, ref: 7, link: audio },
      attachmentSeparator, { type: "md", data: "附件（文件）：原文件.txt" },
      attachmentSeparator, { type: "paste", n: 1, ref: 12, wrapped: true, content: "原粘贴" },
    ] };
  const original: InputReceipt[] = [
    { kind: "image", name: "图.png", ref: photo, delivery: "original", offset: 0 },
    { kind: "image", name: "图.png", ref: photo, delivery: "original", offset: 3 },
    { kind: "video", name: "视频.mp4", ref: video, delivery: "preview" },
    { kind: "audio", name: "音频.wav", ref: audio, delivery: "original" },
    { kind: "file", name: "原文件.txt", delivery: "reference" },
    { kind: "paste", name: "粘贴文本", delivery: "inline" },
  ];
  const { userId, leaf } = record(session, user, original);
  await manager.flush();
  const edit = new SessionEdit(session, userId, () => { throw new Error("取消不得投影改发事件"); });
  try {
    await edit.navigate(() => {}, "新🙂尾", [0, 4]);
    const { options, receipts } = edit.promptInput();
    const wire = richTextToLlmText(options.richText!);
    expect(wire.split("\n\n")[0]).toMatch(/^<IMG id="1" [^>]+\/>新🙂尾<IMG id="1" [^>]+\/>$/u);
    expect(wire).not.toContain("原正文");
    expect(wire).toContain('<VID id="2"');
    expect(wire).toContain('<AUD id="1"');
    expect(wire).toContain("附件（文件）：原文件.txt");
    expect(wire).toContain('<ATT id="1">\n原粘贴\n</ATT>');
    expect(options.images?.map(block => block.data)).toEqual([sampleImage.data, videoFrame.data]);
    expect(imageAttachmentSource(options.images![1]!)).toEqual({ kind: "video", path: video, keptPath: video, videoId: "vid_original" });
    expect(options.audios).toEqual([audioBlock]);
    expect(receipts).toEqual([original[0]!, { ...original[1]!, offset: 4 }, ...original.slice(2)]);
  } finally {
    try { await edit.finish(); } finally { await session.dispose(); }
  }
  const reopened = await SessionManager.open(file);
  try {
    expect(reopened.getBranchView().some(entry => entry.id === leaf)).toBe(true);
    expect(reopened.getBranchView().findLast(entry => entry.type === "message" && entry.message.role === "user"))
      .toMatchObject({ id: userId, message: user });
  } finally { await reopened.close(); }
});

test("A11c", "旧富文本的解析原子与前置分隔不混入改发附件", async root => {
  const session = await open(root);
  const user: NativeUser = { role: "user", content: [{ type: "text", text: "原段\n\n仍是原文\n\n" }, sampleImage],
    timestamp: 1000, richText: ["原段\n\n", { type: "mention", category: "rule", url: "rule://original", label: "原规则" },
      "仍是原文\n\n", { type: "image", n: 1, ref: 7, link: photo }, "\n\n", { type: "md", data: "附件（文件）：保留.txt" }] };
  const { userId } = record(session, user, [
    { kind: "image", name: "图", ref: photo, delivery: "original" }, { kind: "file", name: "保留.txt", delivery: "reference" },
  ]);
  const edit = new SessionEdit(session, userId, () => {});
  try {
    await expect(edit.navigate(() => {}, " ", [])).rejects.toThrow("消息不能为空");
    await edit.navigate(() => {}, "新正文");
    const { options } = edit.promptInput();
    expect(options.images?.map(block => block.data)).toEqual([sampleImage.data]);
    expect(richTextToLlmText(options.richText!)).toMatch(/^新正文\n\n<IMG id="1" [^>]+\/>\n\n附件（文件）：保留.txt$/u);
  } finally {
    try { await edit.finish(); } finally { await session.dispose(); }
  }
});
