/** Host-Core 计划模式休眠保护与冷读 mode_change 还原测试。 */
import { describe, expect, test } from "bun:test";
import { projectTranscript } from "../cold-transcript.ts";
import { getSleepBlocker, PoolCoordinationState } from "../pool-guards.ts";
import type { TabSlot } from "../pool-guards.ts";

function makeSlot(overrides: Partial<TabSlot> = {}): TabSlot {
  return {
    tabId: "tab-1",
    cwd: "/workspace",
    status: "ready",
    runtimeEpoch: 1,
    sessionPath: null,
    ephemeral: false,
    hasMemoryContent: false,
    lastInitParams: null,
    isStreaming: false,
    lastActiveAt: Date.now(),
    worker: null,
    startingPromise: null,
    sleeping: null,
    closing: null,
    retiring: null,
    deferredExit: null,
    operations: 0,
    initializing: false,
    sessionInstanceId: null,
    planActive: false,
    ...overrides,
  };
}

describe("Host-Core 计划模式守卫与冷读", () => {
  test("planActive 为 true 时阻止空闲自动休眠并返回 plan_active", () => {
    const guards = new PoolCoordinationState();
    expect(getSleepBlocker(makeSlot(), guards, false)).toBeUndefined();
    expect(getSleepBlocker(makeSlot({ planActive: true }), guards, false)).toBe("plan_active");
  });

  test("冷读活动分支 mode_change(plan) 还原冷态计划指示，不唤醒 Worker", () => {
    const raw = [
      JSON.stringify({ type: "session", version: 3, id: "s1", cwd: "/workspace", timestamp: "2026-12-17T00:00:00Z" }),
      JSON.stringify({ type: "message", id: "m1", parentId: null, message: { role: "user", content: "规划任务" } }),
      JSON.stringify({ type: "mode_change", id: "m2", parentId: "m1", mode: "plan", data: { planFilePath: "local://PLAN.md" } }),
    ].join("\n");
    const entries = projectTranscript(raw);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.plan).toEqual({ status: "planning", planFilePath: "local://PLAN.md" });
  });

  test("冷读 mode_change(none + approvedPlanFilePath) 保留已批准路径提示", () => {
    const raw = [
      JSON.stringify({ type: "session", version: 3, id: "s2", cwd: "/workspace", timestamp: "2026-12-17T00:00:00Z" }),
      JSON.stringify({ type: "message", id: "m1", parentId: null, message: { role: "user", content: "规划任务" } }),
      JSON.stringify({ type: "mode_change", id: "m2", parentId: "m1", mode: "plan", data: { planFilePath: "local://PLAN.md" } }),
      JSON.stringify({ type: "mode_change", id: "m3", parentId: "m2", mode: "none", data: { approvedPlanFilePath: "local://PLAN.md" } }),
    ].join("\n");
    const entries = projectTranscript(raw);
    expect(entries[0]?.plan).toEqual({ status: "inactive", approvedPlanFilePath: "local://PLAN.md" });
  });
});
