import { describe, expect, it } from "bun:test";
import { projectTranscript } from "../cold-transcript.ts";
import { PoolScheduleManager } from "../pool-schedule.ts";

describe("PoolScheduleManager 跨休眠定时闹钟与冷读投影", () => {
  it("按最早触发点准时唤醒休眠 Tab，clearTab 立即取消闹钟", async () => {
    const woken: string[] = [];
    const manager = new PoolScheduleManager(async tabId => {
      woken.push(tabId);
      manager.clearTab(tabId);
    });
    const now = Date.now();
    manager.sync("tab-b", [{ id: 1, text: "稍后执行", dueAt: now + 300, createdAt: now }]);
    manager.sync("tab-a", [{ id: 1, text: "立即唤醒", dueAt: now + 45, createdAt: now }]);

    await new Promise(r => setTimeout(r, 120));
    expect(woken).toEqual(["tab-a"]);
    manager.clearTab("tab-b");
    await new Promise(r => setTimeout(r, 250));
    expect(woken).toEqual(["tab-a"]);
    manager.dispose();
  });

  it("冷读 JSONL 精准还原 precise、goal（含助手轮次计数）与分支无关的 scheduled_prompts", () => {
    const lines = [
      JSON.stringify({ type: "session", version: 3, id: "s1", timestamp: "2026-12-18T00:00:00Z", cwd: "/tmp/demo" }),
      JSON.stringify({ type: "mode_change", id: "m1", parentId: null, mode: "goal", data: {
        goal: { id: "g1", objective: "完成回归测试", status: "active", tokensUsed: 15200, tokenBudget: 100000, timeUsedSeconds: 45, updatedAt: 1700000000000 },
      } }),
      JSON.stringify({ type: "message", id: "u1", parentId: "m1", message: { role: "user", content: "/goal 完成回归测试" } }),
      JSON.stringify({ type: "message", id: "a1", parentId: "u1", message: { role: "assistant", content: [{ type: "text", text: "第 1 轮进展" }] } }),
      JSON.stringify({ type: "message", id: "a2", parentId: "a1", message: { role: "assistant", content: [{ type: "text", text: "第 2 轮进展" }] } }),
      JSON.stringify({ type: "custom", id: "sc1", parentId: "a2", customType: "scheduled_prompts", data: {
        nextId: 2,
        prompts: [{ id: 1, text: "到点复查测试报告", dueAt: 1900000000000, createdAt: 1700000000000 }],
      } }),
    ].join("\n");

    const entries = projectTranscript(lines);
    const tail = entries.at(-1)!;
    expect(tail.goal?.status).toBe("active");
    expect(tail.goal?.objective).toBe("完成回归测试");
    expect(tail.goal?.turns).toBe(2);
    expect(tail.goal?.tokensUsed).toBe(15200);
    expect(tail.goal?.tokenBudget).toBe(100000);
    expect(tail.goal?.history).toHaveLength(1);
    expect(tail.goal?.history?.[0]?.status).toBe("active");
    expect(tail.goal?.history?.[0]?.turns).toBe(2);
    expect(tail.schedule?.items).toHaveLength(1);
    expect(tail.schedule?.items[0]?.text).toBe("到点复查测试报告");
  });

  it("冷读多目标历史（含已完成与已放弃）在全部结束后仍保留完整 history 供概览展示", () => {
    const lines = [
      JSON.stringify({ type: "session", version: 3, id: "s2", timestamp: "2026-12-18T00:00:00Z", cwd: "/tmp/demo" }),
      JSON.stringify({ type: "mode_change", id: "m1", parentId: null, mode: "goal", data: {
        goal: { id: "g1", objective: "验收条件：1. 完成 M3-S3 所有内容", status: "active", tokensUsed: 8000, updatedAt: 1700000001000 },
      } }),
      JSON.stringify({ type: "message", id: "u1", parentId: "m1", message: { role: "user", content: "执行目标一" } }),
      JSON.stringify({ type: "message", id: "a1", parentId: "u1", message: { role: "assistant", content: [{ type: "text", text: "已完成目标一" }] } }),
      JSON.stringify({ type: "mode_change", id: "m2", parentId: "a1", mode: "none" }),
      JSON.stringify({ type: "custom", id: "c1", parentId: "m2", customType: "goal-completed", data: {
        id: "g1", objective: "验收条件：1. 完成 M3-S3 所有内容", tokensUsed: 12400, timeUsedSeconds: 32, updatedAt: 1700000033000,
      } }),
      JSON.stringify({ type: "mode_change", id: "m3", parentId: "c1", mode: "goal", data: {
        goal: { id: "g2", objective: "验收条件：2. 压测回归", status: "active", tokensUsed: 2000, updatedAt: 1700000050000 },
      } }),
      JSON.stringify({ type: "mode_change", id: "m4", parentId: "m3", mode: "none", data: {
        goal: { id: "g2", objective: "验收条件：2. 压测回归", status: "dropped", tokensUsed: 2000, updatedAt: 1700000060000 },
      } }),
    ].join("\n");

    const tail = projectTranscript(lines).at(-1)!;
    expect(tail.goal?.status).toBe("inactive");
    expect(tail.goal?.history?.map(item => [item.id, item.status, item.turns, item.tokensUsed])).toEqual([
      ["g2", "dropped", 0, 2000],
      ["g1", "complete", 1, 12400],
    ]);
  });

  it("冷读过滤 synthetic developer 内部提示（引导访谈与自动续跑），不泄漏英文模板到用户气泡", () => {
    const lines = [
      JSON.stringify({ type: "session", version: 3, id: "s3", timestamp: "2026-12-18T00:00:00Z", cwd: "/tmp/demo" }),
      JSON.stringify({ type: "message", id: "d1", parentId: null, message: { role: "developer", synthetic: true, content: "You are conducting a guided goal interview..." } }),
      JSON.stringify({ type: "message", id: "a1", parentId: "d1", message: { role: "assistant", content: [{ type: "text", text: "请告诉我你的目标与验收标准。" }] } }),
      JSON.stringify({ type: "message", id: "u1", parentId: "a1", message: { role: "user", content: "补齐测试并验证构建" } }),
      JSON.stringify({ type: "message", id: "d2", parentId: "u1", message: { role: "developer", synthetic: true, content: "Continue working toward the active goal..." } }),
      JSON.stringify({ type: "message", id: "a2", parentId: "d2", message: { role: "assistant", content: [{ type: "text", text: "继续执行测试。" }] } }),
    ].join("\n");

    const entries = projectTranscript(lines);
    const messages = entries.filter(e => e.role === "user" || e.role === "assistant").map(e => [e.role, e.text]);
    expect(messages).toEqual([
      ["assistant", "请告诉我你的目标与验收标准。"],
      ["user", "补齐测试并验证构建"],
      ["assistant", "继续执行测试。"],
    ]);
  });
});
