/** 从固定 SDK 的当前磁盘层解析授权，并为同步提交提供同一配置世代的核验。 */
import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { dirname, join } from "node:path";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import {
  resolveApproval,
  resolveApprovalFromContext,
} from "@oh-my-pi/pi-coding-agent/tools/approval";
import { cfgToolsApproval, cfgToolsApprovalMode } from "@oh-my-pi/pi-coding-agent/tools/settings";
import { getProjectAgentDir, MAIN_CONFIG_FILENAMES } from "@oh-my-pi/pi-utils";
import {
  configDirectoryExists,
  configFileStat,
  readConfigText,
  sameFileGeneration,
} from "./preflight-files.js";
import { parseConfigMapping } from "./preflight-format.js";

/** 需要逐次授权且受原生工具拒绝策略约束的两种工作区操作。 */
export type WorkspaceWriteTool = "workspace_write" | "workspace_delete";

type ConfigFormat = Parameters<typeof parseConfigMapping>[1];

interface PolicySource {
  /** 原生设置源的绝对路径。 */
  readonly path: string;
  /** 与固定 SDK 对应的源文件格式。 */
  readonly format: ConfigFormat;
  /** 宿主显式引用的叠加文件必须存在。 */
  readonly required?: boolean;
}

function unavailable(): Error {
  return new Error("无法核验本次工作区操作的当前配置，未修改工作区");
}

interface PolicyGeneration {
  /** 源文件的物理身份及文件世代。 */
  readonly stat: BigIntStats;
  /** 实际可读内容的摘要，不在调用中保留配置原文。 */
  readonly digest: string;
}

function readPolicySources(
  sources: readonly PolicySource[],
  inspect?: (source: PolicySource, text: string) => void,
): (PolicyGeneration | undefined)[] {
  const directories = new Map<string, boolean>();
  return sources.map((source) => {
    const { path, required } = source;
    const directory = dirname(path);
    let exists = directories.get(directory);
    if (exists === undefined) {
      exists = configDirectoryExists(directory);
      directories.set(directory, exists);
    }
    const stat = exists ? configFileStat(path) : undefined;
    if (!stat) {
      if (required) throw unavailable();
      return undefined;
    }
    const text = readConfigText(path);
    if (text === undefined || !sameFileGeneration(stat, configFileStat(path))) throw unavailable();
    inspect?.(source, text);
    return { stat, digest: createHash("sha256").update(text).digest("hex") };
  });
}

function mapping(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validatePolicyValues(mode: unknown, policies: unknown, name: WorkspaceWriteTool): void {
  if (mode != null && !cfgToolsApprovalMode.accepts(mode)) throw unavailable();
  if (policies == null) return;
  if (!mapping(policies)) throw unavailable();
  if (!Object.hasOwn(policies, name)) return;
  const policy = policies[name];
  if (
    typeof policy !== "string" ||
    !["allow", "deny", "prompt"].includes(policy.trim().toLowerCase())
  ) {
    throw unavailable();
  }
}

function validateSource(data: Record<string, unknown>, name: WorkspaceWriteTool): void {
  const tools = data.tools;
  if (tools != null && !mapping(tools)) throw unavailable();
  validatePolicyValues(tools?.approvalMode, tools?.approval, name);
}

function assertAllowed(settings: Settings, name: WorkspaceWriteTool): void {
  validatePolicyValues(
    settings.rawValue(cfgToolsApprovalMode),
    settings.rawValue(cfgToolsApproval),
    name,
  );
  const { approvalMode, userPolicies } = resolveApprovalFromContext({ settings });
  if (
    resolveApproval({ name, approval: "write" }, undefined, approvalMode, userPolicies).policy ===
    "deny"
  ) {
    throw new Error("原生工具策略已拒绝本次操作，未修改工作区");
  }
}

/** 在原生 gate 前读取只读 SDK 设置；后续任何配置源变化都使本次批准失效。 */
export async function prepareWorkspaceWritePolicy(
  settings: Settings,
  name: WorkspaceWriteTool,
): Promise<() => void> {
  const cwd = settings.getCwd();
  const agentDir = settings.getAgentDir();
  const project = getProjectAgentDir(cwd);
  const overlays = settings.getConfigFiles();
  const sharedYaml = MAIN_CONFIG_FILENAMES.map(
    (file): PolicySource => ({ path: join(agentDir, file), format: "yaml" }),
  );
  const legacy: PolicySource = { path: join(agentDir, "settings.json"), format: "jsonc" };
  const sources: PolicySource[] = [
    ...sharedYaml,
    { path: join(project, "settings.json"), format: "json" },
    { path: join(project, "config.yml"), format: "yaml" },
    ...overlays.map((path): PolicySource => ({ path, format: "yaml", required: true })),
    legacy,
  ];
  let baseline: (PolicyGeneration | undefined)[];
  let fresh: Settings;
  try {
    let legacyHasSettings = false;
    baseline = readPolicySources(sources, (source, text) => {
      const data = parseConfigMapping(text, source.format);
      validateSource(data, name);
      if (source === legacy) legacyHasSettings = Object.keys(data).length > 0;
    });
    // 运行中的 Worker 不能迁移旧配置，也不能把尚未迁移的授权默认为允许。
    if (legacyHasSettings && !baseline.slice(0, sharedYaml.length).some(Boolean)) {
      throw unavailable();
    }
    fresh = await Settings.loadReadOnly({ cwd, agentDir });
    const actualOverlays = fresh.getConfigFiles();
    if (
      actualOverlays.length !== overlays.length ||
      overlays.some((path, index) => path !== actualOverlays[index])
    ) {
      throw unavailable();
    }
  } catch {
    throw unavailable();
  }
  const assertPolicy = () => {
    try {
      const current = readPolicySources(sources);
      if (
        settings.getCwd() !== cwd ||
        settings.getAgentDir() !== agentDir ||
        current.some((generation, index) => {
          const old = baseline[index];
          return (
            generation?.digest !== old?.digest || !sameFileGeneration(generation?.stat, old?.stat)
          );
        })
      ) {
        throw unavailable();
      }
    } catch {
      throw unavailable();
    }
    // 保留会话内宿主限制；项目层也不能覆盖当下的全局或宿主拒绝。
    assertAllowed(settings.grantAuthority(), name);
    assertAllowed(settings, name);
    assertAllowed(fresh.grantAuthority(), name);
    assertAllowed(fresh, name);
  };
  assertPolicy();
  return assertPolicy;
}
