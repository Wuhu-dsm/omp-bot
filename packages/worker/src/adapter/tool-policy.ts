/** 桌面工具准入与审批使用同一份原生标识表，不复制 SDK 的工具定义或配置。 */
import type { AgentTool } from "@oh-my-pi/pi-agent-core";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { lookup } from "@oh-my-pi/pi-coding-agent/config/registry";
import { cfgBashEnabled } from "@oh-my-pi/pi-coding-agent/exec/settings";
import { cfgTaskMaxRecursionDepth } from "@oh-my-pi/pi-coding-agent/task/settings";
import { BUILTIN_TOOL_NAMES, type BuiltinToolName } from "@oh-my-pi/pi-coding-agent/tools/builtin-names";
import {
  cfgArchiveEnabled, cfgAskEnabled, cfgAstEditEnabled, cfgAstGrepEnabled, cfgComputerEnabled, cfgFindEnabled, cfgGenerateImageEnabled,
  cfgGlobEnabled, cfgGrepEnabled, cfgTodoEnabled, cfgWebSearchEnabled,
} from "@oh-my-pi/pi-coding-agent/tools/settings";
import type { CapabilityDenial, CapabilityItem } from "@omp-bot/protocol";
import { cfgLspEnabled } from "@oh-my-pi/pi-coding-agent/lsp/settings";
import { IMAGE_TOOL_NAME } from "./image-generation.ts";

type Release = "m1" | "candidate" | "s2";
interface ToolAdmission {
  /** 首次允许注册此项的交付范围。 */
  readonly release: Release;
  /** 用户审批中展示的操作，不作为授权依据。 */
  readonly action: string;
  /** 在 SDK 中没有单独的环境和用户启用条件。 */
  readonly required?: true;
  /** 仅识别显式关闭，不从 SDK 的默认值推断用户选择。 */
  readonly switch?: Pick<typeof cfgGlobEnabled, "get" | "isConfigured">;
}

const builtin: Readonly<Partial<Record<BuiltinToolName, ToolAdmission>>> = {
  read: { release: "m1", action: "读取文件", required: true },
  write: { release: "m1", action: "写入文件", required: true },
  edit: { release: "m1", action: "编辑文件" },
  grep: { release: "m1", action: "搜索内容", switch: cfgGrepEnabled },
  find: { release: "m1", action: "语义搜索代码" },
  bash: { release: "m1", action: "运行这条命令", switch: cfgBashEnabled },
  eval: { release: "m1", action: "执行这段代码" },
  ask: { release: "m1", action: "提问", switch: cfgAskEnabled },
  todo: { release: "m1", action: "更新任务", switch: cfgTodoEnabled },
  task: { release: "s2", action: "派发子任务" },
  wait: { release: "candidate", action: "等待作业结果", required: true },
  glob: { release: "candidate", action: "匹配文件", switch: cfgGlobEnabled },
  lsp: { release: "candidate", action: "查询代码定义", switch: cfgLspEnabled },
  ast_grep: { release: "candidate", action: "搜索代码结构", switch: cfgAstGrepEnabled },
  ast_edit: { release: "candidate", action: "编辑代码结构", switch: cfgAstEditEnabled },
  web_search: { release: "candidate", action: "搜索网页", switch: cfgWebSearchEnabled },
};

/** 从锁定版原生目录挑选已协商的准入项；未知项默认关闭。 */
export function admittedBuiltinTools(candidate: boolean, subagents = false): BuiltinToolName[] {
  return BUILTIN_TOOL_NAMES.filter(name => {
    const release = builtin[name]?.release;
    return release === "m1" || ((candidate || subagents) && release === "candidate") ||
      (subagents && release === "s2");
  });
}

