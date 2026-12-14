/** 仅检查锁定 OMP 配置的语法和兼容形状，不调用上游迁移器。 */
import { JSONC, YAML } from "bun";
import { PINNED_OMP_VERSION } from "./runtime-manifest.js";

// 预发行版与同号正式版或旧版兼容；构建元数据不参与比较。
const semver =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*))?(?:\+[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/;
const lockedVersion = PINNED_OMP_VERSION.split(".").map(Number);
const explicitVersionKeys = ["version", "schemaVersion", "schema_version", "$schema"];
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

type ConfigFormat = "yaml" | "json" | "jsonc";

function isMapping(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype
  );
}

/** 版本标记只作过新信号，不据此推断文件或数据库模式。 */
export function checkChangelogVersion(value: unknown): void {
  const match = typeof value === "string" && semver.exec(value.trim());
  if (!match || match[4]?.split(".").some((part) => /^0\d+$/.test(part))) {
    throw new Error("变更日志版本格式无效");
  }
  for (const [index, maximum] of lockedVersion.entries()) {
    const version = Number(match[index + 1]);
    if (version > maximum) throw new Error(`变更日志版本高于受管版本 ${PINNED_OMP_VERSION}`);
    if (version < maximum) return;
  }
}

/** 坏 UTF-8 不能借替换字符混入配置映射。 */
export function decodeConfig(bytes: Uint8Array): string {
  try {
    return utf8.decode(bytes);
  } catch {
    throw new Error("配置不是有效的 UTF-8");
  }
}

/** 原生设置无根模式版本字段；显式未知格式不交给 SDK 猜测。 */
export function parseConfigMapping(source: string, format: ConfigFormat): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed =
      format === "yaml"
        ? YAML.parse(source)
        : format === "jsonc"
          ? JSONC.parse(source)
          : JSON.parse(source);
  } catch {
    // 解析器消息可能含 API 密钥或其他原文，不透传。
    throw new Error("配置语法无效");
  }
  if (!isMapping(parsed)) throw new Error("配置根节点必须是映射");
  if (explicitVersionKeys.some((key) => Object.hasOwn(parsed, key)))
    throw new Error("未知配置模式版本");
  return parsed;
}

/** 检查模型配置的稳定容器结构；不读取凭据、不构造供应商。 */
export function checkModelConfig(value: Record<string, unknown>): void {
  for (const key of Object.keys(value)) {
    if (key !== "providers" && key !== "providerIcons" && key !== "fallbackImageCountBudget") {
      throw new Error("未知模型配置格式");
    }
  }
  if (Object.hasOwn(value, "providers")) {
    if (!isMapping(value.providers)) throw new Error("模型供应商必须是映射");
    for (const provider of Object.values(value.providers)) checkModelProvider(provider);
  }
  if (Object.hasOwn(value, "providerIcons")) {
    if (
      !isMapping(value.providerIcons) ||
      Object.values(value.providerIcons).some((icon) => typeof icon !== "string")
    ) {
      throw new Error("模型供应商图标必须是字符串映射");
    }
  }
  if (Object.hasOwn(value, "fallbackImageCountBudget")) {
    const budget = value.fallbackImageCountBudget;
    if (
      budget !== "off" &&
      (typeof budget !== "number" || !Number.isSafeInteger(budget) || budget <= 0)
    ) {
      throw new Error("模型图片数量上限无效");
    }
  }
}

function checkModelProvider(value: unknown): void {
  if (!isMapping(value)) throw new Error("模型供应商条目必须是映射");
  if (Object.hasOwn(value, "models")) {
    const models: unknown = value.models;
    if (
      !Array.isArray(models) ||
      models.some(
        (model: unknown) => !isMapping(model) || typeof model.id !== "string" || !model.id.trim(),
      )
    ) {
      throw new Error("模型条目必须是含 ID 的映射列表");
    }
  }
  if (Object.hasOwn(value, "modelOverrides")) {
    if (
      !isMapping(value.modelOverrides) ||
      Object.values(value.modelOverrides).some((entry) => !isMapping(entry))
    ) {
      throw new Error("模型覆盖配置必须是映射");
    }
  }
}
