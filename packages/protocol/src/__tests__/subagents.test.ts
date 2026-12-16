import { expect, it } from "bun:test";
import { isSubagentCommand } from "../index.ts";

it("只接收带本轮和实例定位的停止或非空补充，不允许夹带路由、工具、权限及模型修改", () => {
  const stop = { action: "stop", agentId: "a.2", turnId: "turn1" };
  const send = { ...stop, action: "send", text: "核对最后一个分支。" };
  expect(isSubagentCommand(stop)).toBe(true);
  expect(isSubagentCommand(send)).toBe(true);
  for (const bad of [null, {}, { ...stop, agentId: "" }, { ...send, turnId: " " }, { ...send, text: "\n" },
    { ...stop, action: "stop_all" }, { ...stop, text: "注入" }, { ...send, cwd: "/" }, { ...send, tools: ["bash"] },
    { ...send, model: "other" }, { ...stop, approved: true }]) expect(isSubagentCommand(bad)).toBe(false);
});
