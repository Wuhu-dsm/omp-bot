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
    expect(tail.schedule?.items).toHaveLength(1);
    expect(tail.schedule?.items[0]?.text).toBe("到点复查测试报告");
  });
});
