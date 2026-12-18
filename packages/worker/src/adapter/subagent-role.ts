import { resolveSpawnPolicy } from "@oh-my-pi/pi-coding-agent/task/spawn-policy";
import type { AgentDefinition } from "@oh-my-pi/pi-coding-agent/task/types";
import { normalizeToolNames } from "@oh-my-pi/pi-coding-agent/tools/builtin-names";

type RoleTools = Pick<AgentDefinition, "tools" | "spawns">;

/** 收窄父工具与后代授权；SDK 按实际子级深度决定是否挂载 task。 */
export function narrowSubagentRole(
  role: RoleTools, active: readonly string[], allowed: readonly string[], parentSpawns: string,
): Required<Pick<RoleTools, "tools">> & Pick<RoleTools, "spawns"> {
  const offered = role.tools ? normalizeToolNames(role.tools.flatMap(name => name === "exec" ? ["eval", "bash"] : [name])) : active;
  const tools = offered.filter(name => name !== "task" && active.includes(name) && allowed.includes(name));
  if (!role.spawns || !active.includes("task") || !allowed.includes("task")) return { tools, spawns: undefined };
  const parent = resolveSpawnPolicy(parentSpawns).allowedAgents;
  if (role.spawns === "*") return { tools, spawns: parent === null ? "*" : parent.length ? [...parent] : undefined };
  const children = parent === null ? role.spawns : role.spawns.filter(name => parent.includes(name));
  return { tools, spawns: children.length ? children : undefined };
}
