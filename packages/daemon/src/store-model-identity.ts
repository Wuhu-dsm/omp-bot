/** 账本中结构化模型身份的列迁移、序列化与一致性核验。 */
import type { DatabaseSync } from "node:sqlite";
import {
  formatManagedModelId,
  isManagedModelIdentity,
  type ManagedModelIdentity,
} from "@omp-bot/contracts";
import type { SessionRow } from "./store-types.js";
import { StoreError } from "./store-types.js";

/** `runtime_sessions` 查询返回的结构化模型列。 */
export interface StoredModelColumns {
  /** 规范化模型标识字符串。 */
  modelId: string | null;
  /** 模型所属供应商标识。 */
  modelProvider: string | null;
  /** 目录中的原始模型 ID。 */
  modelRawId: string | null;
  /** 聚合器固定上游路由。 */
  modelUpstream: string | null;
}

/** 供数据库写入的结构化模型身份列。 */
export interface ModelIdentityColumns {
  /** 模型所属供应商标识。 */
  modelProvider: string | null;
  /** 目录中的原始模型 ID。 */
  modelRawId: string | null;
  /** 聚合器固定上游路由。 */
  modelUpstream: string | null;
}

const modelIdentityColumns = ["model_provider", "model_raw_id", "model_upstream"] as const;

/** 为既有 SQLite 账本补齐可空的结构化模型列，旧行保留空值待按无证明处理。 */
export function ensureModelIdentityColumns(client: DatabaseSync): void {
  const columns = new Set(
    (client.prepare("PRAGMA table_info(runtime_sessions)").all() as Array<{ name?: unknown }>)
      .map((column) => column.name)
      .filter((name): name is string => typeof name === "string"),
  );
  for (const name of modelIdentityColumns) {
    if (!columns.has(name)) {
      client.exec(`ALTER TABLE runtime_sessions ADD COLUMN ${name} TEXT`);
    }
  }
}

/** 校验待写入的结构化模型身份与 `modelId` 一致，防止账本写入矛盾记录。 */
export function toModelIdentityColumns(
  modelId: string | null,
  identity: ManagedModelIdentity | null | undefined,
): ModelIdentityColumns {
  if (identity === undefined || identity === null) {
    return { modelProvider: null, modelRawId: null, modelUpstream: null };
  }
  if (!modelId || !isManagedModelIdentity(identity) || formatManagedModelId(identity) !== modelId) {
    throw new StoreError("invalid_payload", "结构化模型身份与登记模型标识不一致");
  }
  return {
    modelProvider: identity.provider,
    modelRawId: identity.id,
    modelUpstream: identity.upstream,
  };
}

/** 核对就绪模型与既有登记记录，禁止静默降级或覆盖已证明的结构化身份。 */
export function resolveReadyModelColumns(
  existing: Pick<SessionRow, "modelId" | "modelIdentity">,
  modelId: string | null,
  modelIdentity: ManagedModelIdentity | null,
): ModelIdentityColumns {
  if (existing.modelId !== null && modelId !== existing.modelId) {
    throw new StoreError("lease_conflict", "就绪模型标识与登记记录冲突");
  }
  if (existing.modelIdentity !== null) {
    if (modelIdentity === null) {
      return toModelIdentityColumns(existing.modelId, existing.modelIdentity);
    }
    if (
      modelIdentity.provider !== existing.modelIdentity.provider ||
      modelIdentity.id !== existing.modelIdentity.id ||
      modelIdentity.upstream !== existing.modelIdentity.upstream
    ) {
      throw new StoreError("lease_conflict", "就绪模型身份与登记记录冲突");
    }
  }
  return toModelIdentityColumns(modelId, modelIdentity);
}

/** 将数据库行还原为 `SessionRow`，拒绝残缺或与 `modelId` 冲突的结构化列。 */
export function toSessionRow<TRow extends Omit<SessionRow, "modelIdentity"> & StoredModelColumns>(
  row: TRow,
): SessionRow {
  const { modelProvider, modelRawId, modelUpstream, ...rest } = row;
  if (modelProvider === null && modelRawId === null && modelUpstream === null) {
    return { ...rest, modelIdentity: null };
  }
  if (modelProvider === null || modelRawId === null) {
    throw new StoreError("incompatible_session_readonly", "账本中的结构化模型身份残缺");
  }
  const identity: ManagedModelIdentity = {
    provider: modelProvider,
    id: modelRawId,
    upstream: modelUpstream,
  };
  if (
    !row.modelId ||
    !isManagedModelIdentity(identity) ||
    formatManagedModelId(identity) !== row.modelId
  ) {
    throw new StoreError("incompatible_session_readonly", "账本中的结构化模型身份与标识冲突");
  }
  return { ...rest, modelIdentity: identity };
}
