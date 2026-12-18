/** 验证 Worker 侧改发（SessionEdit）在编辑带图片的用户消息时完整保留原媒体、富文本尾部与回执。 */
import { expect, test } from "bun:test";
import { SessionManager, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import { richTextToLlmText } from "@oh-my-pi/pi-coding-agent/atoms";
import { DESKTOP_TURN, type RecordedTurn } from "@omp-bot/protocol";
import { SessionEdit } from "./session-edit.ts";
import { prepareEditedInput } from "./session-edit-input.ts";
import { attachmentSeparator, type NativeUser } from "./positioned-user-input.ts";

const sampleImage = {
  type: "image" as const,
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==",
  mimeType: "image/png",
};

function setupEditSession(supportsImage: boolean) {
  const manager = SessionManager.inMemory("/tmp/omp-edit-attach");
  const userId = manager.appendMessage({
    role: "user",
    content: [{ type: "text", text: "帮我看看这张图" }, sampleImage],
    richText: ["帮我看看这张图", "\n\n", { type: "image", n: 1, link: "local://attached-image-1.png" }],
    timestamp: 1000,
  } as never);
  manager.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "这是一张红色像素图" }],
    timestamp: 1001,
    provider: "p",
    model: "m",
    api: "openai-completions",
    stopReason: "stop",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  } as never);
  manager.appendCustomEntry(DESKTOP_TURN, {
    anchorId: userId,
    userEntryIds: [userId],
    started: 1000,
    ended: 1001,
    activities: [],
    inputs: [{
      entryId: userId,
      items: [{ kind: "image", name: "测试图.png", delivery: "original", ref: "local://attached-image-1.png" }],
    }],
  } satisfies RecordedTurn);

  const session = {
    sessionManager: manager,
    model: { provider: "p", id: "m", input: supportsImage ? ["text", "image"] : ["text"] },
    agent: { prompt: async () => {} },
    async navigateTree() {
      manager.resetLeaf();
      return { cancelled: false };
    },
    async waitForIdle() {},
  } as unknown as AgentSession;
  return { session, userId };
}

test("视觉模型改发带图消息时保留原图片块、富文本尾部与原生媒体回执", async () => {
  const { session, userId } = setupEditSession(true);
  const edit = new SessionEdit(session, userId, () => {});
  await edit.navigate(() => {}, "请重新描述这张图的颜色");

  const { receipts, options } = edit.promptInput();
  expect(receipts).toEqual([
    { kind: "image", name: "测试图.png", delivery: "original", ref: "local://attached-image-1.png" },
  ]);
  expect(options.images).toMatchObject([sampleImage]);
  expect(options.richText).toEqual([
    "请重新描述这张图的颜色",
    { type: "md", data: "\n\n" },
    { type: "image", n: 1, link: "local://attached-image-1.png" },
  ]);
});

test("切换为纯文本模型后改发带图消息时自动降级回执为仅发送引用且不附带原生图像块", async () => {
  const { session, userId } = setupEditSession(false);
  const edit = new SessionEdit(session, userId, () => {});
  await edit.navigate(() => {}, "仅根据路径继续说明");

  const { receipts, options } = edit.promptInput();
  expect(receipts).toEqual([
    { kind: "image", name: "测试图.png", delivery: "reference", ref: "local://attached-image-1.png" },
  ]);
  expect(options.images).toBeUndefined();
  expect(options.richText).toEqual([
    "仅根据路径继续说明",
    { type: "md", data: "\n\n" },
    { type: "md", data: "附件（图片）：local://attached-image-1.png（当前模型不支持图片，仅保留原件引用）" },
  ]);
});

test("改发首尾重复图片重建原生编号，并保留独立的视频、音频、文件和粘贴尾部", async () => {
  const { session } = setupEditSession(true);
  const photo = "local://attached-image-first.png";
  const video = "local://attached-video-ff47.mp4";
  const audio = "local://attached-audio-858f.wav";
  const audioBlock = { type: "audio" as const, data: "YQ==", mimeType: "audio/wav" };
  const videoFrame = { ...sampleImage, data: "other-video-image" };
  const user: NativeUser = { role: "user", content: [{ type: "text", text: "原正文" }, sampleImage, videoFrame, audioBlock],
    timestamp: 1000, richText: [
      { type: "image", n: 1, ref: 6, link: photo }, "原正文", { type: "image", n: 1, ref: 6, link: photo },
      attachmentSeparator, { type: "video", n: 2, ref: 10, link: video }, "（仅抽帧）",
      attachmentSeparator, { type: "audio", n: 1, ref: 7, link: audio },
      attachmentSeparator, { type: "md", data: "附件（文件）：原文件.txt" },
      attachmentSeparator, { type: "paste", n: 1, ref: 12, wrapped: true, content: "原粘贴" },
    ] };
  const receipts = [
    { kind: "image", name: "图.png", ref: photo, delivery: "original", offset: 0 },
    { kind: "image", name: "图.png", ref: photo, delivery: "original", offset: 3 },
    { kind: "video", name: "视频.mp4", ref: video, delivery: "preview" },
    { kind: "audio", name: "音频.wav", ref: audio, delivery: "original" },
    { kind: "file", name: "原文件.txt", delivery: "reference" },
    { kind: "paste", name: "粘贴文本", delivery: "inline" },
  ] satisfies NonNullable<RecordedTurn["inputs"]>[number]["items"];
  const result = await prepareEditedInput(session, user, receipts, "新🙂尾", [0, 4]);
  const wire = richTextToLlmText(result.options.richText!);
  expect(wire.split("\n\n")[0]).toMatch(/^<IMG id="1" [^>]+\/>新🙂尾<IMG id="1" [^>]+\/>$/u);
  expect(wire).not.toContain("原正文");
  expect(wire).toContain('<VID id="2"');
  expect(wire).toContain('<AUD id="1"');
  expect(wire).toContain("附件（文件）：原文件.txt");
  expect(wire).toContain('<ATT id="1">\n原粘贴\n</ATT>');
  expect(result.options.images?.map(block => block.data)).toEqual([sampleImage.data, videoFrame.data]);
  expect(result.options.audios).toEqual([audioBlock]);
  expect(result.receipts?.map(item => item.offset)).toEqual([0, 4, undefined, undefined, undefined, undefined]);
});

test("旧富文本在正文解析成多个原子后仍只重放已知附件尾部", async () => {
  const { session } = setupEditSession(true);
  const ref = "local://attached-image-1.png";
  const user: NativeUser = { role: "user", content: [{ type: "text", text: "原段\n\n仍是原文\n\n" }, sampleImage],
    timestamp: 1000, richText: ["原段\n\n", { type: "mention", category: "rule", url: "rule://original", label: "原规则" },
      "仍是原文\n\n", { type: "image", n: 1, ref: 7, link: ref }, "\n\n", { type: "md", data: "附件（文件）：保留.txt" }] };
  const result = await prepareEditedInput(session, user,
    [{ kind: "image", name: "图", ref, delivery: "original" }, { kind: "file", name: "保留.txt", delivery: "reference" }], "新正文");
  const wire = richTextToLlmText(result.options.richText!);
  expect(wire).toMatch(/^新正文\n\n<IMG id="1" [^>]+\/>\n\n附件（文件）：保留.txt$/u);
  await expect(prepareEditedInput(session, user, undefined, " ", [])).rejects.toThrow("消息不能为空");
});
