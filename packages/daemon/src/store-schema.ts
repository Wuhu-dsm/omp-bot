import type {
  OperationStatus,
  ReportedOperationStatus,
  SessionSourceKind,
} from "@omp-bot/contracts";
import { getColumns } from "drizzle-orm";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { TurnDiffChange } from "./store-types.js";

/** 账本只使用同步事务，所有 IO 完成后才可返回给调度器。 */
export type StoreDatabase = NodeSQLiteDatabase;

/** 会话索引、唯一写者、游标及调度索引有效性。 */
export const sessionTable = sqliteTable("runtime_sessions", {
  sessionId: text("session_id").primaryKey(),
  cwd: text("cwd").notNull(),
  sessionFile: text("session_file"),
  modelId: text("model_id"),
  modelProvider: text("model_provider"),
  modelRawId: text("model_raw_id"),
  modelUpstream: text("model_upstream"),
  sourceKind: text("source_kind").$type<SessionSourceKind>().notNull(),
  importBoundaryEntryId: text("import_boundary_entry_id"),
  inheritedThrough: integer("inherited_through").notNull(),
  schedulesReconfirmedAt: text("schedules_reconfirmed_at"),
  leaseEpoch: integer("lease_epoch").notNull().default(0),
  writerPid: integer("writer_pid"),
  cursor: integer("cursor").notNull().default(0),
  scheduleIndexed: integer("schedule_indexed", { mode: "boolean" }).notNull().default(false),
  nextScheduleId: integer("next_schedule_id"),
});

const {
  scheduleIndexed: _indexed,
  nextScheduleId: _nextId,
  ...publicSessionColumns
} = getColumns(sessionTable);

export { publicSessionColumns };

/** 每个实例的 PID、双向水位与最终失效标志。 */
export const leaseTable = sqliteTable("runtime_leases", {
  sessionId: text("session_id").notNull(),
  leaseEpoch: integer("lease_epoch").notNull(),
  workerInstanceId: text("worker_instance_id").notNull(),
  pid: integer("pid").notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  lost: integer("lost", { mode: "boolean" }).notNull().default(false),
  downSeq: integer("down_seq").notNull().default(-1),
  upSeq: integer("up_seq").notNull().default(-1),
});

/** 全局客户端幂等键，无操作的请求也在此占位。 */
export const requestTable = sqliteTable("runtime_requests", {
  clientRequestId: text("client_request_id").primaryKey(),
});

/** 操作意图与确认状态，不复制任何命令正文。 */
export const operationTable = sqliteTable("runtime_operations", {
  operationId: text("operation_id").primaryKey(),
  clientRequestId: text("client_request_id").notNull(),
  sessionId: text("session_id").notNull(),
  leaseEpoch: integer("lease_epoch").notNull(),
  kind: text("kind").notNull(),
  targetSummary: text("target_summary").notNull(),
  hasSideEffect: integer("has_side_effect", { mode: "boolean" }).notNull(),
  scheduledPromptId: integer("scheduled_prompt_id"),
  status: text("status").$type<OperationStatus>().notNull(),
  reason: text("reason"),
  disconnected: integer("disconnected", { mode: "boolean" }).notNull().default(false),
});

/** 不可替换的迟到终态证据，由原操作持有会话及纪元。 */
export const receiptTable = sqliteTable("runtime_late_receipts", {
  operationId: text("operation_id").primaryKey(),
  status: text("status").$type<ReportedOperationStatus>().notNull(),
  reason: text("reason"),
});

/** 原生定时快照的唤醒索引，仅保留匹配指纹，不复制提示正文。 */
export const wakeTable = sqliteTable("runtime_wakeups", {
  sessionId: text("session_id").notNull(),
  nativeId: integer("native_id").notNull(),
  dueAt: real("due_at").notNull(),
  createdAt: real("created_at").notNull(),
  textDigest: text("text_digest").notNull(),
});

/** 每个原生一次性 ID 的唯一自动投递意图。 */
export const deliveryTable = sqliteTable("runtime_deliveries", {
  sessionId: text("session_id").notNull(),
  nativeId: integer("native_id").notNull(),
  deliveryEpoch: integer("delivery_epoch").notNull(),
  operationId: text("operation_id").notNull(),
});

/** 回合净差异，独立于会话正文。 */
export const diffTable = sqliteTable("runtime_turn_diffs", {
  sessionId: text("session_id").notNull(),
  turnId: text("turn_id").notNull(),
  path: text("path").notNull(),
  status: text("status").$type<TurnDiffChange["status"]>().notNull(),
  patch: text("patch").notNull(),
});

