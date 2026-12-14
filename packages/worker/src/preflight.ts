/** 在首次动态加载 SDK 前完成共享目录及工程配置的只读检查。 */
import { join, resolve } from "node:path";
import { configDirectoryExists, readConfigText } from "./preflight-files.js";
import { checkChangelogVersion, checkModelConfig, parseConfigMapping } from "./preflight-format.js";
import { checkAgentSchema, checkHistorySchema, checkModelCacheSchema } from "./preflight-schema.js";
import { checkExistingDatabase } from "./preflight-sqlite.js";

const settingsYaml = ["config.yml", "config.yaml"];
const modelsYaml = ["models.yml", "models.yaml"];

/** 校验调用者指定的 agentDir 与项目；失败直接抛错，不授权上游恢复或迁移。 */
export function preflightSharedConfig(agentDir: string, cwd: string = process.cwd()): void {
  const project = resolve(cwd, ".omp");
  if (inspect("项目 .omp", () => configDirectoryExists(project))) checkSettings(project, true);

  const root = resolve(agentDir);
  if (!inspect("共享配置目录", () => configDirectoryExists(root))) return;
  inspect("last-changelog-version", () => {
    const marker = readConfigText(join(root, "last-changelog-version"));
    if (marker !== undefined) checkChangelogVersion(marker);
  });
  const hasCanonicalSettings = checkSettings(root, false);
  checkModels(root);
  inspect("agent.db", () =>
    checkExistingDatabase(join(root, "agent.db"), project, (db) =>
      checkAgentSchema(db, hasCanonicalSettings),
    ),
  );
  inspect("history.db", () =>
    checkExistingDatabase(join(root, "history.db"), project, checkHistorySchema),
  );
  inspect("models.db", () =>
    checkExistingDatabase(join(root, "models.db"), project, checkModelCacheSchema),
  );
}

function checkSettings(dir: string, project: boolean): boolean {
  const prefix = project ? "项目 .omp/" : "";
  let canonical = false;
  for (const name of settingsYaml) {
    inspect(`${prefix}${name}`, () => {
      const source = readConfigText(join(dir, name));
      if (source === undefined) return;
      const parsed = parseConfigMapping(source, "yaml");
      if (Object.hasOwn(parsed, "lastChangelogVersion"))
        checkChangelogVersion(parsed.lastChangelogVersion);
      canonical = true;
    });
  }
  inspect(`${prefix}settings.json`, () => {
    const source = readConfigText(join(dir, "settings.json"));
    if (source === undefined) return;
    const parsed = parseConfigMapping(source, project ? "json" : "jsonc");
    if (Object.hasOwn(parsed, "lastChangelogVersion"))
      checkChangelogVersion(parsed.lastChangelogVersion);
    // 工程 JSON 是原生叠加层；全局 JSON 只有在缺少 YAML 时才会成为迁移来源。
    if (!project && !canonical && Object.keys(parsed).length > 0) {
      throw new Error("存在需要迁移的旧设置，拒绝启动");
    }
  });
  return canonical;
}

function checkModels(dir: string): void {
  let canonical = false;
  for (const name of modelsYaml) {
    inspect(name, () => {
      const source = readConfigText(join(dir, name));
      if (source === undefined) return;
      checkModelConfig(parseConfigMapping(source, "yaml"));
      canonical = true;
    });
  }
  inspect("models.json", () => {
    const source = readConfigText(join(dir, "models.json"));
    if (source === undefined) return;
    checkModelConfig(parseConfigMapping(source, "jsonc"));
    // 与设置不同，即使旧模型 JSON 是空映射，上游也会将它复制为 YAML。
    if (!canonical) throw new Error("存在需要迁移的旧模型配置，拒绝启动");
  });
}

function inspect<T>(label: string, check: () => T): T {
  try {
    return check();
  } catch (error) {
    const message = error instanceof Error && !("code" in error) ? error.message : "无法读取或检查";
    throw new Error(`共享配置预检失败（${label}）：${message}`);
  }
}
