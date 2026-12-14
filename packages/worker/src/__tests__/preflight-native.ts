/** 用真实 OMP 19.6.0 在新沙箱生成共享目录，不连接供应商。 */

import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { closeSync, mkdirSync, openSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { fixture, update, verify } from "./preflight-fixture.js";

const native = fixture("native");
// 原生模块在加载时解析配置目录，必须先将它们约束到新建的沙箱。
process.env.PI_CODING_AGENT_DIR = native.agent;
const { AgentStorage } = await import("@oh-my-pi/pi-coding-agent/session/agent-storage");
const { HistoryStorage } = await import("@oh-my-pi/pi-coding-agent/session/history-storage");
const { closeSessionIndex, recordSessionRecap } = await import(
  "@oh-my-pi/pi-coding-agent/session/session-index"
);
const { areModelCacheRowsAbsent, closeModelCache } = await import("@oh-my-pi/pi-catalog");
const agent = join(native.agent, "agent.db");
const history = join(native.agent, "history.db");
try {
  const storage = await AgentStorage.open(agent);
  assert.deepEqual(await storage.listAuthCredentials(), []);
  recordSessionRecap("fixture-session", native.project, "仅本地测试", history);
  verify(native); // SDK 只初始化会话索引，尚无可搜索提示历史。
  HistoryStorage.open(history);
  assert.equal(areModelCacheRowsAbsent(["fixture"], join(native.agent, "models.db")), true);
  verify(native); // 库保持打开，覆盖活动 WAL。
} finally {
  closeModelCache();
  HistoryStorage.close();
  closeSessionIndex();
  AgentStorage.close();
}
verify(native); // 关闭原生句柄后，预检不得凭空创建 WAL/SHM。

update(agent, "INSERT INTO schema_version VALUES (7)");
verify(native); // 真实升级路径留下历史记录，按最新显式版本比较。
update(agent, "DELETE FROM schema_version WHERE version = 8");
verify(native, /agent\.db.*模式版本/);
update(agent, "INSERT INTO schema_version VALUES (8), (9)");
verify(native, /agent\.db.*模式版本/);
update(agent, "DELETE FROM schema_version WHERE version = 9");
for (const version of [8, 10]) {
  update(agent, `UPDATE auth_schema_version SET version = ${version} WHERE id = 1`);
  verify(native, /agent\.db.*认证存储模式/);
}
update(agent, "DELETE FROM auth_schema_version");
verify(native, /agent\.db.*认证存储模式/);
update(agent, "DROP TABLE auth_schema_version");
verify(native, /agent\.db.*auth_schema_version/);
update(
  agent,
  "CREATE TABLE auth_schema_version (id INTEGER PRIMARY KEY, version INTEGER); INSERT INTO auth_schema_version VALUES (1, 9)",
);
update(
  agent,
  "INSERT INTO auth_credentials(provider, credential_type, data) VALUES ('fixture', 'oauth', '{}')",
);
verify(native, /agent\.db.*回填/);
update(
  agent,
  "DELETE FROM auth_credentials; INSERT INTO settings(key, value) VALUES ('fixture', 'true')",
);
verify(native, /agent\.db.*旧数据库设置/);
writeFileSync(join(native.agent, "config.yml"), "{}\n");
verify(native);

const live = new Database(agent);
try {
  live.exec(
    "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; UPDATE auth_schema_version SET version = 10",
  );
  verify(native, /agent\.db.*认证存储模式/); // 主库仍为 9，不能忽略 WAL。
  live.exec("UPDATE auth_schema_version SET version = 9");
  const tempVar = process.platform === "win32" ? "TEMP" : "TMPDIR";
  const temp = process.env[tempVar];
  const projectTemp = join(native.project, ".omp", "temp");
  mkdirSync(projectTemp, { recursive: true });
  try {
    for (const unsafeTemp of [native.agent, projectTemp]) {
      process.env[tempVar] = unsafeTemp;
      verify(native, /agent\.db.*临时目录不能位于配置目录/);
    }
  } finally {
    if (temp === undefined) delete process.env[tempVar];
    else process.env[tempVar] = temp;
  }
  verify(native);
} finally {
  live.close(true);
}

const db = new Database(history, { readonly: true });
let badPage: number;
try {
  const size = db.query<{ page_size: number }, []>("PRAGMA page_size").get()?.page_size;
  const page = db
    .query<{ rootpage: number }, []>("SELECT rootpage FROM sqlite_schema WHERE name = 'history'")
    .get()?.rootpage;
  assert(size && page && page > 1);
  badPage = (page - 1) * size;
} finally {
  db.close(true);
}
const fd = openSync(history, "r+");
try {
  writeSync(fd, Buffer.alloc(1), 0, 1, badPage);
} finally {
  closeSync(fd);
}
verify(native, /history\.db.*(?:完整性|损坏)/);
