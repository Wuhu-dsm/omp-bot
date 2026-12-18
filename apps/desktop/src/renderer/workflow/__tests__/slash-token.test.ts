import { describe, expect, it } from "bun:test";
import { parseLeadingSlashToken } from "../slash-token.tsx";
import { parseGoalBudgetInput } from "../goal-budget-editor.tsx";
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
    expect(routeSlashCommand("/guided-goal 第一行\n第二行", true, handlers)).toBe(true);
    expect(routeSlashCommand("/goal budget 50k", false, handlers)).toBe(true);
    expect(routeSlashCommand("/goal show", false, handlers)).toBe(true);
    expect(routeSlashCommand("/goal set 补齐集成测试", false, handlers)).toBe(true);
    expect(routeSlashCommand("/pause", false, handlers)).toBe(true);
    expect(routeSlashCommand("/schedule 30m 运行全量回归", false, handlers)).toBe(true);
    expect(warnings).toEqual([]);
    expect(calls).toEqual([
      { action: "precise", argument: "检查幂等" },
      { action: "goal", argument: "补齐支付单测" },
      { action: "goal", argument: "第一行\n第二行" },
      { action: "guidedGoal", argument: "重构队列" },
      { action: "guidedGoal", argument: "第一行\n第二行" },
      { action: "goal", argument: "budget 50k" },
      { action: "goal", argument: "show" },
      { action: "goal", argument: "set 补齐集成测试" },
      { action: "pause", argument: "" },
      { action: "schedule", argument: "30m 运行全量回归" },
    ]);

    // 其他命令携带附件时仍须拦截，唯有 /guided-goal 放行草稿附件
    expect(routeSlashCommand("/goal 补齐单测", true, handlers)).toBe(true);
    expect(warnings).toEqual(["本机命令不能带附件，请先移除附件或编辑正文。"]);
  });

  it("parseGoalBudgetInput 正确解析正整数、k/m 缩写与清除上限表达", () => {
    expect(parseGoalBudgetInput("50k")).toEqual({ ok: true, value: 50_000 });
    expect(parseGoalBudgetInput("0.2M")).toEqual({ ok: true, value: 200_000 });
    expect(parseGoalBudgetInput("120000")).toEqual({ ok: true, value: 120_000 });
    for (const clearWord of ["off", "none", "clear", "0", "不限", "无"]) {
      expect(parseGoalBudgetInput(clearWord)).toEqual({ ok: true, value: null });
    }
    expect(parseGoalBudgetInput("abc").ok).toBe(false);
    expect(parseGoalBudgetInput("").ok).toBe(false);
  });
});
