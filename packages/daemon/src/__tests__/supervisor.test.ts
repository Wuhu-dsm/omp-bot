import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  ManagedSession,
  ManagedUp,
  SessionLeaseHeader,
  WorkerLifecycleSnapshot,
} from "@omp-bot/contracts";
import { afterEach, expect, it, vi } from "vitest";
import type { DownBody, SupervisorOptions } from "../supervisor.js";
import { isConfirmedDead, Supervisor } from "../supervisor.js";

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  try {
    await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  } finally {
    vi.unstubAllEnvs();
  }
});

function fixture(overrides?: Partial<SupervisorOptions>) {
  const root = resolve("attachments/.tmp");
  mkdirSync(root, { recursive: true });
  const sandbox = mkdtempSync(join(root, "supervisor-"));
  for (const key of [
    "HOME",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "TEMP",
    "TMP",
    "TMPDIR",
    "OMP_DAEMON_DIR",
  ]) {
    vi.stubEnv(key, sandbox);
  }
  const writers = new Map<string, { leaseEpoch: number; writerPid: number | null }>();
  const trace: string[] = [];
  const states: WorkerLifecycleSnapshot[] = [];
  const heads: SessionLeaseHeader[] = [];
  const frames: ManagedUp[] = [];
  const options: SupervisorOptions = {
    bun: process.execPath,
    entry: fileURLToPath(new URL("./fixtures/supervised-worker.mjs", import.meta.url)),
    lockDir: join(sandbox, "locks"),
    writer: (id) => writers.get(id) ?? { leaseEpoch: 0, writerPid: null },
    begin: (lease, pid) => {
      trace.push(`begin:${lease.sessionId}`);
      writers.set(lease.sessionId, { leaseEpoch: lease.leaseEpoch, writerPid: pid });
    },
    end: (lease) => {
      const writer = writers.get(lease.sessionId);
      trace.push(
        `end:${lease.sessionId}:${writer?.writerPid != null && isConfirmedDead(writer.writerPid)}`,
      );
      writers.set(lease.sessionId, { leaseEpoch: lease.leaseEpoch, writerPid: null });
    },
    onFrame: (value) => {
      frames.push(value);
      trace.push(`frame:${value.type}`);
    },
    onLost: (lease) => trace.push(`lost:${lease.sessionId}`),
    onState: (_id, state) => states.push(state),
    watermark: (header) => heads.push(header),
    ...overrides,
  };
  const supervisor = new Supervisor(options);
  cleanups.push(async () => {
    await supervisor.close();
    rmSync(sandbox, { recursive: true, force: true });
  });
  const session = (sessionId = "session", modelId: string | null = null): ManagedSession => {
    const cwd = join(sandbox, sessionId);
    mkdirSync(cwd, { recursive: true });
    return {
      sessionId,
      modelId,
      cwd,
      agentDir: join(sandbox, "agent"),
      guiRoot: join(sandbox, "gui"),
      artifactDir: join(sandbox, "artifacts", sessionId),
      sessionFile: null,
    };
  };
  return { supervisor, options, session, writers, trace, states, heads, frames };
}

function prompt(text: string): DownBody {
  return {
    type: "session_command",
    operationId: `operation-${text}`,
    clientRequestId: `request-${text}`,
    operationKind: { type: "send_prompt", hasSideEffect: true },
    targetSummary: "测试提示",
    command: { type: "send_prompt", text },
  };
}

