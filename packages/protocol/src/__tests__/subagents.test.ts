import { expect, it } from "bun:test";
import { isSubagentCommand, isSubagentStreamEvent } from "../index.ts";

it("只接收带本轮和实例定位的停止或非空补充，不允许夹带路由、工具、权限及模型修改", () => {
  const stop = { action: "stop", agentId: "a.2", turnId: "turn1" };
  const send = { ...stop, action: "send", text: "核对最后一个分支。" };
  expect(isSubagentCommand(stop)).toBe(true);
  expect(isSubagentCommand(send)).toBe(true);
  for (const bad of [null, {}, { ...stop, agentId: "" }, { ...send, turnId: " " }, { ...send, text: "\n" },
    { ...stop, action: "stop_all" }, { ...stop, text: "注入" }, { ...send, cwd: "/" }, { ...send, tools: ["bash"] },
    { ...send, model: "other" }, { ...stop, approved: true }]) expect(isSubagentCommand(bad)).toBe(false);
});

it("只接受合法的子会话流式事件，拒绝嵌套子代理、结算及未知字段", () => {
  expect(isSubagentStreamEvent({ type: "tool_start", toolCallId: "t1", toolName: "read", intent: "读取配置", payload: { path: "a.ts" } })).toBe(true);
  expect(isSubagentStreamEvent({ type: "tool_end", toolCallId: "t1", toolName: "read", isError: false, payload: { text: "ok" } })).toBe(true);
  expect(isSubagentStreamEvent({ type: "message_delta", role: "assistant", deltaKind: "thinking", thinkingId: 0, delta: "分析中" })).toBe(true);
  expect(isSubagentStreamEvent({ type: "message_end", role: "assistant", payload: { text: "结论" } })).toBe(true);
  for (const bad of [
    null,
    undefined,
    "tool_start",
    {},
    { type: "subagent", subagent: { id: "x" } },
    { type: "jobs_changed" },
    { type: "tool_start", settlement: { anchorId: "a" } },
    { type: "message_end", requestId: "req-1" },
    { type: "tool_start", extraSecret: "nope" },
  ]) expect(isSubagentStreamEvent(bad)).toBe(false);
});
