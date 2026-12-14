import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  OperationIdentity,
  OperationOutcomePayload,
  SessionLeaseIdentity,
} from "@omp-bot/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type DuePrompt, RuntimeStore, readNativeSession, type SessionRow } from "../store.js";

const timestamp = "2026-06-01T00:00:00.000Z";
const defaultId = "chat";
const root = resolve("attachments/.tmp");
const lease = (
  sessionId = defaultId,
  leaseEpoch = 1,
  workerInstanceId = `${sessionId}-${leaseEpoch}`,
) => ({
  sessionId,
  leaseEpoch,
  workerInstanceId,
});
const op = (
  operationId: string,
  current: SessionLeaseIdentity,
  type = "send_prompt",
  clientRequestId = `req-${operationId}`,
): OperationIdentity => ({
  operationId,
  clientRequestId,
  sessionId: current.sessionId,
  leaseEpoch: current.leaseEpoch,
  operationKind: { type, hasSideEffect: type !== "abort" },
  targetSummary: "测试目标",
});
const outcome = (
  operation: OperationIdentity,
  status: OperationOutcomePayload["status"] = "completed",
): OperationOutcomePayload => ({
  operationId: operation.operationId,
  sessionId: operation.sessionId,
  leaseEpoch: operation.leaseEpoch,
  status,
});

function record(id: string, parentId: string | null, type: string, fields = {}) {
  return { id, parentId, type, timestamp, ...fields };
}

function schedule(id: string, parentId: string | null, nextId: number, ids: readonly number[]) {
  return record(id, parentId, "custom", {
    customType: "scheduled_prompts",
    data: {
      nextId,
      prompts: ids.map((id) => ({ id, text: `提示 ${id}`, dueAt: 100, createdAt: 10 })),
    },
  });
}

function lines(...values: readonly object[]): string {
  return `${values.map((value) => JSON.stringify(value)).join("\n")}\n`;
}

function findDue(store: RuntimeStore, id: number, sessionId = defaultId): DuePrompt {
  const due = store
    .due(100)
    .find((item) => item.sessionId === sessionId && item.scheduledPromptId === String(id));
  if (!due) throw new Error(`缺少到期提示 ${id}`);
  return due;
}

