import { afterAll, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { closeDb } from "@oh-my-pi/omp-stats/db";
import type { UsageOverviewSnapshot, UsageTodaySummary, UsageWrappedSnapshot } from "@omp-bot/protocol";
import { queryUsageStats } from "./usage-stats.ts";

describe("usage-stats 本地统计适配器", () => {
  let tempRoot = "";

  afterAll(async () => {
    closeDb();
    if (tempRoot) {
      await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("在隔离 agentDir 下增量同步 JSONL 并准确聚合 overview / today / wrapped", async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "omp-usage-stats-test-"));
    const agentDir = path.join(tempRoot, "agent");
    const sessionDir = path.join(agentDir, "sessions", "--D-AI-STUDY-demo--");
    await fs.mkdir(sessionDir, { recursive: true });

    const now = Date.now();
    const entries = [
      {
        type: "session",
        version: 3,
        id: "test-session-1",
        timestamp: new Date(now - 5_000).toISOString(),
        cwd: "D:/AI-STUDY/demo",
        title: "统计验证会话",
      },
      {
        type: "message",
        id: "u1",
        parentId: null,
        timestamp: new Date(now - 4_000).toISOString(),
        message: { role: "user", content: "请帮我检查 token 统计实现", timestamp: now - 4_000 },
      },
      {
        type: "message",
        id: "a1",
        parentId: "u1",
        timestamp: new Date(now - 2_000).toISOString(),
        message: {
          role: "assistant",
          api: "openai-codex-responses",
          provider: "openai-codex",
          model: "gpt-6.2-sol",
          content: [{ type: "text", text: "已完成检查。" }],
          stopReason: "stop",
          timestamp: now - 2_000,
          duration: 2000,
          ttft: 450,
          usage: {
            input: 1200,
            output: 300,
            cacheRead: 8500,
            cacheWrite: 0,
            totalTokens: 10000,
            cost: { input: 0.003, output: 0.004, cacheRead: 0.001, cacheWrite: 0, total: 0.008 },
          },
        },
      },
    ];

    const sessionFile = path.join(sessionDir, "session-1.jsonl");
    await fs.writeFile(sessionFile, `${entries.map(item => JSON.stringify(item)).join("\n")}\n`, "utf8");

    const overview = (await queryUsageStats(agentDir, { kind: "overview", range: "30d", sync: true })) as UsageOverviewSnapshot;
    expect(overview.totals.requests).toBe(1);
    expect(overview.totals.inputTokens).toBe(1200);
    expect(overview.totals.outputTokens).toBe(300);
    expect(overview.totals.cacheReadTokens).toBe(8500);
    expect(overview.totals.totalTokens).toBe(10000);
    expect(overview.todayTokens).toBe(10000);
    expect(overview.byModel[0]?.model).toBe("gpt-6.2-sol");
    expect(overview.daily.some(item => item.totalTokens === 10000)).toBe(true);

    const today = (await queryUsageStats(agentDir, { kind: "today", sync: false })) as UsageTodaySummary;
    expect(today.totalTokens).toBe(10000);
    expect(today.requests).toBe(1);

    const wrapped = (await queryUsageStats(agentDir, { kind: "wrapped", year: new Date(now).getFullYear(), sync: false })) as UsageWrappedSnapshot;
    expect(wrapped.requests).toBe(1);
    expect(wrapped.activeDays).toBeGreaterThanOrEqual(1);
    expect(wrapped.hoursByMonth).toHaveLength(12);
  });
});
