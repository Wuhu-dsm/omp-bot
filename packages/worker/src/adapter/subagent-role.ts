import { resolveSpawnPolicy } from "@oh-my-pi/pi-coding-agent/task/spawn-policy";
import type { AgentDefinition } from "@oh-my-pi/pi-coding-agent/task/types";
import { normalizeToolNames } from "@oh-my-pi/pi-coding-agent/tools/builtin-names";

type RoleTools = Pick<AgentDefinition, "tools" | "spawns">;

/** 缺省工具采用原生继承语义，但默认只在桌面准入和实际父工具内继承。 */
export function narrowSubagentRole(
  role: RoleTools, active: readonly string[], allowed: readonly string[], parentSpawns: string, atSpawnableDepth: boolean,
): Required<Pick<RoleTools, "tools">> & Pick<RoleTools, "spawns"> {
  const offered = role.tools ? normalizeToolNames(role.tools.flatMap(name => name === "exec" ? ["eval", "bash"] : [name])) : active;
  const tools = offered.filter(name => name !== "task" && active.includes(name) && allowed.includes(name));
  const parent = resolveSpawnPolicy(parentSpawns).allowedAgents;
  const children = role.spawns === "*" ? parent : role.spawns?.filter(name => parent === null || parent.includes(name));
  if (atSpawnableDepth && active.includes("task") && allowed.includes("task") &&
      (children === null || children?.length)) {
    return { tools: [...tools, "task"], spawns: children === null ? "*" : [...children] };
  }
  return { tools, spawns: undefined };
}
