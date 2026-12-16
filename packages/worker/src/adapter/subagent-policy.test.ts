import { expect, it } from "bun:test";
import { narrowSubagentRole } from "./subagent-role.ts";
import { admittedBuiltinTools } from "./tool-policy.ts";

it("仅显式协商 S2 时开放原生委派，同时启用 S1.5 的等待工具", () => {
  expect(admittedBuiltinTools(false)).not.toContain("task");
  expect(admittedBuiltinTools(true)).not.toContain("task");
  expect(admittedBuiltinTools(false, true)).toEqual(expect.arrayContaining(["task", "wait"]));
});

it("角色只能使用父级实际拥有的桌面准入工具，且不能扩大后代范围", () => {
  const active = ["read", "bash", "task", "wait", "malicious"];
  const allowed = admittedBuiltinTools(false, true);
  const request = { tools: ["read", "write", "exec", "malicious"], spawns: ["scout", "other"] };
  expect(narrowSubagentRole(request, active, allowed, "scout,worker", true)).toEqual({
    tools: ["read", "bash", "task"], spawns: ["scout"],
  });
  expect(narrowSubagentRole(request, active, allowed, "scout,worker", false)).toEqual({
    tools: ["read", "bash"], spawns: undefined,
  });
  expect(narrowSubagentRole({ tools: ["task", "read"] }, active, allowed, "*", true)).toEqual({
    tools: ["read"], spawns: undefined,
  });
  expect(narrowSubagentRole({ tools: [] }, active, allowed, "*", true).tools).toEqual([]);
  expect(narrowSubagentRole({}, active, allowed, "*", true).tools).toEqual(["read", "bash", "wait"]);
});
