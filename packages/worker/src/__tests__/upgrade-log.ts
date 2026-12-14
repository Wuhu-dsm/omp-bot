/** 使用新版 SDK 的只读解析与分支重建，核验关闭后的跨版日志。 */
import assert from "node:assert/strict";
import { buildSessionContext } from "@oh-my-pi/pi-coding-agent/session/session-context";
import { loadEntriesFromFile } from "@oh-my-pi/pi-coding-agent/session/session-loader";

/** 旧版写入的用户消息。 */
export const oldPrompt = "升级探针：旧版离线回合";
/** 新版追加的用户消息。 */
export const newPrompt = "升级探针：新版离线续写";
/** 共享离线流输出；新旧两个真实回合都应收到增量。 */
export const replyText = "离线处理完成。";
/** 静态模型目录中受管恢复时不允许改写的模型。 */
export const upgradeModelId = "openai/gpt-4o-mini";
/** 不存在于两个版本的内置目录，仅写入旧版进程沙箱中的模型缓存。 */
export const cacheOnlyModelId = "openai/upgrade-probe-cached-only";

/** 独立进程冷读日志，不打开写者，不创建或恢复运行态。 */
export async function verifyUpgradeLog(
  file: string,
  sessionId: string,
  cwd: string,
  modelId: string,
): Promise<void> {
  const [header, ...entries] = await loadEntriesFromFile(file, undefined, { throwIfMissing: true });
  assert(header?.type === "session");
  assert.equal(header.version, 3);
  assert.equal(header.id, sessionId);
  assert.equal(header.cwd, cwd);
  assert(
    entries.every((entry) => entry.type !== "session"),
    "日志只能有一个会话头",
  );
  const { messages, models } = buildSessionContext(entries);
  assert.equal(models.default, modelId, "冷读时模型身份发生变化");
  const turns = messages.flatMap((message) => {
    if (message.role !== "user" && message.role !== "assistant") return [];
    const text =
      typeof message.content === "string"
        ? message.content
        : message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
    if (message.role === "assistant") {
      assert.equal(`${message.provider}/${message.model}`, modelId);
      assert.equal(message.stopReason, "stop");
    }
    return [{ role: message.role, text }];
  });
  assert.deepEqual(turns, [
    { role: "user", text: oldPrompt },
    { role: "assistant", text: replyText },
    { role: "user", text: newPrompt },
    { role: "assistant", text: replyText },
  ]);
}