it("独立纪元在实际强杀并确认退出后重授；存活遗留 PID 不授写权", async () => {
  const { supervisor, session, writers, trace, states } = fixture({ maxActiveWorkers: 1 });
  for (const key of [
    "BUN_OPTIONS",
    "NODE_OPTIONS",
    "NODE_PATH",
    "OMP_PROFILE",
    "PI_PROFILE",
    "PI_CONFIG_DIR",
    "PI_NATIVES_DIR",
    "PI_CODING_AGENT_DIR",
  ])
    vi.stubEnv(key, "must-not-be-inherited");
  const firstRun = supervisor.acquire(session());
  expect(await supervisor.acquire(session())).toEqual(await firstRun);
  const first = await firstRun;
  expect(trace.slice(0, 2)).toEqual(["begin:session", "frame:ready"]);

  const pid = writers.get("session")?.writerPid;
  if (pid == null) throw new Error("受管进程未启动");
  writers.set("legacy", { leaseEpoch: 4, writerPid: pid });
  await expect(supervisor.acquire(session("legacy"))).rejects.toMatchObject({
    code: "session_readonly_quarantined",
  });
  expect(supervisor.snapshot("legacy")).toMatchObject({
    isolationState: "readonly_quarantined",
    exitConfirmed: false,
  });
  expect(isConfirmedDead(pid)).toBe(false);

  supervisor.send(first, prompt("hold"));
  await vi.waitFor(() => expect(supervisor.snapshot("session").pinReasons).toContain("streaming"));
  supervisor.drain("session");
  expect(supervisor.snapshot("session")).toMatchObject({
    state: "hot",
    exitConfirmed: false,
    lockReleased: false,
  });
  await expect(supervisor.acquire(session("other"))).rejects.toMatchObject({
    code: "lease_conflict",
    retryable: true,
  });
  expect(supervisor.current("session")).toEqual(first);

  process.kill(pid, "SIGKILL");
  await vi.waitFor(() => expect(supervisor.snapshot("session").state).toBe("cold"));
  expect(trace.slice(-2)).toEqual(["lost:session", "end:session:true"]);
  expect(states.some((value) => value.state === "draining" && !value.lockReleased)).toBe(true);
  expect(isConfirmedDead(pid)).toBe(true);
  const second = await supervisor.acquire(session());
  expect(second).toMatchObject({ leaseEpoch: first.leaseEpoch + 1 });
  expect(second.workerInstanceId).not.toBe(first.workerInstanceId);
  expect(() => supervisor.send(first, prompt("stale"))).toThrow();
  supervisor.drain("session");
  await vi.waitFor(() => expect(supervisor.snapshot("session").state).toBe("cold"));
  expect(await supervisor.acquire(session("legacy"))).toMatchObject({ leaseEpoch: 5 });
});

it("实际仍存活的失联写者占用槽位，也不会因断管而被重授", async () => {
  const { supervisor, session, trace, writers } = fixture({ maxActiveWorkers: 1 });
  const lease = await supervisor.acquire(session());
  const pid = writers.get("session")?.writerPid;
  if (pid == null) throw new Error("受管进程未启动");
  supervisor.send(lease, prompt("hold-open"));
  await vi.waitFor(() => expect(trace).toContain("lost:session"));
  expect(isConfirmedDead(pid)).toBe(false);
  expect(supervisor.snapshot("session")).toMatchObject({
    state: "draining",
    isolationState: "readonly_quarantined",
    exitConfirmed: false,
    lockReleased: false,
  });
  expect(supervisor.size).toBe(1);
  expect(supervisor.current("session")).toBeUndefined();
  await expect(supervisor.acquire(session())).rejects.toMatchObject({
    code: "session_readonly_quarantined",
  });
  await expect(supervisor.acquire(session("other"))).rejects.toMatchObject({
    code: "lease_conflict",
    retryable: true,
  });
  process.kill(pid, "SIGKILL");
  await vi.waitFor(() => expect(supervisor.snapshot("session").state).toBe("cold"));
  expect(trace.at(-1)).toBe("end:session:true");
});

it("失联后只向上层交付原派发操作的连续迟到证据，再结束租约", async () => {
  const { supervisor, session, trace, heads, frames } = fixture();
  const lease = await supervisor.acquire(session());
  supervisor.send(lease, prompt("late"));
  await vi.waitFor(() => expect(supervisor.snapshot("session").state).toBe("cold"));
  expect(trace).toEqual([
    "begin:session",
    "frame:ready",
    "lost:session",
    "frame:operation_outcome",
    "end:session:true",
  ]);
  expect(frames.at(-1)).toMatchObject({
    outcome: { operationId: "operation-late", status: "completed" },
  });
  expect(heads.map(({ direction, seq }) => [direction, seq])).toEqual([
    ["daemon_to_worker", 0],
    ["worker_to_daemon", 0],
    ["daemon_to_worker", 1],
    ["worker_to_daemon", 1],
    ["worker_to_daemon", 2],
    ["worker_to_daemon", 3],
  ]);
});

