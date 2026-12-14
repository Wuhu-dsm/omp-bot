/** 冷读只采信本会话、原轮次、同租约且经账本确认的连续镜像。 */
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type ManagedSession, TURN_EVIDENCE_DIR, type TurnWriteEvidence } from "@omp-bot/contracts";
import { expect, test } from "vitest";
import { RuntimeStore } from "../store.js";
import { indexTurnEvidence } from "../turn-evidence.js";

const time = "2026-06-01T00:00:00.000Z";
const timestamp = Date.parse(time);
const root = resolve("attachments/.tmp");
const path = "note.txt";
const turnId = "owner";

function fixture() {
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, "turn-proof-"));
  const sessionFile = join(dir, "session.jsonl");
  const database = join(dir, "runtime.sqlite");
  const artifactDir = join(dir, "artifacts");
  const session: ManagedSession = {
    sessionId: "session",
    sessionFile,
    artifactDir,
    cwd: dir,
    guiRoot: dir,
    agentDir: dir,
    modelId: null,
  };
  const store = new RuntimeStore(database);
  store.register({
    ...session,
    sourceKind: "gui_native",
    inheritedThrough: 0,
    importBoundaryEntryId: null,
    schedulesReconfirmedAt: null,
  });
  store.beginLease(
    { sessionId: session.sessionId, workerInstanceId: "writer", leaseEpoch: 1 },
    101,
  );
  const records = [
    { type: "session", version: 3, cwd: dir, id: session.sessionId, timestamp: time },
    {
      id: turnId,
      type: "message",
      parentId: null,
      timestamp: time,
      message: { role: "user", content: "记录工作区修改", timestamp },
    },
    {
      id: "other",
      type: "message",
      parentId: turnId,
      timestamp: time,
      message: { role: "user", content: "另一轮", timestamp: timestamp + 1 },
    },
  ];
  writeFileSync(sessionFile, `${records.map((record) => JSON.stringify(record)).join("\n")}\n`);
  return { store, session, dir, database };
}

function digest(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

function evidence(
  store: RuntimeStore,
  session: ManagedSession,
  before: string | null,
  after: string | null,
  previousWriteId: string | null,
  status: "completed" | "pending",
  owner = turnId,
) {
  const writeId = randomUUID();
  const dir = join(session.artifactDir, TURN_EVIDENCE_DIR, writeId);
  mkdirSync(dir, { recursive: true });
  const first = before === null ? null : Buffer.from(before);
  const last = after === null ? null : Buffer.from(after);
  const intent: TurnWriteEvidence = {
    writeId,
    previousWriteId,
    turnId: owner,
    path,
    pathKey: "NOTE.TXT",
    leaseEpoch: 1,
    callId: `call-${writeId}`,
    userTimestamp: timestamp,
    sessionId: session.sessionId,
    actor: "main",
    parentCallId: null,
    before: first === null ? null : { bytes: first.length, sha256: digest(first) },
    after: last === null ? null : { bytes: last.length, sha256: digest(last) },
  };
  const raw = Buffer.from(JSON.stringify(intent));
  writeFileSync(join(dir, "intent.json"), raw);
  if (first !== null) writeFileSync(join(dir, "before.bin"), first);
  if (last !== null) writeFileSync(join(dir, "after.bin"), last);
  writeFileSync(join(dir, "complete.sha256"), digest(raw));
  const { sessionId, leaseEpoch } = intent;
  store.dispatch({
    operationId: writeId,
    clientRequestId: writeId,
    sessionId,
    leaseEpoch,
    targetSummary: `${owner}:${path}`,
    operationKind: { type: "file_write", hasSideEffect: true },
  });
  if (status === "completed")
    store.receipt({ operationId: writeId, sessionId, leaseEpoch, status });
  return { writeId, dir };
}

test("续写依据首镜像与末镜像；断链、未知及不同原生用户节点不混入", () => {
  const { store, session, dir, database } = fixture();
  let reopened: RuntimeStore | undefined;
  try {
    const first = evidence(store, session, "original\n", "intermediate\n", null, "completed");
    const second = evidence(
      store,
      session,
      "intermediate\n",
      "verified\n",
      first.writeId,
      "completed",
    );
    const broken = evidence(store, session, "external\n", "bad\n", second.writeId, "completed");
    evidence(store, session, "bad\n", "not-confirmed\n", broken.writeId, "pending");
    evidence(store, session, "unrelated\n", "wrong-owner\n", null, "completed", "other");
    store.adjudicate();
    store.close();
    reopened = new RuntimeStore(database);
    indexTurnEvidence(reopened, session);
    expect(reopened.turnDiffs(session.sessionId, turnId)).toEqual([
      {
        path,
        status: "modified",
        patch: "--- a/note.txt\n+++ b/note.txt\n@@ -1,1 +1,1 @@\n-original\n+verified\n",
      },
    ]);
    expect(reopened.turnDiffs(session.sessionId, "other")).toEqual([]);
    writeFileSync(join(second.dir, "after.bin"), "tampered\n");
    indexTurnEvidence(reopened, session);
    expect(reopened.turnDiffs(session.sessionId, turnId)[0]?.patch).toMatch(
      /-original\n\+intermediate\n$/,
    );
    reopened.replaceTurnDiffs(session.sessionId, "other", [
      { path, status: "added", patch: "旧索引" },
    ]);
    const legacy = { path, status: "added", patch: "无文件操作账本的旧索引" } as const;
    reopened.replaceTurnDiffs(session.sessionId, "legacy", [legacy]);
    // 文件账本仍在，仅整棵 Worker 工件丢失；不得保留已经无法核对的净差异。
    rmSync(join(session.artifactDir, TURN_EVIDENCE_DIR), { recursive: true, force: true });
    indexTurnEvidence(reopened, session);
    expect(reopened.turnDiffs(session.sessionId, turnId)).toEqual([]);
    // 此处另一轮也有真正的完成账本，虽用户不匹配仍应清空。
    expect(reopened.turnDiffs(session.sessionId, "other")).toEqual([]);
    expect(reopened.turnDiffs(session.sessionId, "legacy")).toEqual([legacy]);
  } finally {
    (reopened ?? store).close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("镜像与完成标记不能自行解除未知，后续确认也不跨过未决写", () => {
  const { store, session, dir } = fixture();
  try {
    const first = evidence(store, session, "original\n", "verified\n", null, "completed");
    const pending = evidence(store, session, "verified\n", "unknown\n", first.writeId, "pending");
    evidence(store, session, "unknown\n", "later\n", pending.writeId, "completed");
    store.adjudicate();
    indexTurnEvidence(store, session);
    expect(store.operation(pending.writeId)?.status).toBe("outcome_unknown");
    expect(store.turnDiffs(session.sessionId, turnId)[0]?.patch).toMatch(
      /-original\n\+verified\n$/,
    );
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("空文件不是缺失文件，先创建再删除只抵消本轮的同一路径", () => {
  const { store, session, dir } = fixture();
  try {
    const created = evidence(store, session, null, "", null, "completed");
    indexTurnEvidence(store, session);
    expect(store.turnDiffs(session.sessionId, turnId)).toEqual([
      { path, status: "added", patch: "--- /dev/null\n+++ b/note.txt\n" },
    ]);
    evidence(store, session, "", null, created.writeId, "completed");
    indexTurnEvidence(store, session);
    expect(store.turnDiffs(session.sessionId, turnId)).toEqual([]);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
