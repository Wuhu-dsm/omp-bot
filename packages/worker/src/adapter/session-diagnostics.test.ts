/** 只读能力诊断、作业列表/详情/取消校验与条件休眠判定（session-diagnostics）单测。 */
import { describe, expect, it } from "bun:test";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { AsyncJobManager } from "@oh-my-pi/pi-coding-agent/async/job-manager";
import { DESKTOP_POLICY_VERSION } from "@omp-bot/protocol";
import { IMAGE_TOOL_NAME } from "./image-generation.ts";
import {
  cancelSessionJob, evaluateSleepIfIdle, inspectSessionJob, listSessionJobs, readCapabilitiesSnapshot, readJobsSummary,
} from "./session-diagnostics.ts";

describe("readCapabilitiesSnapshot 能力快照投影", () => {
  it("未初始化返回空快照；就绪时完整分类顶层、挂载、Eval 桥、内部辅助与扩展", () => {
    const uninit = readCapabilitiesSnapshot(null, null, "19.7.1");
    expect(uninit).toMatchObject({
      status: "uninitialized",
      policyVersion: DESKTOP_POLICY_VERSION,
      ompVersion: "19.7.1",
      capabilities: [],
    });

    const session = {
      sessionId: "sess-cap",
      model: { provider: "openai", id: "gpt-5" },
      getAllToolInfos: () => [
        { name: "read", sourceInfo: { source: "builtin" } },
        { name: "bash", sourceInfo: { source: "builtin" } },
        { name: "task", sourceInfo: { source: "builtin" } },
        { name: "eval", sourceInfo: { source: "builtin" } },
        { name: "hidden_tool", sourceInfo: { source: "builtin" } },
        { name: IMAGE_TOOL_NAME, sourceInfo: { source: "extension" } },
      ],
      getActiveToolNames: () => ["read", "task", "eval", IMAGE_TOOL_NAME],
      getMountedToolCommandNames: () => ["bash"],
      getEvalBridgeToolNames: () => ["read", IMAGE_TOOL_NAME],
      getAdvertisedEvalToolNames: () => ["read"],
      getEvalPreludes: () => [{ name: "archive" }, { name: "computer" }],
      getAdvertisedEvalPreludes: () => [{ name: "archive" }],
    } as unknown as AgentSession;

    const snap = readCapabilitiesSnapshot(session, "si-1", "19.7.1");
    expect(snap.status).toBe("ready");
    expect(snap.provider).toBe("openai");
    expect(snap.modelId).toBe("gpt-5");
    expect(snap.capabilities).toContainEqual({ name: "bash", source: "builtin", surface: "bash_mounted", enabled: true, advertised: "advertised" });
    expect(snap.capabilities).toContainEqual({ name: "hidden_tool", source: "builtin", surface: "top_level", enabled: false, advertised: "hidden" });
    expect(snap.capabilities).toContainEqual({ name: IMAGE_TOOL_NAME, source: "explicit", surface: "eval_bridge", enabled: true, advertised: "hidden" });
    expect(snap.capabilities).toContainEqual({ name: "agent", source: "builtin", surface: "internal_helper", enabled: true, advertised: "unknown" });
    expect(snap.capabilities).toContainEqual({ name: "workpool", source: "builtin", surface: "internal_helper", enabled: true, advertised: "unknown" });
    expect(snap.capabilities).toContainEqual({ name: "archive", source: "builtin", surface: "eval_prelude", enabled: true, advertised: "advertised" });
    expect(snap.capabilities).toContainEqual({ name: "computer", source: "builtin", surface: "eval_prelude", enabled: true, advertised: "hidden" });
  });
});

