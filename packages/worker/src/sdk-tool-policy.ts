/** 只保留本地只读工具，防止原生路径参数间接启动远程服务。 */
import type { BeforeToolCallContext, BeforeToolCallResult } from "@oh-my-pi/pi-agent-core";

/** 受管会话唯一的原生工具白名单。 */
export const MANAGED_TOOL_NAMES: readonly string[] = Object.freeze(["read", "grep", "glob"]);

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
  if (!MANAGED_TOOL_NAMES.includes(tool.name)) {
    return { block: true, reason: "受管会话只允许本地只读工具" };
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
