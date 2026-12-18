import { expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AgentSession, SessionManager } from "@oh-my-pi/pi-coding-agent";
import { AsyncJobManager } from "@oh-my-pi/pi-coding-agent/async/job-manager";
import { shellJobController, type ShellJobLaunch } from "@oh-my-pi/pi-coding-agent/exec/shell-job-controller";
import { AgentRegistry } from "@oh-my-pi/pi-coding-agent/registry/agent-registry";
import { asyncJobTree } from "@oh-my-pi/pi-coding-agent/session/async-job-views";
import { YieldQueue } from "@oh-my-pi/pi-coding-agent/session/yield-queue";
import { Process, Shell } from "@oh-my-pi/pi-natives";
import { bindNativeJobs } from "./native-jobs.ts";
import { SessionRuntime } from "./session-runtime.ts";

it("关闭正式会话终止实际后代 Shell，但不影响已转到其他根的作业", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "omp-job-close-"));
  const manager = new AsyncJobManager({ backgroundLifecycle: "externalHost" });
  const root = `close-${crypto.randomUUID()}`;
  const foreign = `${root}-other`;
  const registry = AgentRegistry.global();
  const children = ["contained", "outgoing"].map(name => registry.register({
    id: `${root}.${name}`, displayName: name, parentId: root, kind: "sub", session: null, sessionFile: null,
  }));
  const session = {
    sessionId: root, getAgentId: () => root, getAsyncJobTree: options => asyncJobTree(manager, root, options),
    sessionManager: SessionManager.inMemory(cwd), asyncJobManager: manager, setClientBridge() {},
    yieldQueue: new YieldQueue({ isStreaming: () => false, injectIdle: async () => {}, scheduleIdleFlush: () => {} }),
  } satisfies Pick<AgentSession, "sessionId" | "getAgentId" | "getAsyncJobTree" | "sessionManager" |
    "asyncJobManager" | "setClientBridge" | "yieldQueue"> as unknown as AgentSession;
  bindNativeJobs(session);
  const runtime = new SessionRuntime(session, () => {});
  const controller = shellJobController(manager);
  const shell = new Shell();
  async function launch(ownerId: string) {
    const input: ShellJobLaunch = {
      manager, ownerId, sessionId: root, toolCallId: crypto.randomUUID(), cwd, startedAt: Date.now(),
      timeout: { kind: "omitted" }, strictScope: false, lifecycle: "externalHost",
    };
    const admission = controller.admit(shell, input);
    const executable = JSON.stringify(process.execPath.replaceAll("\\", "/"));
    const result = await shell.run({ command: `${executable} -e 'await Bun.sleep(20000)' &`, cwd, observeJobs: true, jobLimit: admission.jobLimit });
    const [job] = controller.publish(shell, result.jobs, input, admission);
    if (!job?.pid) throw new Error("未登记真实 Shell 进程");
    return { id: job.id, pid: job.pid };
  }
  try {
    const contained = await launch(children[0]!.id);
    const newlyCancelled = await launch(children[0]!.id);
    const outgoing = await launch(children[1]!.id);
    expect(manager.transferJobs(children[1]!.id, foreign)).toMatchObject([{ id: outgoing.id }]);
    expect(shell.heldProcesses().map(proc => proc.pid))
      .toEqual(expect.arrayContaining([contained.pid, newlyCancelled.pid, outgoing.pid]));
    const processRefs = [contained, newlyCancelled, outgoing].map(job => Process.fromPid(job.pid));

    // 原生 cancel 先改逻辑状态；关闭必须继续等待已不在 running 列表里的真实进程。
    expect(manager.cancel(contained.id, { ownerId: children[0]!.id })).toBe(true);
    expect(manager.getJob(contained.id)?.status).toBe("cancelled");
    expect(manager.getJob(contained.id)?.endTime).toBeUndefined();
    await runtime.close();
    for (const job of [contained, newlyCancelled]) {
      expect(manager.getJob(job.id)).toMatchObject({ status: "cancelled", endTime: expect.any(Number) });
      expect(shell.heldProcesses().some(proc => proc.pid === job.pid)).toBe(false);
    }
    expect(manager.getJob(outgoing.id)).toMatchObject({ status: "running", ownerId: foreign });
    expect(shell.heldProcesses().some(proc => proc.pid === outgoing.pid)).toBe(true);
    expect(await Promise.all(processRefs.map(proc => proc?.waitForExit({ timeoutMs: 0 }))))
      .toEqual([true, true, false]);
  } finally {
    await Promise.all([...children.map(ref => ref.id), foreign].map(ownerId => controller.terminate({ ownerId })));
    await manager.dispose();
    for (const child of children) registry.unregister(child.id, child);
    await rm(cwd, { recursive: true, force: true });
  }
}, 5000);
