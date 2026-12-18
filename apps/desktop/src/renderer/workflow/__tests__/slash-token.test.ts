import { describe, expect, it } from "bun:test";
import { parseLeadingSlashToken } from "../slash-token.tsx";
import { routeSlashCommand } from "../../composer/actions/routing.ts";

describe("M3-S4 斜杠指令内联解析与路由", () => {
  it("输入框模式仅在键入空格后转为内联指令芯片，气泡模式兼容有参和无参", () => {
    expect(parseLeadingSlashToken("/plan", "composer")).toBeUndefined();
    expect(parseLeadingSlashToken("/plan ", "composer")).toEqual({
      command: "plan", label: "计划", rest: "", prefixLength: 6,
    });
    expect(parseLeadingSlashToken("/goal 补齐单测", "composer")).toBeUndefined();
    expect(parseLeadingSlashToken("/goal 补齐单测", "bubble")).toEqual({
      command: "goal", label: "目标", rest: "补齐单测", prefixLength: 6,
    });
    expect(parseLeadingSlashToken("/precise 检查竞态", "bubble")).toEqual({
      command: "precise", label: "精准", rest: "检查竞态", prefixLength: 9,
    });
    expect(parseLeadingSlashToken("/guided-goal", "bubble")).toEqual({
      command: "guided-goal", label: "引导目标", rest: "", prefixLength: 12,
    });
    expect(parseLeadingSlashToken("/schedule 30m 跑集成测试", "bubble")).toEqual({
      command: "schedule", label: "定时", rest: "30m 跑集成测试", prefixLength: 10,
    });
    expect(parseLeadingSlashToken("普通文本 /plan 不应误触发", "bubble")).toBeUndefined();
  });

  it("routeSlashCommand 正确分发 precise / goal / guided-goal / pause / schedule", () => {
    const calls: Array<{ action: string; argument: string }> = [];
    const warnings: string[] = [];
    const handlers = {
      open: (action: string, argument: string) => { calls.push({ action, argument }); return true; },
      warn: (reason: string) => { warnings.push(reason); },
    };

    expect(routeSlashCommand("/precise 检查幂等", false, handlers)).toBe(true);
    expect(routeSlashCommand("/goal 补齐支付单测", false, handlers)).toBe(true);
    expect(routeSlashCommand("/goal 第一行\n第二行", false, handlers)).toBe(true);
    expect(routeSlashCommand("/guided-goal 重构队列", false, handlers)).toBe(true);
    expect(routeSlashCommand("/pause", false, handlers)).toBe(true);
    expect(routeSlashCommand("/schedule 30m 运行全量回归", false, handlers)).toBe(true);
    expect(warnings).toEqual([]);
    expect(calls).toEqual([
      { action: "precise", argument: "检查幂等" },
      { action: "goal", argument: "补齐支付单测" },
      { action: "goal", argument: "第一行\n第二行" },
      { action: "guidedGoal", argument: "重构队列" },
      { action: "pause", argument: "" },
      { action: "schedule", argument: "30m 运行全量回归" },
    ]);
  });
});