/** 仅对照会话已载入的设置与真实目录，不探测供应商、不计算判断模型的可用性。 */
export function missingCapabilities(
  settings: AgentSession["settings"], allowed: readonly BuiltinToolName[], actual: readonly CapabilityItem[], archive: boolean,
  missingPython: boolean, computer = false,
): CapabilityDenial[] {
  const names = new Set(actual.filter(item => item.surface === "top_level").map(item => item.name));
  const missing: CapabilityDenial[] = [];
  for (const name of BUILTIN_TOOL_NAMES) {
    if (names.has(name)) continue;
    const flag = builtin[name]?.switch;
    const disabled = name === "find" ? cfgFindEnabled.get(settings) === "off" :
      name === "edit" ? lookup("edit.mode")!.get(settings) === "none" :
      name === "task" ? cfgTaskMaxRecursionDepth.get(settings) === 0 :
      name === "eval" ? !lookup("eval.py")!.get(settings) && !lookup("eval.js")!.get(settings) :
      flag?.isConfigured(settings) && !flag.get(settings);
    // 缺失解释器会在创建时关闭会话副本的 Python，不能把这个覆盖值当作用户选择。
    const reason = !allowed.includes(name) ? "policy_denied" :
      name === "eval" && missingPython ? "environment_unavailable" : disabled ? "user_disabled" : "sdk_unregistered";
    missing.push({ name, surface: "top_level", reason });
  }
  const evalDispatch = actual.some(item => item.surface === "internal_helper" && item.name === "agent" && item.enabled);
  if (!evalDispatch) {
    const reason = !allowed.includes("task") ? "policy_denied" : "condition_missing";
    for (const name of ["agent", "workpool"]) missing.push({ name, surface: "internal_helper", reason });
  }
  if (!names.has(IMAGE_TOOL_NAME)) {
    const disabled = cfgGenerateImageEnabled.isConfigured(settings) && !cfgGenerateImageEnabled.get(settings);
    missing.push({ name: IMAGE_TOOL_NAME, surface: "top_level", reason: disabled ? "user_disabled" : "sdk_unregistered" });
  }
  for (const name of ["archive", "computer", "browser"]) {
    if (!actual.some(item => item.surface === "eval_prelude" && item.name === name)) {
      const disabled = name === "archive" ? cfgArchiveEnabled.isConfigured(settings) && !cfgArchiveEnabled.get(settings)
        : name === "computer" && computer && !cfgComputerEnabled.get(settings);
      const allowedPrelude = name === "archive" ? archive : name === "computer" && computer;
      const reason = disabled ? "user_disabled" : allowedPrelude && !names.has("eval") ? "condition_missing" : "policy_denied";
      missing.push({ name, surface: "eval_prelude", reason });
    }
  }
  return missing;
}

/** 桌面审批动作按已准入工具的规范名称展示。 */
export function toolAction(name: string): string | undefined {
  if (name === IMAGE_TOOL_NAME) return "生成图片";
  if (name === "propose") return "提交计划审阅";
  if (name === "goal") return "更新目标状态";
  return Object.hasOwn(builtin, name) ? builtin[name as BuiltinToolName]?.action : undefined;
}

/** 核验 SDK 实际注册的来源与调用面；已检查的实例才交给执行绑定。 */
export function validateToolCatalog(
  session: AgentSession,
  allowed: readonly (BuiltinToolName | "yield")[],
  imageSchema: unknown,
  archive: boolean,
  root = true,
  computer = false,
  allowPropose = false,
): AgentTool[] {
  const result: AgentTool[] = [];
  const byName = new Set<string>();
  const wireNames = new Set<string>();
  const reject = (name: string, reason: string): never => {
    throw new Error(`会话工具准入失败：${name}（${reason}）`);
  };
  for (const entry of session.getAllToolInfos()) {
    const { name, sourceInfo } = entry;
    const tool = session.getToolByName(name);
    if (!tool) return reject(name, "SDK 未返回执行实例");
    const explicitImage = name === IMAGE_TOOL_NAME && imageSchema !== undefined && tool.parameters === imageSchema &&
      (sourceInfo.path === `<extension:${name}>` || sourceInfo.path === `<sdk:${name}>`);
    const nativePropose = root && allowPropose && name === "propose" && sourceInfo.source === "builtin" &&
      sourceInfo.path === "<builtin:propose>" && session.hasBuiltInTool("propose");
    const nativeGoal = root && allowPropose && name === "goal" && sourceInfo.source === "builtin" &&
      sourceInfo.path === "<builtin:goal>" && session.hasBuiltInTool("goal");
    const native = allowed.includes(name as BuiltinToolName) && sourceInfo.source === "builtin" &&
      sourceInfo.path === `<builtin:${name}>` && session.hasBuiltInTool(name);
    if (!native && !explicitImage && !nativePropose && !nativeGoal) return reject(name, "来源或名称未经准入");
    byName.add(name);
    wireNames.add(name);
    if (tool.customWireName) wireNames.add(tool.customWireName);
    result.push(tool);
  }
  for (const name of allowed) {
    if (root && name !== "yield" && builtin[name]?.required && !byName.has(name)) reject(name, "SDK 未注册必需工具");
  }
  if (imageSchema !== undefined && !byName.has(IMAGE_TOOL_NAME)) reject(IMAGE_TOOL_NAME, "显式注册未生效");
  for (const name of session.getActiveToolNames()) {
    if (!wireNames.has(name)) reject(name, "未经准入的顶层工具");
  }
  for (const name of session.getEvalBridgeToolNames()) {
    if (!wireNames.has(name)) reject(name, "未经准入的 Eval 工具");
  }
  for (const name of session.getMountedToolCommandNames()) reject(name, "未经准入的 Bash 挂载");
  for (const { name } of session.getEvalPreludes()) {
    if (!(archive && name === "archive") && !(root && computer && name === "computer")) reject(name, "未经准入的 Eval 扩展");
  }
  return result;
}
