/** JobHistory 作业归属/跨轮派生/终态补写与 passive-job-delivery 作用域隔离单测。 */
import { describe, expect, it } from "bun:test";
import { SessionManager, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import { AsyncJobManager, CLOSED_ASYNC_DELIVERY } from "@oh-my-pi/pi-coding-agent/async/job-manager";
import type { YieldQueue } from "@oh-my-pi/pi-coding-agent/session/yield-queue";
import { DESKTOP_JOB, DESKTOP_SUBAGENT, DESKTOP_TURN_DIFF, type RecordedJobOutcome } from "@omp-bot/protocol";
import { agentSnapshot, JobHistory, jobCalls } from "./job-history.ts";
import { scopePassiveJobDelivery } from "./passive-job-delivery.ts";

describe("JobHistory 作业证据账本与跨轮归属", () => {
  it("追踪本轮/前轮归属、父子作业调用身份继承、结算快照、晚到终态回调与子代理只读化", async () => {
    const manager = new AsyncJobManager({ backgroundLifecycle: "externalHost" });
    const sessionManager = SessionManager.inMemory(process.cwd());
    const session = {
      sessionId: "sess-jh",
      sessionManager,
      asyncJobManager: manager,
      inspectAsyncJob: () => ({ artifactId: "art-9", exitCode: 0, streams: [{ id: "s-1" }] }),
    } as unknown as AgentSession;

    const history = new JobHistory(session);
    const settledTurns: (string | undefined)[] = [];
    history.setOnJobSettled(turnId => settledTurns.push(turnId));

    const parentHold = Promise.withResolvers<string>();
    const childHold = Promise.withResolvers<string>();
    try {
      // 第 1 轮开始并落盘用户锚点
      history.begin(true);
      history.bindTurnId("turn-1");
      const anchor1 = sessionManager.appendMessage({ role: "user", content: "启动构建", timestamp: 100 });

      const parentId = manager.register("bash", "父构建 api_key=leak-parent", () => parentHold.promise, { ownerId: "root", holdsRun: true });
      const parentJob = manager.getJob(parentId)!;
      history.register(parentJob);
      expect(history.owns(parentJob)).toBe(true);

      // 派生子作业先于 associate 登记，后通过父 associate 补绑 toolCallId
      const childId = manager.register("bash", "子进程", () => childHold.promise, { ownerId: "root", holdsRun: false });
      const childJob = manager.getJob(childId)!;
      history.register(childJob, parentJob);
      history.associate(parentJob, "call-bash-1");

      expect(jobCalls.get(parentJob)).toBe("call-bash-1");
      expect(jobCalls.get(childJob)).toBe("call-bash-1");

      // 结算第 1 轮：返回两项作业快照且 label 已脱敏
      const settled = history.settle();
      expect(settled).toHaveLength(2);
      expect(settled?.[0]?.anchorId).toBe(anchor1);
      expect(settled?.[0]?.label).toContain("api_key=[REDACTED]");
      expect(settled?.[0]?.toolCallId).toBe("call-bash-1");

      // 开启第 2 轮：第 1 轮的父子作业不再属于第 2 轮
      history.begin(true);
      history.bindTurnId("turn-2");
      expect(history.owns(parentJob)).toBe(false);
      expect(history.owns(childJob)).toBe(false);

      // 第 1 轮父作业在第 2 轮期间晚到结束：仍触发原 turnId 回调并写入终态证据
      parentHold.resolve("ok");
      await parentJob.promise;
      await Promise.resolve();
      expect(settledTurns).toContain("turn-1");

      // appendSubagent 剥离 canControl 操作权；appendTurnDiff 写入自定义条目
      const subEvent = { kind: "status", agentId: "a1", turnId: "turn-1", at: 200, canControl: true } as never;
      expect(agentSnapshot(subEvent)).not.toHaveProperty("canControl");
      history.appendSubagent(subEvent);
      history.appendTurnDiff({ turnId: "turn-1", anchorId: anchor1, files: [], added: 0, deleted: 0 } as never);

      await history.close();
      expect(history.writing).toBe(false);

      const branch = sessionManager.getBranchView();
      const jobEntries = branch.filter(e => e.type === "custom" && e.customType === DESKTOP_JOB) as Array<{ data: RecordedJobOutcome }>;
      expect(jobEntries.some(e => e.data.jobId === parentId && e.data.status === "completed" && e.data.exitCode === 0)).toBe(true);
      expect(branch.some(e => e.type === "custom" && e.customType === DESKTOP_SUBAGENT)).toBe(true);
      expect(branch.some(e => e.type === "custom" && e.customType === DESKTOP_TURN_DIFF)).toBe(true);
    } finally {
      parentHold.resolve("");
      childHold.resolve("");
      await manager.waitForAll();
      await manager.dispose();
    }
  });
});

describe("scopePassiveJobDelivery 被动作业轮次隔离", () => {
  it("拦截跨轮 shellChild 的通知和回执，放行当前轮作业与普通类型，解绑后恢复原队列", async () => {
    const manager = new AsyncJobManager({ backgroundLifecycle: "externalHost" });
    const sessionManager = SessionManager.inMemory(process.cwd());
    const session = { sessionId: "sess-passive", sessionManager, asyncJobManager: manager } as unknown as AgentSession;
    const history = new JobHistory(session);

    const enqueued: string[] = [];
    const receipted: string[] = [];
    const queue = {
      enqueue(kind: string) { enqueued.push(kind); },
      async enqueueWithReceipt(kind: string) { receipted.push(kind); },
    } as unknown as YieldQueue;

    const detach = scopePassiveJobDelivery(queue, manager, history);
    const hold1 = Promise.withResolvers<string>();
    const hold2 = Promise.withResolvers<string>();
    try {
      // 第 1 轮登记 shellChild
      history.begin(false);
      const oldId = manager.register("bash", "旧轮子进程", () => hold1.promise, { ownerId: "root", origin: "shellChild", holdsRun: false });
      const oldJob = manager.getJob(oldId)!;
      history.register(oldJob);

      // 切到第 2 轮登记新 shellChild
      history.begin(false);
      const curId = manager.register("bash", "当前轮子进程", () => hold2.promise, { ownerId: "root", origin: "shellChild", holdsRun: false });
      const curJob = manager.getJob(curId)!;
      history.register(curJob);

      // 旧轮 shellChild 的被动通知静默丢弃，被动回执以 CLOSED_ASYNC_DELIVERY 拒收
      queue.enqueue("passive-job-notify", { id: oldId, generation: oldJob.generation } as never);
      expect(enqueued).toEqual([]);
      await expect(queue.enqueueWithReceipt("passive-job-result", { job: oldJob } as never))
        .rejects.toThrow(CLOSED_ASYNC_DELIVERY);
      expect(receipted).toEqual([]);

      // 当前轮 shellChild 正常放行
      queue.enqueue("passive-job-notify", { id: curId, generation: curJob.generation } as never);
      await queue.enqueueWithReceipt("passive-job-result", { job: curJob } as never);
      expect(enqueued).toEqual(["passive-job-notify"]);
      expect(receipted).toEqual(["passive-job-result"]);

      // 解绑后恢复原队列行为
      detach();
      queue.enqueue("passive-job-notify", { id: oldId, generation: oldJob.generation } as never);
      expect(enqueued).toHaveLength(2);
    } finally {
      detach();
      await history.close();
      hold1.resolve("");
      hold2.resolve("");
      await manager.waitForAll();
      await manager.dispose();
    }
  });
});
