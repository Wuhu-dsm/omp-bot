/** 19.6.0 独有的临时缓存模型：先证明目录未收录，再由发行版写入本机缓存。 */
import assert from "node:assert/strict";
import { join } from "node:path";
import type { AuthStorage } from "@oh-my-pi/pi-ai";
import { writeModelCache } from "@oh-my-pi/pi-catalog";
import { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import { resolveSessionModelSelector } from "@oh-my-pi/pi-coding-agent/config/model-resolver";
import type { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { cacheOnlyModelId, upgradeModelId } from "./upgrade-log.js";

/** 用真实旧版 API 写入 SQLite，然后从新建的旧版目录实例读取。 */
export function seedUpgradeModelCache(
  agentDir: string,
  settings: Settings,
  authStorage: AuthStorage,
): ModelRegistry {
  const modelsPath = join(agentDir, "models.yml");
  const original = new ModelRegistry(authStorage, modelsPath, { settings });
  assert.equal(resolveSessionModelSelector(original, cacheOnlyModelId), undefined);
  const base = resolveSessionModelSelector(original, upgradeModelId)?.model;
  const dbPath = original.modelsDbPath;
  assert(base && dbPath);
  const model = {
    ...base,
    id: cacheOnlyModelId.slice(base.provider.length + 1),
    name: "升级探针缓存模型",
  };
  assert.equal(
    writeModelCache(base.provider, Date.now(), [model], false, "upgrade-probe", dbPath),
    "written",
  );
  return new ModelRegistry(authStorage, modelsPath, { settings });
}
