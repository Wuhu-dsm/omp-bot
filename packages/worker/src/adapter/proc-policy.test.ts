/** 用 SDK 的真实短保留作业验证过期与同名换代，不等待生产保留窗口。 */
import { expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AgentSession, Settings } from "@oh-my-pi/pi-coding-agent";
import { AsyncJobManager } from "@oh-my-pi/pi-coding-agent/async/job-manager";
import { InternalUrlRouter } from "@oh-my-pi/pi-coding-agent/internal-urls/router";
import type { ResolveContext } from "@oh-my-pi/pi-coding-agent/internal-urls/types";
import { cfgLaunchEnabled } from "@oh-my-pi/pi-coding-agent/tools/settings";
import { bindProcPolicy, unbindProcPolicy } from "./proc-policy.ts";
import { findProcStopTarget, stopProcTarget } from "./proc-target.ts";

it("旧作业可读出过期，不会把原批准用于同地址的新代次", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "omp-proc-retention-"));
  const manager = new AsyncJobManager({ backgroundLifecycle: "externalHost", retentionMs: 0 });
  const owner = "proc-retention-owner";
  const settings = Settings.isolated();
  cfgLaunchEnabled.override(settings, false);
  const live = {
    asyncJobManager: manager, settings,
    getAgentId: () => owner,
    cancelAsyncJob: (id: string) => manager.cancel(id, { ownerId: owner }),
    sessionManager: { getCwd: () => cwd },
  };
  const session = live as unknown as AgentSession;
  const context = { session: {
    cwd, settings, asyncJobManager: manager, getAgentId: live.getAgentId, getAgentSession: () => session,
    hasUI: true, getSessionFile: () => null, getSessionSpawns: () => "",
  } satisfies NonNullable<ResolveContext["session"]> };
  const id = "reusable-proc-job";
  const previous = Promise.withResolvers<string>();
  const replacement = Promise.withResolvers<string>();
  try {
    bindProcPolicy(session);
    manager.register("bash", "先前作业", () => previous.promise, { id, ownerId: owner, holdsRun: false });
    const approved = await findProcStopTarget(session, id);
    previous.resolve("原有的真实输出");
    await manager.waitForAll();
    const tombstone = await InternalUrlRouter.instance().resolve(`proc://${id}`, context);
    expect(tombstone.content).toMatch(/expired/);
    expect(tombstone.content).not.toContain("原有的真实输出");
    expect(manager.isJobResultConsumed(id)).toBe(false);
    manager.register("bash", "新作业", () => replacement.promise, { id, ownerId: owner, holdsRun: false });
    await expect(stopProcTarget(session, id, approved, () => true)).rejects.toThrow("实例已变更");
    expect(manager.getJob(id)?.status).toBe("running");
  } finally {
    unbindProcPolicy(session);
    previous.resolve("");
    replacement.resolve("");
    await manager.waitForAll();
    await manager.dispose();
    await rm(cwd, { recursive: true, force: true });
  }
});