/** 业务库的首版关系模式，由 SQLite 负责跨表引用及唯一性。 */
export const runtimeSchema = `
BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS runtime_sessions (
  session_id TEXT NOT NULL PRIMARY KEY,
  cwd TEXT NOT NULL,
  session_file TEXT UNIQUE,
  model_id TEXT,
  model_provider TEXT,
  model_raw_id TEXT,
  model_upstream TEXT,
  source_kind TEXT NOT NULL CHECK(source_kind IN ('gui_native', 'imported_from_tui', 'forked_from_gui')),
  import_boundary_entry_id TEXT,
  inherited_through INTEGER NOT NULL CHECK(inherited_through >= 0),
  schedules_reconfirmed_at TEXT,
  lease_epoch INTEGER NOT NULL DEFAULT 0,
  writer_pid INTEGER,
  cursor INTEGER NOT NULL DEFAULT 0,
  schedule_indexed INTEGER NOT NULL DEFAULT 0,
  next_schedule_id INTEGER
) STRICT;
CREATE TABLE IF NOT EXISTS runtime_leases (
  session_id TEXT NOT NULL REFERENCES runtime_sessions,
  lease_epoch INTEGER NOT NULL CHECK(lease_epoch > 0),
  worker_instance_id TEXT NOT NULL UNIQUE,
  pid INTEGER NOT NULL CHECK(pid > 0),
  active INTEGER NOT NULL DEFAULT 1,
  lost INTEGER NOT NULL DEFAULT 0,
  down_seq INTEGER NOT NULL DEFAULT -1,
  up_seq INTEGER NOT NULL DEFAULT -1,
  PRIMARY KEY(session_id, lease_epoch)
) STRICT;
CREATE TABLE IF NOT EXISTS runtime_requests (client_request_id TEXT NOT NULL PRIMARY KEY) STRICT;
CREATE TABLE IF NOT EXISTS runtime_operations (
  operation_id TEXT NOT NULL PRIMARY KEY,
  client_request_id TEXT NOT NULL UNIQUE REFERENCES runtime_requests,
  session_id TEXT NOT NULL,
  lease_epoch INTEGER NOT NULL,
  kind TEXT NOT NULL,
  target_summary TEXT NOT NULL,
  has_side_effect INTEGER NOT NULL,
  scheduled_prompt_id INTEGER,
  status TEXT NOT NULL CHECK(status IN ('dispatched', 'completed', 'failed', 'cancelled', 'outcome_unknown')),
  reason TEXT,
  disconnected INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY(session_id, lease_epoch) REFERENCES runtime_leases(session_id, lease_epoch)
) STRICT;
CREATE INDEX IF NOT EXISTS runtime_operations_by_state ON runtime_operations(status, session_id, lease_epoch);
CREATE INDEX IF NOT EXISTS runtime_operations_by_target ON runtime_operations(session_id, scheduled_prompt_id, kind, status);
CREATE TABLE IF NOT EXISTS runtime_late_receipts (
  operation_id TEXT NOT NULL PRIMARY KEY REFERENCES runtime_operations,
  status TEXT NOT NULL CHECK(status IN ('completed', 'failed', 'cancelled')),
  reason TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS runtime_wakeups (
  session_id TEXT NOT NULL REFERENCES runtime_sessions,
  native_id INTEGER NOT NULL CHECK(native_id > 0),
  due_at REAL NOT NULL,
  created_at REAL NOT NULL,
  text_digest TEXT NOT NULL,
  PRIMARY KEY(session_id, native_id)
) STRICT;
CREATE INDEX IF NOT EXISTS runtime_wakeups_due ON runtime_wakeups(due_at, native_id, session_id);
CREATE TABLE IF NOT EXISTS runtime_deliveries (
  session_id TEXT NOT NULL REFERENCES runtime_sessions,
  native_id INTEGER NOT NULL CHECK(native_id > 0),
  delivery_epoch INTEGER NOT NULL CHECK(delivery_epoch = 1),
  operation_id TEXT NOT NULL UNIQUE REFERENCES runtime_operations,
  PRIMARY KEY(session_id, native_id, delivery_epoch)
) STRICT;
CREATE TABLE IF NOT EXISTS runtime_turn_diffs (
  session_id TEXT NOT NULL REFERENCES runtime_sessions,
  turn_id TEXT NOT NULL,
  path TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('added', 'modified', 'deleted')),
  patch TEXT NOT NULL,
  PRIMARY KEY(session_id, turn_id, path)
) STRICT;
COMMIT;`;
