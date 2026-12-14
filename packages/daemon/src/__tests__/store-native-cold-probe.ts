/** 在 Bun 写者完全退出后，用独立 Node 控制面读取真实 SDK 日志。 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isRecord } from "@omp-bot/contracts";
import { RuntimeStore, readNativeSession, type SessionRow } from "../store.js";

const root = process.cwd();
const guiRoot = join(root, "managed sessions");
const database = join(root, "cold-storage.sqlite");
const sourceId = "main";
const forkId = "fresh-fork";
const dirs = join(root, "Nested Temp");
const names = readdirSync(guiRoot, { recursive: true, encoding: "utf8" });

function sessionRow(sessionId: string, cwd: string, sourceKind: SessionRow["sourceKind"]) {
  const matches = names.filter((name) => name.endsWith(`_${sessionId}.jsonl`));
  const match = matches[0];
  assert.equal(matches.length, 1);
  assert.ok(match);
  return {
    sessionId,
    cwd,
    sessionFile: join(guiRoot, match),
    modelId: null,
    sourceKind,
    inheritedThrough: 0,
    importBoundaryEntryId: null,
    schedulesReconfirmedAt: null,
  };
}

const source = sessionRow(sourceId, join(dirs, "Secondary Worktree"), "gui_native");
const fork = sessionRow(forkId, join(dirs, "Primary Workspace"), "forked_from_gui");
const sourceBytes = readFileSync(source.sessionFile);
const forkBytes = readFileSync(fork.sessionFile);
// 命名角色不是控制面可证明的默认模型；分叉的新默认模型必须保留精确上游身份。
assert.equal(readNativeSession(source.sessionFile, source).modelId, null);
assert.equal(readNativeSession(fork.sessionFile, fork).modelId, "mock/fork-default@upstream");

const store = new RuntimeStore(database);
try {
  store.register(source);
  store.register(fork);
  // 长分支的预设与末尾前缀分处不同页，按真实游标冷读，不能跳过或重读消息。
  let cursor: string | undefined;
  let preset = false;
  let prelude = false;
  let count = 0;
  for (;;) {
    const history = store.history(forkId, cursor, 64);
    for (const { type, record } of history.entries) {
      if (type === "model_preset" && record.preset === "活动预设" && record.parentId !== null)
        preset = true;
      if (type === "message") {
        assert(preset);
        assert(!prelude);
        assert(isRecord(record.message));
        assert.equal(record.message.role, "user");
        count++;
        assert.equal(record.message.timestamp, count);
      }
      if (type === "custom_message" && record.customType === "storage-prelude")
        prelude = record.promptPrelude === true;
    }
    if (history.nextEntryId === null) break;
    cursor = history.nextEntryId;
  }
  assert.equal(count, 144);
  assert(prelude);
  store.reindex(sourceId);
  store.reindex(forkId);
  assert.deepEqual(
    store.due(100).map(({ sessionId, scheduledPromptId }) => [sessionId, scheduledPromptId]),
    [[sourceId, "1"]],
  );
  store.reconfirm(forkId, "2026-01-01T00:00:00.000Z");
} finally {
  store.close();
}

const reopened = new RuntimeStore(database);
try {
  reopened.reindex(forkId);
  assert.deepEqual(
    reopened.due(100).map(({ sessionId, scheduledPromptId }) => [sessionId, scheduledPromptId]),
    [
      [forkId, "1"],
      [sourceId, "1"],
    ],
  );
} finally {
  reopened.close();
}
assert.deepEqual(readFileSync(source.sessionFile), sourceBytes);
assert.deepEqual(readFileSync(fork.sessionFile), forkBytes);
