/** 锁定 OMP 19.6.0 的兼容模式；不得把缺失模式交给 SDK 推断或回填。 */
import type { Database } from "bun:sqlite";

const agentTables = {
  schema_version: "version",
  settings: "key value updated_at",
  cache: "key value expires_at",
  model_usage: "model_key last_used_at",
  model_perf: "model_key samples output_tokens gen_ms ttft_samples ttft_ms updated_at",
  command_usage: "name count last_used_at frecency frecency_at frecency_count",
  hint_usage: "name count last_used_at frecency frecency_at frecency_count",
  meta: "key value",
  notice_claims: "key expires_at_ms",
  auth_schema_version: "id version",
  auth_credentials:
    "id provider credential_type data salt disabled_cause identity_key created_at updated_at",
  auth_credential_blocks: "credential_id provider_key block_scope blocked_until_ms updated_at",
  auth_credential_block_mirror_guard: "credential_id",
  auth_credential_refresh_leases: "credential_id owner expires_at_ms updated_at",
  auth_broker_local_providers: "provider created_at",
  auth_change_revision: "id revision",
  usage_history:
    "id recorded_at provider account_key email account_id limit_id label window_label used_fraction status resets_at",
  clients: "install_id hostname version first_seen last_seen",
  client_usage:
    "id recorded_at install_id app provider model requests input_tokens output_tokens cache_read_tokens cache_write_tokens cost_usd",
};

const sessionIndex = {
  session_titles: "session_id title updated_at",
  session_recaps: "id session_id cwd recap created_at",
  composer_prediction_offers: "id session_path session_id turn_id text",
  composer_prediction_accepts: "offer_id",
};

const modelSideTables = {
  model_cache_freshness:
    "provider_id materialization_policy payload_updated_at updated_at authoritative",
  thinking_capability: "provider_id api endpoint wire_model_id capability",
  endpoint_type_detection: "provider_id base_url detection",
  local_model_discovery_probe: "probe_key lease_id expires_at",
  composed_catalog: "slot inputs created_at expires_at checksum payload",
};

function tableKind(db: Database, table: string): string | undefined {
  return db
    .query<{ type: string }, [string]>(
      "SELECT type FROM pragma_table_list WHERE schema = 'main' AND name = ?",
    )
    .get(table)?.type;
}

function requireColumns(
  db: Database,
  table: string,
  columns: string,
  kind = tableKind(db, table),
): void {
  if (kind !== "table" && !(table === "history_fts" && kind === "virtual")) {
    throw new Error(`缺少可识别的 ${table} 表`);
  }
  const names = new Set(
    db
      .query<{ name: string }, [string]>("SELECT name FROM pragma_table_info(?, 'main')")
      .all(table)
      .map((column) => column.name),
  );
  if (columns.split(" ").some((column) => !names.has(column))) {
    throw new Error(`${table} 表的结构无法识别`);
  }
}

function checkTables(
  db: Database,
  tables: Readonly<Record<string, string>>,
  required: boolean,
): void {
  for (const [table, columns] of Object.entries(tables)) {
    const kind = tableKind(db, table);
    if (required || kind !== undefined) requireColumns(db, table, columns, kind);
  }
}

/** 主库存储版和认证版均需有显式的当前记录，且不能隐式改写旧数据。 */
export function checkAgentSchema(db: Database, hasCanonicalSettings: boolean): void {
  checkTables(db, agentTables, true);
  const storage = db
    .query<{ version: number }, []>("SELECT max(version) AS version FROM schema_version")
    .get();
  if (
    storage?.version !== 8 ||
    db.query("SELECT 1 FROM schema_version WHERE typeof(version) <> 'integer' LIMIT 1").get()
  ) {
    throw new Error("配置存储模式版本必须为 8");
  }
  const auth = db
    .query<{ version: number }, []>("SELECT version FROM auth_schema_version WHERE id = 1")
    .get();
  if (
    auth?.version !== 9 ||
    db
      .query(
        "SELECT 1 FROM auth_schema_version WHERE id IS NOT 1 OR typeof(version) <> 'integer' LIMIT 1",
      )
      .get()
  ) {
    throw new Error("缺少明确的认证存储模式版本 9");
  }
  if (
    !db
      .query("SELECT 1 FROM auth_change_revision WHERE id = 1 AND typeof(revision) = 'integer'")
      .get() ||
    db
      .query(
        "SELECT 1 FROM auth_credentials WHERE credential_type = 'oauth' AND identity_key IS NULL LIMIT 1",
      )
      .get()
  ) {
    throw new Error("认证存储需要回填，拒绝启动");
  }
  if (!hasCanonicalSettings && db.query("SELECT 1 FROM settings LIMIT 1").get()) {
    throw new Error("存在需要迁移的旧数据库设置，拒绝启动");
  }
}

/** 允许可识别的旧历史模式，也允许 SDK 仅初始化了会话索引的零版本库。 */
export function checkHistorySchema(db: Database): void {
  const version = db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version;
  if (version !== 0 && version !== 1) throw new Error("历史存储模式版本无法识别");
  const history = tableKind(db, "history");
  if (history === undefined && version === 0) {
    checkTables(db, sessionIndex, true);
    return;
  }
  requireColumns(
    db,
    "history",
    version === 1 ? "id prompt created_at cwd session_id use_count" : "id prompt created_at cwd",
    history,
  );
  if (
    version === 1 &&
    !db
      .query(`
    SELECT 1 FROM pragma_index_list('history', 'main') AS i
    WHERE i."unique" = 1 AND i.partial = 0
      AND (SELECT count(*) FROM pragma_index_info(i.name, 'main')) = 1
      AND EXISTS (SELECT 1 FROM pragma_index_info(i.name, 'main') WHERE name = 'prompt')
    LIMIT 1
  `)
      .get()
  ) {
    // 当前历史库写入使用 ON CONFLICT(prompt)，旧零版本才会重建此唯一约束。
    throw new Error("历史提示唯一索引无法识别");
  }
  checkTables(db, sessionIndex, false);
  const fts = tableKind(db, "history_fts");
  if (fts !== undefined) {
    if (fts !== "virtual") throw new Error("历史全文索引格式无法识别");
    requireColumns(db, "history_fts", "prompt", fts);
  }
}

/** 模型缓存允许旧的可识别表结构及旧行，但不能有未知、过新的行版本。 */
export function checkModelCacheSchema(db: Database): void {
  requireColumns(db, "model_cache", "provider_id version updated_at authoritative models");
  const key = db
    .query<{ name: string }, []>(
      "SELECT name FROM pragma_table_info('model_cache', 'main') WHERE pk > 0 ORDER BY pk",
    )
    .all();
  if (
    key[0]?.name !== "provider_id" ||
    (key.length !== 1 && (key.length !== 2 || key[1]?.name !== "materialization_policy"))
  ) {
    throw new Error("模型缓存主键无法识别");
  }
  checkTables(db, modelSideTables, false);
  if (
    db
      .query(
        "SELECT 1 FROM model_cache WHERE typeof(version) <> 'integer' OR version NOT BETWEEN 1 AND 15 LIMIT 1",
      )
      .get()
  ) {
    throw new Error("模型缓存行版本无法识别或高于 15");
  }
}