describe("RuntimeStore", () => {
  let dir: string;
  let database: string;
  let store: RuntimeStore | undefined;

  beforeEach(() => {
    mkdirSync(root, { recursive: true });
    dir = mkdtempSync(join(root, "ledger-"));
    database = join(dir, "runtime.sqlite");
    store = new RuntimeStore(database);
  });

  afterEach(() => {
    store?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function current(): RuntimeStore {
    if (!store) throw new Error("测试没有打开数据库");
    return store;
  }

  function reopen(): RuntimeStore {
    store?.close();
    store = new RuntimeStore(database);
    return store;
  }

  function register(
    sessionId = defaultId,
    sourceKind: SessionRow["sourceKind"] = "gui_native",
    inheritedThrough = 0,
  ): string {
    const file = join(dir, `${sessionId}.jsonl`);
    const title = { type: "title", v: 1, title: "测试历史", updatedAt: timestamp, pad: "" };
    title.pad = " ".repeat(256 - Buffer.byteLength(lines(title)));
    writeFileSync(
      file,
      lines(title, { type: "session", version: 3, cwd: dir, id: sessionId, timestamp }),
    );
    current().register({
      sessionId,
      cwd: dir,
      sessionFile: file,
      modelId: null,
      sourceKind,
      inheritedThrough,
      importBoundaryEntryId: sourceKind === "imported_from_tui" ? "base" : null,
      schedulesReconfirmedAt: null,
    });
    return file;
  }

  function crashChild(file: string, program: string): number {
    store?.close();
    store = undefined;
    const child = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "-e",
        `
      import { writeSync, appendFileSync } from 'node:fs';
      import { RuntimeStore } from ${JSON.stringify(new URL("../store.ts", import.meta.url).href)};
      const [database, file] = process.argv.slice(1);
      const store = new RuntimeStore(database);
      ${program}
      writeSync(1, String(process.pid));
      process.kill(process.pid, 'SIGKILL');
    `,
        database,
        file,
      ],
      {
        timeout: 7000,
        encoding: "utf8",
        windowsHide: true,
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          HOME: dir,
          USERPROFILE: dir,
          LOCALAPPDATA: dir,
          APPDATA: dir,
          TMP: dir,
          TEMP: dir,
          TMPDIR: dir,
        },
      },
    );
    expect(child.error).toBeUndefined();
    expect(child.stderr.trim()).toBe("");
    expect(child.status).not.toBe(0);
    expect(child.stdout).toMatch(/^\d+$/);
    return Number(child.stdout);
  }

  it("同时记录派发及请求，操作标识或请求冲突不会消耗第二个意图", () => {
    register();
    const db = current();
    const active = lease();
    db.beginLease(active, 101);
    const original = op("send", active);
    db.dispatch(original);
    expect(() => db.dispatch(op("other", active, "send_prompt", original.clientRequestId))).toThrow(
      expect.objectContaining({ code: "duplicate_client_request" }),
    );
    expect(() => db.dispatch(op("send", active, "abort", "new-request"))).toThrow();
    expect(db.seen("new-request")).toBe(false);
    expect(db.operation("other")).toBeUndefined();
    expect(db.operation("send")).toMatchObject({
      status: "dispatched",
      operationKind: { type: "send_prompt" },
    });
    db.receipt(outcome(original));
    expect(() => db.receipt(outcome(original, "failed"))).toThrow();
    expect(db.operation("send")).toMatchObject({ status: "completed", targetSummary: "测试目标" });
    db.consume("new-request");
    expect(() => db.consume("new-request")).toThrow(
      expect.objectContaining({ code: "duplicate_client_request" }),
    );
  });

  it("原管道热失联后只接纳连续迟到证据，人工对账不能伪造或覆盖它", () => {
    register();
    register("other");
    const db = current();
    const active = lease();
    db.beginLease(active, 101);
    const head = { ...active, direction: "worker_to_daemon" as const };
    db.watermark({ ...head, seq: 0 });
    db.watermark({ ...head, direction: "daemon_to_worker", seq: 0 });
    expect(() => db.watermark({ ...head, seq: 0 })).toThrow();
    expect(() => db.watermark({ ...head, seq: 2 })).toThrow();
    const send = op("send", active);
    db.dispatch(send);
    db.dispatch(op("read-only", active, "abort"));
    expect(db.adjudicate(active)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ operationId: "read-only", status: "cancelled" }),
        expect.objectContaining({
          operationId: "send",
          status: "outcome_unknown",
          autoRetryForbidden: true,
        }),
      ]),
    );
    expect(() => db.dispatch(op("after-loss", active))).toThrow();
    expect(() => db.watermark({ ...head, direction: "daemon_to_worker", seq: 1 })).toThrow();
    db.watermark({ ...head, seq: 1 });
    expect(() => db.receipt({ ...outcome(send), sessionId: "other" })).toThrow();
    const accept = {
      type: "reconcile_outcome",
      operationId: "send",
      decision: "accept_receipt",
      receiptSummary: "客户端自称已完成",
    } as const;
    expect(() => db.reconcile(defaultId, "accept", accept)).toThrow();
    expect(db.seen("accept")).toBe(false);
    const evidence = { ...outcome(send, "failed"), reason: "真实失败回执" };
    expect(db.receipt(evidence).status).toBe("outcome_unknown");
    expect(db.receipt(evidence).status).toBe("outcome_unknown");
    expect(() => db.receipt(outcome(send))).toThrow();
    expect(db.late("send")).toEqual(evidence);
    expect(() => db.reconcile("other", "accept", accept)).toThrow();
    db.reconcile(defaultId, "keep", {
      type: "reconcile_outcome",
      operationId: "send",
      decision: "keep_unknown",
    });
    expect(db.pending(defaultId).map((row) => row.operationId)).toEqual(["send"]);
    db.endLease(active);
    expect(() => db.watermark({ ...head, seq: 2 })).toThrow();
    expect(() => db.receipt(evidence)).toThrow();
    const recovered = reopen();
    expect(recovered.reconcile(defaultId, "accept", accept)).toMatchObject({
      status: "failed",
      reason: "真实失败回执",
    });
    expect(recovered.pending(defaultId)).toEqual([]);
    expect(() => recovered.reconcile(defaultId, "again", accept)).toThrow();
    expect(recovered.seen("again")).toBe(false);
  });

  it("真正强杀中断第二条并列投递：首条补清理、第二条未知、第三条仍可投递", () => {
    const file = register();
    appendFileSync(file, lines(schedule("initial", null, 4, [3, 1, 2])));
    const pid = crashChild(
      file,
      `
      const lease = { sessionId: 'chat', leaseEpoch: 1, workerInstanceId: 'crashed' };
      store.beginLease(lease, process.pid);
      store.watermark({ ...lease, direction: 'daemon_to_worker', seq: 0 });
      store.nextCursor('chat');
      store.reindex('chat');
      const due = store.due(100);
      const make = (id) => ({ operationId: id, clientRequestId: 'req-' + id, sessionId: 'chat', leaseEpoch: 1,
        operationKind: { type: 'deliver_scheduled_prompt', hasSideEffect: true }, targetSummary: '定时提示' });
      store.dispatch(make('first'), due[0]);
      store.receipt({ operationId: 'first', sessionId: 'chat', leaseEpoch: 1, status: 'completed' });
      store.dispatch(make('second'), due[1]);
    `,
    );
    const db = reopen();
    expect(db.session(defaultId)).toMatchObject({ writerPid: pid, leaseEpoch: 1, cursor: 1 });
    expect(() =>
      db.watermark({ ...lease(defaultId, 1, "crashed"), seq: 1, direction: "daemon_to_worker" }),
    ).toThrow();
    expect(db.adjudicate().map(({ operationId, status }) => ({ operationId, status }))).toEqual([
      { operationId: "second", status: "outcome_unknown" },
    ]);
    expect(db.due(100)).toEqual([]);
    expect(() => db.reindex(defaultId)).toThrow(
      expect.objectContaining({ code: "session_readonly_quarantined" }),
    );
    expect(() => db.retireOrphan(defaultId, pid + 1)).toThrow();
    expect(db.session(defaultId)?.writerPid).toBe(pid);
    db.retireOrphan(defaultId, pid);
    expect(db.due(100)).toEqual([]);
    db.reindex(defaultId);
    expect(db.nextCursor(defaultId)).toBe(2);
    expect(db.due(100).map(({ scheduledPromptId }) => scheduledPromptId)).toEqual(["3"]);
    expect(db.toClear(defaultId)).toEqual(["1"]);
    expect(db.seen("req-second")).toBe(true);
    expect(() => db.beginLease(lease(defaultId, 2, "crashed"), pid)).toThrow();
    const next = lease(defaultId, 2);
    db.beginLease(next, pid);
    expect(() => db.retireOrphan(defaultId, pid)).toThrow();
    expect(db.session(defaultId)?.writerPid).toBe(pid);
    db.watermark({ ...next, seq: 0, direction: "daemon_to_worker" });
    expect(() =>
      db.receipt({
        operationId: "second",
        sessionId: defaultId,
        leaseEpoch: 1,
        status: "completed",
      }),
    ).toThrow();
    db.dispatch(op("cleanup", next, "clear_delivered"), undefined, "1");
    appendFileSync(file, lines(schedule("clear", "initial", 4, [2, 3])));
    db.reindex(defaultId);
    db.receipt(outcome(op("cleanup", next, "clear_delivered")));
    expect(db.toClear(defaultId)).toEqual([]);
    const third = op("third", next, "deliver_scheduled_prompt");
    db.dispatch(third, findDue(db, 3));
    db.receipt(outcome(third));
    expect(db.due(100)).toEqual([]);
    expect(db.toClear(defaultId)).toEqual(["3"]);
  });

  it("热写者在落盘后、通知前真实退出：补扫辨认新增和取消", async () => {
    const file = register();
    const db = current();
    const active = lease();
    appendFileSync(file, lines(schedule("old", null, 2, [1])));
    const child = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
      import { appendFileSync, readFileSync } from 'node:fs';
      const snapshot = readFileSync(0);
      appendFileSync(process.argv[1], snapshot, { flush: true });
      process.kill(process.pid, 'SIGKILL');
    `,
        file,
      ],
      {
        stdio: ["pipe", "ignore", "ignore"],
        windowsHide: true,
        env: {
          SystemRoot: process.env.SystemRoot,
          HOME: dir,
          USERPROFILE: dir,
          TEMP: dir,
          TMP: dir,
        },
      },
    );
    const closed = once(child, "close");
    try {
      if (child.pid === undefined) throw new Error("未能启动测试写者");
      db.beginLease(active, child.pid);
      db.reindex(defaultId);
      expect(db.due(100).map(({ scheduledPromptId }) => scheduledPromptId)).toEqual(["1"]);
      db.dispatch(op("add", active, "add_schedule"));
      child.stdin.end(lines(schedule("persisted", "old", 3, [2])));
      const [code] = await closed;
      expect(code).not.toBe(0);
      db.adjudicate(active);
      expect(db.due(100)).toEqual([]);
      expect(() => db.reindex(defaultId)).toThrow();
      db.endLease(active);
      db.reindex(defaultId);
      expect(db.due(100).map(({ scheduledPromptId }) => scheduledPromptId)).toEqual(["2"]);
      expect(db.operation("add")?.status).toBe("outcome_unknown");
    } finally {
      child.kill("SIGKILL");
      await closed;
    }
  });

  it("取消意图与派发互斥，失败或中止的投递保留定义但不自动重试", () => {
    const file = register();
    appendFileSync(file, lines(schedule("initial", null, 4, [1, 2, 3])));
    const db = current();
    const active = lease();
    db.beginLease(active, 101);
    db.reindex(defaultId);
    const first = findDue(db, 1);
    const cancel = op("cancel", active, "cancel_schedule");
    db.dispatch(cancel, undefined, "1");
    expect(() => db.dispatch(op("blocked", active, "deliver_scheduled_prompt"), first)).toThrow();
    expect(db.seen("req-blocked")).toBe(false);
    appendFileSync(file, lines(schedule("cancelled", "initial", 4, [2, 3])));
    db.receipt(outcome(cancel));
    db.reindex(defaultId);
    const second = op("second", active, "deliver_scheduled_prompt");
    db.dispatch(second, findDue(db, 2));
    expect(() =>
      db.dispatch(op("competing-cancel", active, "cancel_schedule"), undefined, "2"),
    ).toThrow();
    db.receipt(outcome(second, "failed"));
    const third = op("third", active, "deliver_scheduled_prompt");
    db.dispatch(third, findDue(db, 3));
    db.receipt(outcome(third, "cancelled"));
    db.reindex(defaultId);
    expect(db.due(100)).toEqual([]);
    expect(db.toClear(defaultId)).toEqual([]);
    expect(readNativeSession(file, { sessionId: defaultId, cwd: dir }).schedules.prompts.size).toBe(
      2,
    );
    db.dispatch(op("cancel-failed", active, "cancel_schedule"), undefined, "2");
  });

  it("导入副本隔离继承提示，确认与投递彼此独立且跨重启持久", () => {
    const first = register();
    const imported = register("import", "imported_from_tui", 1);
    appendFileSync(first, lines(schedule("base", null, 2, [1])));
    appendFileSync(
      imported,
      lines(schedule("base", null, 2, [1]), schedule("local", "base", 3, [1, 2])),
    );
    const db = current();
    db.reindex(defaultId);
    db.reindex("import");
    const original = lease();
    db.beginLease(original, 101);
    db.dispatch(op("source-delivery", original, "deliver_scheduled_prompt"), findDue(db, 1));
    db.receipt(outcome(op("source-delivery", original)));
    db.endLease(original);
    expect(
      db.due(100).map(({ sessionId, scheduledPromptId }) => [sessionId, scheduledPromptId]),
    ).toEqual([["import", "2"]]);
    db.reconfirm("import", timestamp);
    db.reconfirm("import", "2026-06-01T00:30:00.000Z");
    const recovered = reopen();
    expect(recovered.session("import")?.schedulesReconfirmedAt).toBe(timestamp);
    recovered.adjudicate();
    recovered.reindex(defaultId);
    recovered.reindex("import");
    expect(
      recovered.due(100).map(({ sessionId, scheduledPromptId }) => [sessionId, scheduledPromptId]),
    ).toEqual([
      ["import", "1"],
      ["import", "2"],
    ]);
    expect(recovered.toClear(defaultId)).toEqual(["1"]);
  });

  it("分叉没有可信继承水位时，原始快照不会按新建提醒自动激活", () => {
    const file = register("fork", "forked_from_gui");
    appendFileSync(file, lines(schedule("copied", null, 3, [2])));
    const db = current();
    db.reindex("fork");
    expect(db.due(100)).toEqual([]);
    appendFileSync(file, lines(schedule("local", "copied", 4, [2, 3])));
    db.reindex("fork");
    expect(db.due(100).map(({ scheduledPromptId }) => scheduledPromptId)).toEqual(["3"]);
    db.reconfirm("fork", timestamp);
    expect(db.due(100).map(({ scheduledPromptId }) => scheduledPromptId)).toEqual(["2", "3"]);
  });

  it("原生最新快照跨分支胜出，但回滚、错头及坏尾不得重新激活定义", () => {
    const file = register();
    const firstBytes = readFileSync(file);
    const db = current();
    const old = schedule("old", null, 2, [1]);
    const newBranch = schedule("latest", null, 3, [2]);
    appendFileSync(file, lines(old, newBranch));
    db.reindex(defaultId);
    expect(db.due(100).map(({ scheduledPromptId }) => scheduledPromptId)).toEqual(["2"]);
    appendFileSync(file, '{"type":"cus');
    expect(db.due(100)).toEqual([]);
    expect(() => db.reindex(defaultId)).toThrow();
    writeFileSync(file, firstBytes);
    appendFileSync(file, lines(old));
    expect(() => db.reindex(defaultId)).toThrow();
    expect(db.due(100)).toEqual([]);
    writeFileSync(
      file,
      lines({ type: "session", version: 3, cwd: dir, id: "other", timestamp }, newBranch),
    );
    expect(() => db.history(defaultId)).toThrow();
  });

  it("在零写者时分页读原生历史及持久差异，重复路径不会部分覆盖", () => {
    const file = register();
    const db = current();
    const user = record("user", null, "message", {
      message: { role: "user", content: "一轮内容" },
    });
    const selected = record("model", "user", "model_change", { model: "offline/stable" });
    const side = record("side", "user", "model_change", {
      model: "offline/other",
      activeLeafId: "model",
    });
    appendFileSync(file, lines(user, selected, side));
    const before = readFileSync(file);
    expect(readNativeSession(file, { sessionId: defaultId, cwd: dir }).modelId).toBe(
      "offline/stable",
    );
    const history = db.history(defaultId, undefined, 2);
    expect(history.header?.title).toBe("测试历史");
    expect(history.entries.map(({ id, parentId }) => [id, parentId])).toEqual([
      ["user", null],
      ["model", "user"],
    ]);
    expect(history.entries[0]?.record).toEqual(user);
    expect(history.nextEntryId).toBe("model");
    expect(db.history(defaultId, "model", 2)).toMatchObject({
      entries: [{ id: "side", parentId: "user" }],
      nextEntryId: null,
    });
    expect(() => db.history(defaultId, "missing", 1)).toThrow();
    const change = {
      path: "src/index.ts",
      status: "modified",
      patch: "@@ -1 +1 @@\n-old\n+new",
    } as const;
    db.replaceTurnDiffs(defaultId, "user", [change]);
    expect(() =>
      db.replaceTurnDiffs(defaultId, "user", [{ ...change, patch: "new" }, change]),
    ).toThrow();
    const recovered = reopen();
    expect(recovered.turnDiffs(defaultId, "user")).toEqual([change]);
    expect(recovered.turnDiffs(defaultId, "side")).toEqual([]);
    expect(recovered.session(defaultId)?.writerPid).toBeNull();
    expect(readFileSync(file)).toEqual(before);
  });

  it("持久化结构化模型身份、升级旧账本并拒绝残缺或矛盾列", () => {
    const file = register();
    const db = current();
    const routed = { provider: "gateway", id: "plain", upstream: "direct" } as const;
    db.ready(defaultId, file, "gateway/plain@direct", routed);
    expect(db.session(defaultId)?.modelIdentity).toEqual(routed);
    // 已证明的结构化身份不得被无身份 ready 静默抹空，也不得被矛盾身份覆盖。
    db.ready(defaultId, file, "gateway/plain@direct");
    expect(db.session(defaultId)?.modelIdentity).toEqual(routed);
    expect(() =>
      db.ready(defaultId, file, "gateway/plain@direct", {
        provider: "gateway",
        id: "plain@direct",
        upstream: null,
      }),
    ).toThrow();
    expect(() =>
      db.ready(defaultId, file, "openai/gpt-5", {
        provider: "openai",
        id: "gpt-5",
        upstream: null,
      }),
    ).toThrow();
    expect(() =>
      db.ready(defaultId, file, "gateway/plain@direct", {
        provider: "fixture",
        id: "plain@direct",
        upstream: null,
      }),
    ).toThrow();
    const recovered = reopen();
    expect(recovered.session(defaultId)?.modelIdentity).toEqual(routed);

    // 模拟升级前的旧 SQLite 表结构（无 model_provider / model_raw_id / model_upstream 列）。
    const legacyDb = join(dir, "legacy.sqlite");
    const raw = new DatabaseSync(legacyDb);
    try {
      raw.exec(`
        CREATE TABLE runtime_sessions (
          session_id TEXT NOT NULL PRIMARY KEY,
          cwd TEXT NOT NULL,
          session_file TEXT UNIQUE,
          model_id TEXT,
          source_kind TEXT NOT NULL,
          import_boundary_entry_id TEXT,
          inherited_through INTEGER NOT NULL,
          schedules_reconfirmed_at TEXT,
          lease_epoch INTEGER NOT NULL DEFAULT 0,
          writer_pid INTEGER,
          cursor INTEGER NOT NULL DEFAULT 0,
          schedule_indexed INTEGER NOT NULL DEFAULT 0,
          next_schedule_id INTEGER
        ) STRICT;
        INSERT INTO runtime_sessions(
          session_id, cwd, session_file, model_id, source_kind, inherited_through
        ) VALUES ('legacy-row', '${dir.replaceAll("'", "''")}', NULL, 'gateway/plain@direct', 'gui_native', 0);
      `);
    } finally {
      raw.close();
    }
    const migrated = new RuntimeStore(legacyDb);
    try {
      expect(migrated.session("legacy-row")?.modelId).toBe("gateway/plain@direct");
      expect(migrated.session("legacy-row")?.modelIdentity).toBeNull();
      migrated.ready("legacy-row", file, "gateway/plain@direct", routed);
      expect(migrated.session("legacy-row")?.modelIdentity).toEqual(routed);
    } finally {
      migrated.close();
    }

    // 账本行中出现残缺或与 model_id 冲突的结构化列时必须拒绝冷读。
    const corrupt = new DatabaseSync(legacyDb);
    try {
      corrupt.exec(
        "UPDATE runtime_sessions SET model_upstream = 'other' WHERE session_id = 'legacy-row'",
      );
    } finally {
      corrupt.close();
    }
    const reopenedCorrupt = new RuntimeStore(legacyDb);
    try {
      expect(() => reopenedCorrupt.session("legacy-row")).toThrow();
    } finally {
      reopenedCorrupt.close();
    }
  });
});
