import { describe, expect, it, spyOn } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { projectTranscript } from "../cold-transcript.ts";
import { SessionProcessPool } from "../session-pool.ts";
import type { HostControlEvent } from "../types.ts";

async function withPool(run: (pool: SessionProcessPool, cwd: string) => Promise<void>): Promise<void> {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "omp-schedule-"));
  const pool = new SessionProcessPool({
    workerExecutable: process.execPath,
    workerPrefixArgs: [path.join(import.meta.dir, "mock-worker-entry.ts"), "--mock-case", "schedule"],
    agentDir: cwd, tempDir: cwd, idleSleepMs: 0, requireS15: true,
  });
  try {
    await run(pool, cwd);
  } finally {
    await pool.dispose();
    await fs.rm(cwd, { recursive: true, force: true });
  }
}

async function seed(pool: SessionProcessPool, cwd: string, tabId: string, dueAt: number, texts = [tabId]): Promise<string> {
  const sessionPath = path.join(cwd, `${tabId}.jsonl`);
  const prompts = texts.map((text, index) => ({ id: index + 1, text, dueAt, createdAt: 0 }));
  await fs.writeFile(sessionPath, [
    { type: "session", version: 3, id: tabId, cwd },
    { type: "message", id: "user", parentId: null, message: { role: "user", content: "Fixture" } },
    { type: "custom", id: "scheduled", parentId: "user", customType: "scheduled_prompts", data: { prompts, nextId: prompts.length + 1 } },
  ].map(entry => JSON.stringify(entry)).join("\n"));
  pool.registerTab({ tabId, cwd, sessionPath });
  await pool.initSession(tabId, { sessionPath });
  return sessionPath;
}

function nextEvent(pool: SessionProcessPool, matches: (event: HostControlEvent) => boolean): Promise<HostControlEvent> {
  const { promise, resolve } = Promise.withResolvers<HostControlEvent>();
  const off = pool.subscribe(event => {
    if (!matches(event)) return;
    off();
    resolve(event);
  });
  return promise;
}

function nextReady(pool: SessionProcessPool, tabId: string): Promise<HostControlEvent> {
  return nextEvent(pool, event => event.kind === "tab_status" && event.tabId === tabId && event.tab.status === "ready");
}

