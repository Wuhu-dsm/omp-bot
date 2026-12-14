/** 通过原生 API 建立分支，再核验移动或分叉后的持久语义。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readScheduledPrompts } from "@oh-my-pi/pi-coding-agent/session/scheduled-prompts";
import type { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import { parseEffort } from "@oh-my-pi/pi-coding-agent/thinking/levels";
import type { ManagedSession } from "@omp-bot/contracts";
import { forkManagedSession, openManagedSession } from "../managed-storage.js";

/** 精确模型包括上游来源，预设中的未来选择不能覆盖它。 */
export const activeModel = "mock/provider-test@upstream";
const high = parseEffort("high");
assert(high);
const activePreset = {
  preset: "活动预设",
  roles: { default: "mock/future-default", smol: null },
  defaultThinkingLevel: high,
} as const;
// 让活动分支跨越上游 1 MiB 流式写入块，逐条验证分叉后正文和顺序。
const messageCount = 144;
const body = "x".repeat(8192);
const inheritedSchedules = {
  nextId: 2,
  prompts: [{ id: 1, text: "继承但不自动投递", dueAt: 100, createdAt: 10 }],
};

/** 在旁支清除预设并记入定时快照，再回到有预设的活动分支。 */
export function recordStorageBranches(session: SessionManager): string {
  assert.equal(session.getModelPreset(), undefined);
  const shared = session.appendModelChange("mock/default-role");
  session.appendModelChange(activeModel, "smol");
  session.appendModelPreset(activePreset);
  for (let i = 0; i < messageCount; i++) {
    session.appendMessage({ role: "user", content: `第${i}条：${body}`, timestamp: i + 1 });
  }
  const prelude = session.appendCustomMessageEntry(
    "storage-prelude",
    "仅作提示前缀",
    false,
    undefined,
    "agent",
    undefined,
    undefined,
    true,
  );
  session.branch(shared);
  session.appendModelChange("mock/inactive");
  session.appendModelPreset(null);
  session.appendCustomEntry("scheduled_prompts", inheritedSchedules);
  assert.equal(session.getModelPreset(), null);
  session.branch(prelude);
  session.appendCustomEntry("storage_probe", { active: true });
  return prelude;
}

/** 预设和前缀跟随活动分支，而完整定时快照跨分支读取。 */
export function assertActiveBranch(session: SessionManager, prelude: string): void {
  assert.deepEqual(session.getModelPreset(), activePreset);
  let count = 0;
  let foundPrelude = false;
  for (const entry of session.getBranch()) {
    if (entry.type === "message" && entry.message.role === "user") {
      assert.equal(entry.message.content, `第${count}条：${body}`);
      count++;
    }
    if (entry.type === "custom_message" && entry.id === prelude) {
      assert.equal(count, messageCount);
      foundPrelude = entry.promptPrelude === true;
    }
  }
  assert.equal(count, messageCount);
  assert(foundPrelude);
  assert.deepEqual(readScheduledPrompts(session.getEntries()), inheritedSchedules);
}

/** 验证分叉保留定时快照、复制工件，并且从不改写源日志。 */
export async function confirmGuiFork(
  config: ManagedSession,
  source: string,
  prelude: string,
  spill: string,
  live: () => void,
): Promise<void> {
  const sourceBytes = readFileSync(source);
  const fork = await forkManagedSession(config, source, live);
  const file = fork.getSessionFile();
  assert.ok(file);
  assert.equal(fork.getHeader()?.parentSession, "main");
  assert.equal(fork.getSessionId(), config.sessionId);
  assertActiveBranch(fork, prelude);
  assert.equal(readFileSync(join(file.slice(0, -6), "local", `${spill}.log`), "utf8"), "原生工件");
  await fork.close();

  const reopened = await openManagedSession(
    { ...config, sessionFile: file, modelId: activeModel },
    live,
  );
  assertActiveBranch(reopened, prelude);
  reopened.appendModelChange("mock/fork-default@upstream");
  await reopened.flush();
  await reopened.close();
  assert.deepEqual(readFileSync(source), sourceBytes);
}