describe("作业列表、详情检查与单项取消边界", () => {
  it("按实例/所有者/代次严格校验引用，区分 expired 与 not_found，截断超长输出并脱敏", async () => {
    const manager = new AsyncJobManager({ backgroundLifecycle: "externalHost", retentionMs: 0 });
    const owner = "agent-root";
    const hold = Promise.withResolvers<string>();
    const short = Promise.withResolvers<string>();
    let longOutput = "A".repeat(20_000) + " api_key=secret-tail";

    try {
      const runningId = manager.register("bash", "长命令 api_key=secret-label", () => hold.promise, { ownerId: owner, holdsRun: true });
      const expiredId = manager.register("bash", "短命令", () => short.promise, { ownerId: owner, holdsRun: false });

      const makeSession = () => ({
        sessionId: owner,
        getAgentId: () => owner,
        asyncJobManager: manager,
        getAsyncJobTree: ({ recentLimit }: { recentLimit?: number }) => {
          const all = manager.getAllJobs();
          const running = all.filter(j => j.status === "running");
          const recent = all.filter(j => j.status !== "running").slice(0, recentLimit ?? 10);
          return { running, recent };
        },
        inspectAsyncJob: (id: string) => {
          const job = manager.getJob(id);
          if (!job) return undefined;
          return {
            command: "echo api_key=secret-cmd",
            cwd: "/ws/demo",
            pids: [1234],
            output: longOutput,
            exitCode: job.status === "running" ? undefined : 0,
            artifactId: "art-1",
            streams: [{ id: "st-1", kind: "pipe", producer: "cmd1 api_key=s1", consumer: "cmd2" }],
          };
        },
        cancelAsyncJob: (id: string) => manager.cancel(id, { ownerId: owner }),
      }) as unknown as AgentSession;

      const session = makeSession();
      expect(listSessionJobs(null, null).status).toBe("uninitialized");
      expect(await inspectSessionJob(null, null, { ref: { sessionInstanceId: "si", ownerId: owner, jobId: "x", generation: 1 } }))
        .toEqual({ status: "uninitialized" });
      expect(cancelSessionJob(null, null, { ref: { sessionInstanceId: "si", ownerId: owner, jobId: "x", generation: 1 } }))
        .toEqual({ outcome: "uninitialized" });

      // 1) listSessionJobs 签发引用并脱敏 label
      const listed = listSessionJobs(session, "si-1", { recentLimit: 5 });
      expect(listed.status).toBe("ready");
      expect(listed.running).toHaveLength(2);
      const runningItem = listed.running.find(i => i.ref.jobId === runningId)!;
      const expiredItem = listed.running.find(i => i.ref.jobId === expiredId)!;
      expect(runningItem.label).toContain("api_key=[REDACTED]");
      expect(runningItem.label).not.toContain("secret-label");

      // 2) inspectSessionJob：跨实例、跨所有者、错误代次均返回 not_found
      expect((await inspectSessionJob(session, "si-1", { ref: { ...runningItem.ref, sessionInstanceId: "si-other" } })).status).toBe("not_found");
      expect((await inspectSessionJob(session, "si-1", { ref: { ...runningItem.ref, ownerId: "other-owner" } })).status).toBe("not_found");
      expect((await inspectSessionJob(session, "si-1", { ref: { ...runningItem.ref, generation: runningItem.ref.generation + 9 } })).status).toBe("not_found");

      // 合法检查：超 16KB 输出截断、命令与流标签脱敏
      const inspected = await inspectSessionJob(session, "si-1", { ref: runningItem.ref });
      expect(inspected.status).toBe("ok");
      if (inspected.status === "ok") {
        expect(inspected.outputTruncated).toBe(true);
        expect(inspected.outputTail?.length).toBeLessThanOrEqual(16_384);
        expect(inspected.outputTail).not.toContain("secret-tail");
        expect(inspected.commandSummary).toBe("echo api_key=[REDACTED]");
        expect(inspected.outputSources).toEqual([
          { kind: "artifact", id: "art-1" },
          { kind: "stream", id: "st-1", label: "cmd1 api_key=[REDACTED] | cmd2" },
        ]);
      }

      // 3) 短作业结束并因 retentionMs=0 淘汰：已签发引用报 expired，未签发代次报 not_found
      short.resolve("done");
      await manager.getJob(expiredId)?.promise;
      expect((await inspectSessionJob(session, "si-1", { ref: expiredItem.ref })).status).toBe("expired");
      expect((await inspectSessionJob(session, "si-1", { ref: { ...expiredItem.ref, generation: 999 } })).status).toBe("not_found");

      // 4) cancelSessionJob：越界所有者拒绝，合法所有者受理，再次取消返回 already_settled
      expect(cancelSessionJob(session, "si-1", { ref: { ...runningItem.ref, ownerId: "other" } }).outcome).toBe("not_found");
      expect(cancelSessionJob(session, "si-1", { ref: runningItem.ref }).outcome).toBe("cancel_requested");
      expect(cancelSessionJob(session, "si-1", { ref: runningItem.ref }).outcome).toBe("already_settled");
    } finally {
      hold.resolve("");
      short.resolve("");
      await manager.waitForAll();
      await manager.dispose();
    }
  });
});

describe("evaluateSleepIfIdle 条件休眠全组合判定", () => {
  it("无会话或全空闲放行 sleeping，任一忙态或未知态返回完整原因集合", () => {
    expect(readJobsSummary(null)).toEqual({ known: false, running: 0, pendingDelivery: 0 });
    expect(evaluateSleepIfIdle(null, false)).toMatchObject({ outcome: "sleeping" });

    // 全部忙态与未知态同时出现时逐一上报
    const busySession = {
      isAdvisorEnabled: () => false,
      isStreaming: true,
      isRunActive: true,
      asyncJobManager: undefined,
    } as unknown as AgentSession;
    const unknownRes = evaluateSleepIfIdle(busySession, false, { known: false, starting: 1, heldLeases: 2 });
    expect(unknownRes.outcome).toBe("busy");
    if (unknownRes.outcome === "busy") {
      expect(unknownRes.reasons).toEqual([
        "streaming", "jobs_unknown", "services_unknown", "services_starting", "services_held",
      ]);
    }

    // 存在运行中作业与在途交付
    const jobsSession = {
      isAdvisorEnabled: () => false,
      isStreaming: false,
      isRunActive: false,
      asyncJobManager: {
        getRunningJobs: () => [{ id: "j1" }],
        getDeliveryState: () => ({ queued: 2, pendingJobIds: ["j1", "j2"] }),
      },
    } as unknown as AgentSession;
    const jobsRes = evaluateSleepIfIdle(jobsSession, false, { known: true, starting: 0, heldLeases: 0 });
    expect(jobsRes.outcome).toBe("busy");
    if (jobsRes.outcome === "busy") {
      expect(jobsRes.reasons).toEqual(["running_jobs", "pending_delivery"]);
    }

    // 全部就绪空闲放行休眠
    const idleSession = {
      isAdvisorEnabled: () => false,
      isStreaming: false,
      isRunActive: false,
      asyncJobManager: {
        getRunningJobs: () => [],
        getDeliveryState: () => ({ queued: 0, pendingJobIds: [] }),
      },
    } as unknown as AgentSession;
    expect(evaluateSleepIfIdle(idleSession, false, { known: true, starting: 0, heldLeases: 0 })).toMatchObject({
      outcome: "sleeping",
    });
  });
});