describe("进程池跨休眠闹钟", () => {
  it("暂停或热态逾期不阻塞已休眠槽，真实唤醒后由原 Worker 列表接管", () => withPool(async (pool, cwd) => {
    await seed(pool, cwd, "热", 1);
    await seed(pool, cwd, "休眠", 2, []);
    await pool.scheduleAdd("休眠", { when: "2", text: "休眠" });
    await pool.pauseSet("热", { paused: true });
    await expect(pool.sleepTab("热")).rejects.toThrow("agent_paused");
    const ready = nextReady(pool, "休眠");
    await pool.sleepTab("休眠");
    await ready;
    expect(pool.listTabs().map(tab => [tab.tabId, tab.status, tab.runtimeEpoch])).toEqual([
      ["热", "ready", 1], ["休眠", "ready", 2],
    ]);
    expect((await pool.scheduleList("休眠")).items.map(item => item.text)).toEqual(["休眠"]);
  }));

  it("较早休眠槽的写者锁导致唤醒失败，另一槽仍能醒，失败项可冷读或手动恢复", () => withPool(async (pool, cwd) => {
    const due = Date.now() + 60_000;
    const first = await seed(pool, cwd, "失败", due);
    await seed(pool, cwd, "成功", due + 1);
    await Promise.all([pool.sleepTab("失败"), pool.sleepTab("成功")]);
    expect(pool.listTabs().map(tab => tab.status)).toEqual(["asleep", "asleep"]);

    const started: string[] = [];
    pool.subscribe(event => {
      if (event.kind === "tab_status" && event.tab.status === "starting") started.push(event.tabId);
    });
    const failed = nextEvent(pool, event => event.kind === "tab_status" && event.tabId === "失败" && event.tab.status === "crashed");
    const ready = nextReady(pool, "成功");
    // 推进到两个闹钟均逾期，用占锁槽注册触发重算，无须等待真实分钟。
    const clock = spyOn(Date, "now").mockReturnValue(due + 1);
    try {
      pool.registerTab({ tabId: "占锁", cwd, sessionPath: first });
      await Promise.all([failed, ready]);
    } finally {
      clock.mockRestore();
    }
    expect(started).toEqual(["失败", "成功"]);
    expect((await pool.scheduleList("失败")).items.map(item => item.text)).toEqual(["失败"]);
    expect(projectTranscript(await fs.readFile(first, "utf-8")).at(-1)?.schedule?.items[0]?.text).toBe("失败");
    await pool.closeTab("占锁");
    expect((await pool.activateTab("失败")).runtimeEpoch).toBe(3);
    expect((await pool.scheduleList("失败")).items.map(item => item.text)).toEqual(["失败"]);
  }));

  it("热态空列表覆盖旧快照，休眠和同名关闭重开都不回填", () => withPool(async (pool, cwd) => {
    await seed(pool, cwd, "空", 0);
    await pool.sendPrompt("空", { message: "CLEAR_SCHEDULE" });
    expect(await pool.scheduleList("空")).toEqual({ items: [] });
    await pool.sleepTab("空");
    expect(await pool.scheduleList("空")).toEqual({ items: [] });
    expect(pool.getActiveWorkerCount()).toBe(0);
    await pool.scheduleAdd("空", { when: "0", text: "关闭时不回填" });
    const closed = Promise.withResolvers<void>();
    const off = pool.subscribe(event => {
      if (event.kind === "tab_status" && event.tabId === "空" && event.tab.status === "asleep") {
        void pool.closeTab("空").then(closed.resolve, closed.reject);
      }
    });
    await pool.sleepTab("空");
    await closed.promise;
    off();
    pool.registerTab({ tabId: "空", cwd });
    await seed(pool, cwd, "闹钟", 1);
    const ready = nextReady(pool, "闹钟");
    await pool.sleepTab("闹钟");
    await ready;
    expect(await pool.scheduleList("空")).toEqual({ items: [] });
    expect(pool.listTabs().find(tab => tab.tabId === "空")?.runtimeEpoch).toBe(0);
  }));

  it("定时退回在原纪元跨初始化、跨主轮结束仍可答复，旧纪元事件不生效", () => withPool(async (pool, cwd) => {
    const responses = { cancelled: false, value: true };
    await seed(pool, cwd, "退回", 0, ["退回甲", "退回乙"]);
    const requests: string[] = [];
    const ended = Promise.withResolvers<void>();
    pool.subscribe(event => {
      if (event.kind === "ui_request") requests.push(event.requestId);
      if (event.kind === "session_event" && event.event.type === "agent_end") ended.resolve();
    });
    const ready = nextReady(pool, "退回");
    const firstConfirmed = nextEvent(pool, event => event.kind === "session_event" && event.event.message === "first-return:true");
    const secondConfirmed = nextEvent(pool, event => event.kind === "session_event" && event.event.message === "second-return:true");
    await pool.sleepTab("退回");
    await ended.promise;
    expect(pool.listTabs()[0]?.status).toBe("starting");
    expect(pool.respondUi("old-return", responses)).toBe(false);
    expect(pool.respondUi("schedule-return-2-1", responses)).toBe(true);
    expect(pool.respondUi("schedule-return-2-1", responses)).toBe(false);
    await Promise.all([firstConfirmed, ready]);
    expect(pool.respondUi("schedule-return-2-2", responses)).toBe(true);
    await secondConfirmed;
    expect(requests).toEqual(["schedule-return-2-1", "schedule-return-2-2"]);
    await pool.sleepTab("退回");
    expect((await pool.scheduleList("退回")).items.map(item => item.text)).toEqual(["退回甲", "退回乙"]);
    await pool.closeTab("退回");
    expect(pool.respondUi("schedule-return-2-2", responses)).toBe(false);
  }));

  it("唤醒初始化等待退回回执时关闭，不广播就绪或复活同名槽", () => withPool(async (pool, cwd) => {
    await seed(pool, cwd, "关闭", 0, ["退回后关闭"]);
    const request = nextEvent(pool, event => event.kind === "ui_request");
    const statuses: string[] = [];
    pool.subscribe(event => {
      if (event.kind === "tab_status" && event.tabId === "关闭") statuses.push(event.tab.status);
    });
    await pool.sleepTab("关闭");
    await request;
    const closing = pool.closeTab("关闭");
    expect(pool.respondUi("schedule-return-2-1", { cancelled: false, value: true })).toBe(false);
    await closing;
    expect(statuses).toEqual(["asleep", "starting", "disposed"]);
    pool.registerTab({ tabId: "关闭", cwd });
    expect(await pool.scheduleList("关闭")).toEqual({ items: [] });
    expect(pool.getActiveWorkerCount()).toBe(0);
  }));
});

describe("自主模式与定时列表冷读投影", () => {
  it("缺少创建时间的旧目标保留进度，不提供运行资格；定时仍取全文件快照", () => {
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
    expect(tail.goal).toMatchObject({
      status: "inactive", turns: 0, tokensUsed: 0,
      history: [{ id: "g1", objective: "完成回归测试", status: "history", turns: 2, tokensUsed: 15200, tokenBudget: 100000 }],
    });
    expect(tail.goal?.id).toBeUndefined();
    expect(tail.goal?.history?.[0]?.createdAt).toBeUndefined();
    expect(tail.schedule?.items).toHaveLength(1);
    expect(tail.schedule?.items[0]?.text).toBe("到点复查测试报告");
  });

  it("扁平旧目标与缺少耗时的后继项只读，未知模式边界不猜作放弃", () => {
    const goal = { id: "original", objective: "验收", status: "active", tokensUsed: 70, createdAt: 10, updatedAt: 20, timeUsedSeconds: 4 };
    const raw = [
      { type: "message", message: { role: "user", content: "核对清单" } },
      { type: "mode_change", mode: "goal", data: { goal } },
      { type: "message", message: { role: "assistant", content: "核对第一项" } },
      { type: "mode_change", mode: "plan", data: { planFilePath: "local://PLAN.md" } },
      { type: "message", message: { role: "assistant", content: "制定计划" } },
      { type: "mode_change", mode: "none" },
      { type: "mode_change", mode: "goal", data: { ...goal, id: "flat" } },
      { type: "mode_change", mode: "none" },
      { type: "mode_change", mode: "goal", data: { goal: { ...goal, id: "missing", timeUsedSeconds: undefined } } },
    ].map(row => JSON.stringify(row)).join("\n");
    const tail = projectTranscript(raw, 1).at(-1)!;
    expect(tail.goal?.status).toBe("inactive");
    expect(tail.goal?.history?.map(item => [item.id, item.status, item.turns])).toEqual([
      ["missing", "history", 0], ["flat", "history", 0], ["original", "history", 1],
    ]);
    expect(tail.plan).toBeUndefined();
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
