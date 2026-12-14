import { isAbsolute, resolve } from "node:path";
import { isNonEmptyString, isPositiveInt, isRecord, isValidIsoTimestamp } from "@omp-bot/contracts";
import { StoreError } from "./store-types.js";

/** 读取原生文件前由已注册的会话索引提供的身份。 */
export type NativeSessionIdentity = {
  /** 必须与文件头完全一致的会话 ID。 */
  sessionId: string;
  /** 必须与文件头工作目录一致的受信目录。 */
  cwd: string;
};

/** 经过校验的 JSONL 文件头。 */
export type NativeSessionHeader = {
  /** OMP 原生会话 ID。 */
  id: string;
  /** 文件记录的工作目录。 */
  cwd: string;
  /** 固定支持的原生文件版本。 */
  version: 3;
  /** 会话创建时间。 */
  timestamp: string;
  /** 原生标题槽覆盖旧会话头标题。 */
  title: string | null;
};

/** 原生历史页中的一个节点。 */
export type NativeHistoryEntry = {
  /** 唯一历史节点 ID。 */
  id: string;
  /** 父历史节点，根节点为空。 */
  parentId: string | null;
  /** 节点的时间戳。 */
  timestamp: string;
  /** 原生节点类型。 */
  type: string;
  /** 从 JSONL 按需读取的原始记录，不得直接对外暴露。 */
  record: Record<string, unknown>;
};

/** 历史节点按原生写入次序分页，包含分支关联。 */
export type NativeHistoryPage = {
  /** 已注册但尚未有原生文件的会话为空。 */
  header: NativeSessionHeader | null;
  /** 此页的原生历史节点。 */
  entries: NativeHistoryEntry[];
  /** 若还有后续节点，取此游标请求下一页。 */
  nextEntryId: string | null;
};

/** JSONL 定时快照中的一条一次性定义。 */
export type NativeSchedule = {
  /** 原生单调分配的数值型 ID。 */
  id: number;
  /** 提示正文，只从 JSONL 读取。 */
  text: string;
  /** 原生到期时间戳。 */
  dueAt: number;
  /** 原生创建时间戳。 */
  createdAt: number;
};

/** 最新原生全量快照，而非沿活动分支合并的增量。 */
export type NativeSchedules = {
  /** OMP 下次分配的单调 ID。 */
  nextId: number;
  /** 尚未从原生快照移除的定义。 */
  prompts: Map<number, NativeSchedule>;
};

/** 单次读取中的会话头与最新定时定义。 */
export type NativeSessionSnapshot = {
  /** 已校验且合并原生标题槽的会话头。 */
  header: NativeSessionHeader;
  /** 跨分支最后写入的定时快照。 */
  schedules: NativeSchedules;
  /** 唯一确认的当前活动分支默认模型，否则为空。 */
  modelId: string | null;
};

/** 坏头、坏尾或不兼容的快照一律不能驱动定时。 */
export function incompatibleSession(): StoreError {
  return new StoreError("incompatible_session_readonly", "原生会话文件不完整或不兼容");
}

/** 路径由受信宿主登记；Windows 下忽略路径大小写。 */
export function identityPath(path: string): string {
  const resolved = resolve(path);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/** 原生标题槽是可选的物理首行，不属于历史树。 */
export function parseTitleSlot(record: Record<string, unknown>): string {
  if (
    record.v !== 1 ||
    typeof record.title !== "string" ||
    typeof record.pad !== "string" ||
    !isValidIsoTimestamp(record.updatedAt)
  ) {
    throw incompatibleSession();
  }
  return record.title;
}

/** 严格核对原生 v3 头、唯一会话身份及受信工作目录。 */
export function parseNativeHeader(
  record: Record<string, unknown>,
  expected: NativeSessionIdentity,
  title: string | undefined,
): NativeSessionHeader {
  if (
    record.type !== "session" ||
    record.version !== 3 ||
    record.id !== expected.sessionId ||
    typeof record.cwd !== "string" ||
    !isAbsolute(record.cwd) ||
    identityPath(record.cwd) !== identityPath(expected.cwd) ||
    !isValidIsoTimestamp(record.timestamp)
  ) {
    throw incompatibleSession();
  }
  return {
    id: expected.sessionId,
    cwd: record.cwd,
    version: 3,
    timestamp: record.timestamp,
    title: title ?? (typeof record.title === "string" ? record.title : null),
  };
}

/** 判断后续原生记录是否至少具有合法历史树节点的骨架。 */
export function parseHistoryEntry(record: Record<string, unknown>): NativeHistoryEntry {
  if (
    !isNonEmptyString(record.id) ||
    !(record.parentId === null || isNonEmptyString(record.parentId)) ||
    !isNonEmptyString(record.type) ||
    record.type === "session" ||
    record.type === "title" ||
    !isValidIsoTimestamp(record.timestamp)
  ) {
    throw incompatibleSession();
  }
  return {
    id: record.id,
    parentId: record.parentId,
    timestamp: record.timestamp,
    type: record.type,
    record,
  };
}

/** 定时定义的 ID 为原生正整数，不能使用别名或前导零。 */
export function nativeScheduleId(id: string): number {
  const nativeId = Number(id);
  if (!isPositiveInt(nativeId) || String(nativeId) !== id) {
    throw new StoreError("invalid_payload", "定时提示标识无效");
  }
  return nativeId;
}

/** 只验证最终快照，损坏时不猜测提示或补造 ID。 */
export function parseNativeSchedules(
  snapshot: Record<string, unknown> | undefined,
): NativeSchedules {
  const prompts = new Map<number, NativeSchedule>();
  if (!snapshot) return { nextId: 1, prompts };
  const { data } = snapshot;
  if (!isRecord(data) || !isPositiveInt(data.nextId) || !Array.isArray(data.prompts)) {
    throw incompatibleSession();
  }
  for (const prompt of data.prompts) {
    if (
      !isRecord(prompt) ||
      !isPositiveInt(prompt.id) ||
      prompt.id >= data.nextId ||
      prompts.has(prompt.id) ||
      !isNonEmptyString(prompt.text) ||
      typeof prompt.dueAt !== "number" ||
      !Number.isFinite(prompt.dueAt) ||
      typeof prompt.createdAt !== "number" ||
      !Number.isFinite(prompt.createdAt)
    ) {
      throw incompatibleSession();
    }
    prompts.set(prompt.id, {
      id: prompt.id,
      text: prompt.text,
      dueAt: prompt.dueAt,
      createdAt: prompt.createdAt,
    });
  }
  return { nextId: data.nextId, prompts };
}

/** 无模型变化返回 undefined；新选择不是可证明的默认模型时返回 null。 */
export function explicitDefaultModel(entry: NativeHistoryEntry): string | null | undefined {
  const { role, model, resolvedModelIsFallback } = entry.record;
  if (entry.type !== "model_change" || resolvedModelIsFallback === true) return undefined;
  return (role === undefined || role === "default") &&
    typeof model === "string" &&
    /^[^/:\s]+\/[^:\s]+$/.test(model)
    ? model
    : null;
}
