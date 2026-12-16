import { describe, expect, it } from "bun:test";
import {
  DESKTOP_JOB,
  DESKTOP_POLICY_VERSION,
  FrameDecoder,
  M1_WORKER_CAPABILITIES,
  M2_S15_REQUIRED_CAPABILITIES,
  PROTOCOL_VERSION,
  encodeFrame,
  type EventBody,
  type RequestBody,
  type ResultBody,
  type RuntimeSleepIfIdleResult,
  type SessionCapabilitiesSnapshot,
  type SessionCancelJobResult,
  type SessionJobInspectionResult,
  type SessionJobsListResult,
  type SessionStateSnapshot,
} from "../index.ts";

describe("M2-S1.5 冻结协议契约编解码", () => {
  it("应包含完整的 M2-S1.5 必需命令能力集与自定义条目类型", () => {
    expect(PROTOCOL_VERSION).toBe(1);
    expect(DESKTOP_POLICY_VERSION).toBe("m2-s1.5.v1");
    expect(DESKTOP_JOB).toBe("omp-bot.job.v1");
    for (const cmd of M1_WORKER_CAPABILITIES) {
      expect(M2_S15_REQUIRED_CAPABILITIES).toContain(cmd);
    }
    expect(M2_S15_REQUIRED_CAPABILITIES).toContain("session.get_capabilities");
    expect(M2_S15_REQUIRED_CAPABILITIES).toContain("session.list_jobs");
    expect(M2_S15_REQUIRED_CAPABILITIES).toContain("session.inspect_job");
    expect(M2_S15_REQUIRED_CAPABILITIES).toContain("session.cancel_job");
    expect(M2_S15_REQUIRED_CAPABILITIES).toContain("runtime.sleep_if_idle");
  });

  it("应无损编解码能力诊断、作业列表/详情/取消、条件休眠及摘要变更事件帧", () => {
    const decoder = new FrameDecoder();
    const samples: Array<{ kind: "request" | "result" | "event"; body: unknown }> = [
      {
        kind: "request",
        body: { command: "session.get_capabilities" } satisfies RequestBody,
      },
      {
        kind: "result",
        body: {
          ok: true,
          command: "session.get_capabilities",
          data: {
            status: "ready",
            sessionId: "sess-1",
            sessionInstanceId: "si-1",
            policyVersion: DESKTOP_POLICY_VERSION,
            ompVersion: "19.6.1",
            provider: "localtest",
            modelId: "offline-chat",
            capabilities: [
              { name: "read", source: "builtin", surface: "top_level", enabled: true, advertised: "advertised" },
              { name: "wait", source: "builtin", surface: "top_level", enabled: true, advertised: "advertised" },
              { name: "task", source: "builtin", surface: "top_level", enabled: false, advertised: "hidden", reason: "policy_denied" },
            ],
            denials: [{ name: "task", surface: "top_level", reason: "policy_denied", detail: "M2-S1.5 暂不开放子代理" }],
          } satisfies SessionCapabilitiesSnapshot,
        } satisfies ResultBody<SessionCapabilitiesSnapshot>,
      },
      {
        kind: "result",
        body: {
          ok: true,
          command: "session.list_jobs",
          data: {
            status: "ready",
            sessionInstanceId: "si-1",
            running: [
              {
                ref: { sessionInstanceId: "si-1", ownerId: "sess-1", jobId: "job-1", generation: 1 },
                type: "bash",
                origin: "shellChild",
                status: "running",
                queued: false,
                label: "bun test",
                startedAt: 1_700_000_000_000,
                holdsRun: true,
                pendingDelivery: false,
                resultConsumed: false,
                deadlineAt: 1_700_000_060_000,
              },
            ],
            recent: [],
            summary: { known: true, running: 1, pendingDelivery: 0 },
          } satisfies SessionJobsListResult,
        } satisfies ResultBody<SessionJobsListResult>,
      },
      {
        kind: "result",
        body: {
          ok: true,
          command: "session.inspect_job",
          data: {
            status: "ok",
            ref: { sessionInstanceId: "si-1", ownerId: "sess-1", jobId: "job-1", generation: 1 },
            commandSummary: "bun test",
            pids: [12345],
            outputTail: "pass 1",
            outputTruncated: false,
            outputSources: [{ kind: "stream", id: "0", label: "stdout" }],
          } satisfies SessionJobInspectionResult,
        } satisfies ResultBody<SessionJobInspectionResult>,
      },
      {
        kind: "result",
        body: {
          ok: true,
          command: "session.cancel_job",
          data: {
            outcome: "cancel_requested",
            ref: { sessionInstanceId: "si-1", ownerId: "sess-1", jobId: "job-1", generation: 1 },
            status: "cancelled",
          } satisfies SessionCancelJobResult,
        } satisfies ResultBody<SessionCancelJobResult>,
      },
      {
        kind: "result",
        body: {
          ok: true,
          command: "runtime.sleep_if_idle",
          data: {
            outcome: "busy",
            reasons: ["running_jobs", "services_held"],
            jobs: { known: true, running: 1, pendingDelivery: 0 },
            services: { known: true, starting: 0, heldLeases: 1 },
          } satisfies RuntimeSleepIfIdleResult,
        } satisfies ResultBody<RuntimeSleepIfIdleResult>,
      },
      {
        kind: "event",
        body: {
          type: "jobs_changed",
          jobs: { known: true, running: 0, pendingDelivery: 1 },
        } satisfies EventBody,
      },
      {
        kind: "event",
        body: {
          type: "services_changed",
          services: { known: true, starting: 0, heldLeases: 1 },
        } satisfies EventBody,
      },
      {
        kind: "result",
        body: {
          ok: true,
          command: "session.get_state",
          data: {
            initialized: true,
            sessionId: "sess-1",
            sessionInstanceId: "si-1",
            sessionFile: null,
            provider: "localtest",
            modelId: "offline-chat",
            isStreaming: false,
            eventCount: 2,
            jobs: { known: true, running: 0, pendingDelivery: 0 },
            services: { known: true, starting: 0, heldLeases: 0 },
          } satisfies SessionStateSnapshot,
        } satisfies ResultBody<SessionStateSnapshot>,
      },
    ];

    for (const [idx, sample] of samples.entries()) {
      const encoded = encodeFrame(
        { kind: sample.kind, requestId: `r-${idx}`, runtimeEpoch: 1, seq: idx + 1, timestamp: 1_700_000_000_000 + idx },
        sample.body,
      );
      const decoded = decoder.push(encoded);
      expect(decoded).toHaveLength(1);
      expect(decoded[0]?.header.kind).toBe(sample.kind);
      expect(decoded[0]?.body).toEqual(sample.body);
    }
  });
});
