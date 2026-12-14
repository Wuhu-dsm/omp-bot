/** 只保留原生读工具、原生提问与显式受守卫的工作区操作。 */
import type { BeforeToolCallContext, BeforeToolCallResult } from "@oh-my-pi/pi-agent-core";

/** 受管会话唯一的原生工具白名单。 */
export const MANAGED_TOOL_NAMES: readonly string[] = Object.freeze(["read", "grep", "glob", "ask"]);

/** 仅由 SDK 显式注册，且由受管执行器分别证明身份和写权。 */
export const WORKSPACE_TOOL_NAMES: readonly string[] = Object.freeze([
  "workspace_write",
  "workspace_delete",
  "workspace_task",
]);

function hasExternalSource(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasExternalSource);
  // 多字符 URI 协议（含单斜线别名）与 UNC 均不属于本地工具入口。
  return typeof value === "string" && /[a-z][a-z0-9+.-]+:[/\\]|(?:^|;)\s*[/\\]{2}/i.test(value);
}

/** 在 SDK 执行工具前封锁非白名单和远程路径，不跳过原生审批。 */
export function guardManagedTool({
  tool,
  args,
}: BeforeToolCallContext): BeforeToolCallResult | undefined {
  if (!MANAGED_TOOL_NAMES.includes(tool.name) && !WORKSPACE_TOOL_NAMES.includes(tool.name)) {
    return { block: true, reason: "受管会话只允许本地读取、提问和受守卫的工作区操作" };
  }
  if (
    hasExternalSource(args.path) ||
    hasExternalSource(args.paths) ||
    (tool.name === "glob" && hasExternalSource(args.pattern))
  ) {
    return { block: true, reason: "受管工具不访问远程路径或 URI" };
  }
  return undefined;
}
