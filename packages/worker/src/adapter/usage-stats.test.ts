import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { closeDb, insertMessageStats } from "@oh-my-pi/omp-stats/db";
import type { MessageStatsInput } from "@oh-my-pi/omp-stats/types";
import { __resetDirsFromEnvForTests, getStatsDbPath } from "@oh-my-pi/pi-utils/dirs";
import type { UsageOverviewSnapshot, UsageTodaySummary, UsageWrappedSnapshot } from "@omp-bot/protocol";
import { queryUsageStats } from "./usage-stats.ts";

describe("usage-stats 本地统计适配器", () => {
  let tempRoot = "";
  let agentDir = "";
  const savedEnv = {
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    PI_CONFIG_DIR: process.env.PI_CONFIG_DIR,
    PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR,
  };

  beforeEach(async () => {
    // 年度回顾过滤临时会话，故使用仓库内隔离目录而非系统临时目录。
    const scratchBase = path.resolve(import.meta.dirname, "../../../../out");
    await fs.mkdir(scratchBase, { recursive: true });
    tempRoot = await fs.mkdtemp(path.join(scratchBase, "omp-usage-stats-test-"));
    agentDir = path.join(tempRoot, "agent");
  });

  afterEach(async () => {
    closeDb();
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    __resetDirsFromEnvForTests();
    if (tempRoot) {
      await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("在隔离 agentDir 下增量同步 JSONL 并准确聚合 overview / today / wrapped", async () => {
    const sessionDir = path.join(agentDir, "sessions", "--D-AI-STUDY-demo--");
    await fs.mkdir(sessionDir, { recursive: true });

    const now = Date.now();
    const entries = [
      {
        type: "session",
        version: 3,
        id: "test-session-1",
        timestamp: new Date(now).toISOString(),
        cwd: "D:/AI-STUDY/demo",
        title: "统计验证会话",
      },
      {
        type: "message",
        id: "u1",
        parentId: null,
        timestamp: new Date(now).toISOString(),
        message: { role: "user", content: "请帮我检查 token 统计实现", timestamp: now },
      },
      {
        type: "message",
        id: "a1",
        parentId: "u1",
        timestamp: new Date(now).toISOString(),
        message: {
          role: "assistant",
          api: "openai-codex-responses",
          provider: "openai-codex",
          model: "gpt-6.2-sol",
          content: [{ type: "text", text: "已完成检查。" }],
          stopReason: "stop",
          timestamp: now,
          duration: 2000,
          ttft: 450,
          usage: {
            input: 1200,
            output: 300,
            cacheRead: 8500,
            cacheWrite: 500,
            totalTokens: 10500,
            cost: { input: 0.003, output: 0.004, cacheRead: 0.001, cacheWrite: 0, total: 0.008 },
          },
        },
      },
    ];

    const sessionFile = path.join(sessionDir, "session-1.jsonl");
    await fs.writeFile(sessionFile, `${entries.map(item => JSON.stringify(item)).join("\n")}\n`, "utf8");

    const overview = (await queryUsageStats(agentDir, { kind: "overview", range: "30d", sync: true })) as UsageOverviewSnapshot;
    const resolvedRoot = await fs.realpath(tempRoot);
    const resolvedDbPath = await fs.realpath(getStatsDbPath());
    expect(resolvedDbPath.startsWith(resolvedRoot)).toBe(true);
    expect(overview.totals.requests).toBe(1);
    expect(overview.totals.inputTokens).toBe(1200);
    expect(overview.totals.outputTokens).toBe(300);
    expect(overview.totals.cacheReadTokens).toBe(8500);
    expect(overview.totals.cacheWriteTokens).toBe(500);
    expect(overview.totals.totalTokens).toBe(10500);
    expect(overview.todayTokens).toBe(10500);
    expect(overview.byModel[0]).toMatchObject({ model: "gpt-6.2-sol", totalTokens: 10500, share: 1 });
    expect(overview.byProject[0]).toMatchObject({ totalTokens: 10500, share: 1 });
    expect(overview.daily).toMatchObject([{ totalTokens: 10500, cacheWriteTokens: 500, topModel: "gpt-6.2-sol" }]);

    const today = (await queryUsageStats(agentDir, { kind: "today", sync: false })) as UsageTodaySummary;
    expect(today.totalTokens).toBe(10500);
    expect(today.requests).toBe(1);

    const wrapped = (await queryUsageStats(agentDir, { kind: "wrapped", year: new Date(now).getFullYear(), sync: false })) as UsageWrappedSnapshot;
    expect(wrapped.requests).toBe(1);
    expect(wrapped.activeDays).toBeGreaterThanOrEqual(1);
    expect(wrapped.hoursByMonth).toHaveLength(12);
  });

  it("全量四桶是分母，并列按请求数决定前 30，空模型不编造成主力", async () => {
    const request = { kind: "overview", range: "30d", sync: false } as const;
    const empty = await queryUsageStats(agentDir, request) as UsageOverviewSnapshot;
    expect(empty).toMatchObject({ totals: { totalTokens: 0, requests: 0 }, daily: [], byModel: [], byProject: [] });

    const now = Date.now();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    yesterday.setHours(12, 0, 0, 0);
    function row(entryId: string, model: string, folder: string, tokens: number, timestamp = now, failed = false): MessageStatsInput {
      return {
        entryId, model, folder, timestamp, sessionFile: path.join(agentDir, folder, "session.jsonl"),
        provider: "test-gateway", api: "openai-completions", agentType: "main",
        duration: null, ttft: null, stopReason: failed ? "error" : "stop", errorMessage: failed ? "测试失败" : null,
        usage: tokens
          ? { input: 1, output: tokens - 6, cacheRead: 2, cacheWrite: 3, totalTokens: tokens }
          : { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
      };
    }
    insertMessageStats([
      ...Array.from({ length: 29 }, (_, i) => row(`high-${i}`, `model-${i}`, `project-${i}`, 60)),
      row("more-1", "more", "bigger", 10),
      row("more-2", "more", "bigger", 10, now, true),
      row("fewer", "fewer", "smaller", 20),
      row("nameless", "", "otherwise", 0, yesterday.getTime()),
    ]);

    const overview = await queryUsageStats(agentDir, request) as UsageOverviewSnapshot;
    expect(overview.totals).toMatchObject({ totalTokens: 1780, requests: 33, failedRequests: 1 });
    expect(overview.byModel).toHaveLength(30);
    expect(overview.byModel.at(-1)).toMatchObject({ model: "more", requests: 2, totalTokens: 20, share: 20 / 1780 });
    expect(overview.byProject).toHaveLength(30);
    expect(overview.byProject.at(-1)).toMatchObject({ folder: "bigger", requests: 2, totalTokens: 20, share: 20 / 1780 });
    expect(overview.daily).toMatchObject([
      { requests: 1, totalTokens: 0 },
      { requests: 32, errors: 1, totalTokens: 1780, inputTokens: 32, outputTokens: 1588, cacheReadTokens: 64, cacheWriteTokens: 96, topModel: "more" },
    ]);
    expect(overview.daily[0]?.topModel).toBeUndefined();
    expect(overview.series).toMatchObject([{ requests: 1, tokens: 0 }, { requests: 32, errors: 1, tokens: 1780 }]);
  });
});
