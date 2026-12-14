/** 受管 Bun 独立进程：配置、目录重定向与历史/模型缓存的边界。 */
import { linkSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fixture, update, verify } from "./preflight-fixture.js";

const missing = fixture("missing");
verify(missing);

const plain = fixture("text-configs");
const marker = join(plain.agent, "last-changelog-version");
const globalYaml = join(plain.agent, "config.yaml");
const globalJson = join(plain.agent, "settings.json");
const modelYaml = join(plain.agent, "models.yaml");
const modelJson = join(plain.agent, "models.json");
const projectYaml = join(plain.project, ".omp/config.yml");
const projectYamlAlternate = join(plain.project, ".omp/config.yaml");
const projectJson = join(plain.project, ".omp/settings.json");
mkdirSync(plain.agent);
mkdirSync(dirname(projectYaml));

for (const version of [
  "1.0.0",
  "19.5.999",
  "19.6.0",
  "19.6.1\r\n",
  "19.6.1-rc.1+native",
  "19.6.1+native",
]) {
  writeFileSync(marker, version);
  verify(plain);
}
for (const version of [
  "20.0.0-rc.1",
  "19.6.2",
  "19.6.2-rc.1",
  "19.7.0",
  "999999999999999999999999.0.0",
  "",
  "19.6",
  "19.06.0",
  "19.6.0-01",
  "nonsense",
]) {
  writeFileSync(marker, version);
  verify(plain, /last-changelog-version/);
}
rmSync(marker);
mkdirSync(marker);
verify(plain, /last-changelog-version.*普通文件/);
rmSync(marker, { recursive: true });

writeFileSync(globalJson, "{}");
verify(plain);
writeFileSync(globalJson, '{ // 旧全局设置使用 JSONC\n "defaultProvider": "fixture",\n}');
verify(plain, /settings\.json.*迁移/);
writeFileSync(globalYaml, 'startup:\n  changelogMode: "off"\n');
writeFileSync(projectYaml, 'edit:\n  mode: "replace"\n');
writeFileSync(projectJson, '{"defaultProvider":"fixture"}');
verify(plain);
for (const version of ["19.6.0", "19.6.1"]) {
  writeFileSync(globalYaml, `lastChangelogVersion: ${version}\n`);
  verify(plain);
}
writeFileSync(globalYaml, "lastChangelogVersion: 19.6.2\n");
verify(plain, /config\.yaml.*高于/);
writeFileSync(globalYaml, "lastChangelogVersion: 19.06.1\n");
verify(plain, /config\.yaml.*格式无效/);
writeFileSync(globalYaml, "{}\n");

for (const [file, content, error] of [
  [projectYaml, "[project]", /项目 \.omp\/config\.yml.*映射/],
  [projectYaml, "edit: [", /项目 \.omp\/config\.yml.*语法/],
  [projectYaml, "null", /项目 \.omp\/config\.yml.*映射/],
  [projectYamlAlternate, "schemaVersion: 99", /项目 \.omp\/config\.yaml.*模式版本/],
  [projectJson, "[1]", /项目 \.omp\/settings\.json.*映射/],
  [projectJson, '{"sentinel-secret":', /项目 \.omp\/settings\.json.*语法/],
  [globalYaml, "version: 1", /config\.yaml.*模式版本/],
  [modelYaml, "providers: []", /models\.yaml.*供应商/],
  [modelYaml, "providers:\n  fixture:\n    models: [bad]", /models\.yaml.*模型条目/],
  [modelYaml, "schema_version: 77", /models\.yaml.*模式版本/],
  [modelJson, "{broken", /models\.json.*语法/],
] as const) {
  writeFileSync(file, content);
  verify(plain, error);
  rmSync(file);
  // 验证每个样本独立，只留下证明全局旧设置不再触发迁移的 YAML。
  writeFileSync(globalYaml, "{}\n");
}
writeFileSync(projectYaml, Buffer.from([0xc3, 0x28]));
verify(plain, /项目 \.omp\/config\.yml.*UTF-8/);
rmSync(projectYaml);
writeFileSync(modelJson, "{}");
verify(plain, /models\.json.*迁移/);
writeFileSync(modelYaml, "providers:\n  fixture:\n    models:\n      - id: fixture-model\n");
verify(plain);

const redirected = fixture("redirected");
const external = join(redirected.root, "external");
mkdirSync(external);
writeFileSync(join(external, "config.yml"), "{}\n");
symlinkSync(external, join(redirected.project, ".omp"), "junction");
verify(redirected, /项目 \.omp.*重定向/);
rmSync(join(redirected.project, ".omp"), { recursive: true });
symlinkSync(external, redirected.agent, "junction");
verify(redirected, /共享配置目录.*重定向/);
rmSync(redirected.agent, { recursive: true });
mkdirSync(redirected.agent);
linkSync(join(external, "config.yml"), join(redirected.agent, "config.yml"));
verify(redirected, /config\.yml.*重定向/);

const caches = fixture("cache-versions");
mkdirSync(caches.agent);
const history = join(caches.agent, "history.db");
const models = join(caches.agent, "models.db");
update(
  history,
  "CREATE TABLE history (id INTEGER PRIMARY KEY, prompt TEXT, created_at INTEGER, cwd TEXT)",
);
update(
  models,
  "CREATE TABLE model_cache (provider_id TEXT PRIMARY KEY, version INTEGER, updated_at INTEGER, authoritative INTEGER, models TEXT)",
);
update(
  models,
  "INSERT INTO model_cache VALUES ('older', 10, 0, 0, '[]'), ('current', 15, 0, 0, '[]')",
);
verify(caches);
update(history, "PRAGMA user_version = 1");
verify(caches, /history\.db.*结构/);
update(
  history,
  "ALTER TABLE history ADD COLUMN use_count INTEGER; ALTER TABLE history ADD COLUMN session_id TEXT",
);
verify(caches, /history\.db.*唯一索引/);
update(history, "CREATE UNIQUE INDEX fixture_prompt ON history (prompt)");
verify(caches);
for (const version of [-1, 2]) {
  update(history, `PRAGMA user_version = ${version}`);
  verify(caches, /history\.db.*模式版本/);
}
update(history, "PRAGMA user_version = 1");
for (const version of ["NULL", "'unknown'", "-1", "0", "16", "15.5"]) {
  update(models, `UPDATE model_cache SET version = ${version} WHERE provider_id = 'older'`);
  verify(caches, /models\.db.*行版本/);
}
update(models, "DROP TABLE model_cache; CREATE TABLE model_cache (version INTEGER)");
verify(caches, /models\.db.*结构/);
writeFileSync(models, "不是 SQLite");
verify(caches, /models\.db.*损坏/);
rmSync(models);
writeFileSync(`${models}-wal`, Buffer.alloc(1));
verify(caches, /models\.db.*辅助文件/);
rmSync(`${models}-wal`);
writeFileSync(`${history}-journal`, Buffer.alloc(1));
verify(caches, /history\.db.*回滚日志/);