it("业务回调同步失败后先裁决，再交付同一操作的迟到回执", async () => {
  const events: string[] = [];
  const { supervisor, session } = fixture({
    onFrame: (frame) => {
      events.push(frame.type);
      if (frame.type === "schedules_changed") throw new Error("索引提交失败");
    },
    onLost: () => {
      events.push("lost");
    },
  });
  const lease = await supervisor.acquire(session());
  supervisor.send(lease, prompt("callback-failure"));
  await vi.waitFor(() => expect(supervisor.snapshot("session").state).toBe("cold"));
  expect(events).toEqual(["ready", "schedules_changed", "lost", "operation_outcome"]);
});

it("启动前显式只读错误、清理失败均不退回可写冷态", async () => {
  const { supervisor, session, trace } = fixture();
  await expect(supervisor.acquire(session("bad-config", "fixture/reject"))).rejects.toMatchObject({
    code: "incompatible_session_readonly",
    retryable: false,
  });
  await vi.waitFor(() =>
    expect(supervisor.snapshot("bad-config")).toMatchObject({
      state: "draining",
      isolationState: "readonly_quarantined",
      exitConfirmed: true,
      lockReleased: true,
    }),
  );
  expect(trace).toEqual([
    "begin:bad-config",
    "frame:startup_failed",
    "lost:bad-config",
    "end:bad-config:true",
  ]);
  await expect(supervisor.acquire(session("bad-config"))).rejects.toMatchObject({
    code: "session_readonly_quarantined",
  });

  await supervisor.acquire(session("bad-dispose", "fixture/dispose-fails"));
  supervisor.drain("bad-dispose");
  await vi.waitFor(() =>
    expect(supervisor.snapshot("bad-dispose")).toMatchObject({
      state: "draining",
      isolationState: "readonly_quarantined",
      exitConfirmed: true,
      lockReleased: true,
    }),
  );
  expect(supervisor.current("bad-dispose")).toBeUndefined();
  await expect(supervisor.acquire(session("bad-dispose"))).rejects.toMatchObject({
    code: "session_readonly_quarantined",
  });
});

it("已钉住的热写者不应因管道仍可写而无限保留派发资格", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
  try {
    const { supervisor, session, trace } = fixture();
    await supervisor.acquire(session());
    supervisor.pin("session", true);
    vi.advanceTimersByTime(14_000);
    expect(supervisor.current("session")).toBeDefined();
    vi.advanceTimersByTime(2_000);
    expect(supervisor.current("session")).toBeUndefined();
    expect(trace).toContain("lost:session");
    expect(supervisor.snapshot("session").exitConfirmed).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
it("上层钉住优先；解除后回收最旧闲置槽而保留最新热会话", async () => {
  const { supervisor, session } = fixture();
  await supervisor.acquire(session("older"));
  supervisor.pin("older", true);
  await supervisor.acquire(session("newer"));
  supervisor.pin("newer", true);
  supervisor.drain("older");
  expect(supervisor.size).toBe(2);
  expect(supervisor.current("older")).toBeDefined();
  supervisor.pin("older", false);
  supervisor.pin("newer", false);
  await vi.waitFor(() => expect(supervisor.snapshot("older").state).toBe("cold"));
  expect(supervisor.current("newer")).toBeDefined();
});

it("锁占用和收尾补扫异常均阻止新写者", async () => {
  const { supervisor, session, options } = fixture();
  const conflicting = new Supervisor({
    ...options,
    writer: () => ({ leaseEpoch: 0, writerPid: null }),
  });
  try {
    await supervisor.acquire(session());
    await expect(conflicting.acquire(session())).rejects.toMatchObject({
      code: "session_readonly_quarantined",
    });
    expect(conflicting.snapshot("session")).toMatchObject({
      state: "draining",
      isolationState: "readonly_quarantined",
      lockReleased: false,
    });
  } finally {
    await conflicting.close();
  }
  const missing = fixture({ bun: resolve("attachments/.tmp/nonexistent-runtime") });
  await expect(missing.supervisor.acquire(missing.session())).rejects.toMatchObject({
    code: "session_readonly_quarantined",
  });
  await vi.waitFor(() =>
    expect(missing.supervisor.snapshot("session")).toMatchObject({
      state: "draining",
      exitConfirmed: true,
      lockReleased: true,
    }),
  );

  const broken = fixture({
    end: () => {
      throw new Error("补扫未通过");
    },
  });
  await broken.supervisor.acquire(broken.session());
  await broken.supervisor.close();
  expect(broken.supervisor.snapshot("session")).toMatchObject({
    state: "draining",
    isolationState: "readonly_quarantined",
    exitConfirmed: true,
    lockReleased: true,
  });
});
