/** 验证 Worker 侧改发（SessionEdit）在编辑带图片的用户消息时完整保留原媒体、富文本尾部与回执。 */
import { expect, test } from "bun:test";
import { SessionManager, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import { DESKTOP_TURN, type RecordedTurn } from "@omp-bot/protocol";
import { SessionEdit } from "./session-edit.ts";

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
  await edit.navigate(() => {});

  expect(edit.preservedReceipts).toEqual([
    { kind: "image", name: "测试图.png", delivery: "original", ref: "local://attached-image-1.png" },
  ]);
  const options = edit.promptOptions("请重新描述这张图的颜色");
  expect(options.images).toEqual([sampleImage]);
  expect(options.richText).toEqual([
    "请重新描述这张图的颜色",
    "\n\n",
    { type: "image", n: 1, link: "local://attached-image-1.png" },
  ]);
});

test("切换为纯文本模型后改发带图消息时自动降级回执为仅发送引用且不附带原生图像块", async () => {
  const { session, userId } = setupEditSession(false);
  const edit = new SessionEdit(session, userId, () => {});
  await edit.navigate(() => {});

  expect(edit.preservedReceipts).toEqual([
    { kind: "image", name: "测试图.png", delivery: "reference", ref: "local://attached-image-1.png" },
  ]);
  const options = edit.promptOptions("仅根据路径继续说明");
  expect(options.images).toBeUndefined();
  expect(options.richText).toEqual([
    "仅根据路径继续说明",
    "\n\n",
    { type: "image", n: 1, link: "local://attached-image-1.png" },
  ]);
});
