/** 真实 SDK 重试队列：首次投递故障后，由前台等待或下一次投递之一接管结果。 */
import { expect, it } from "bun:test";
import { Settings } from "@oh-my-pi/pi-coding-agent";
import { AsyncJobManager } from "@oh-my-pi/pi-coding-agent/async/job-manager";
import { WaitTool } from "@oh-my-pi/pi-coding-agent/tools/wait";
import { cfgLaunchEnabled } from "@oh-my-pi/pi-coding-agent/tools/settings";

for (const phase of ["排队中", "回执在途", "已交付"]) {
  it(`首次投递失败，重试${phase}再 wait，前台与自动交付合计只接收一次`, async () => {
    const owner = "retry-owner";
    const settings = Settings.isolated();
    cfgLaunchEnabled.override(settings, false);
    const manager = new AsyncJobManager({ backgroundLifecycle: "externalHost" });
    const wait = new WaitTool({ settings, cwd: import.meta.dir, hasUI: true, getSessionFile: () => null,
      getAgentId: () => owner, getSessionSpawns: () => "", asyncJobManager: manager, backgroundLifecycle: "externalHost" });
    const first = Promise.withResolvers<void>();
    const retry = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const settled = Promise.withResolvers<void>();
    const marker = "RETRY_RESULT_23";
    const delivered: string[] = [];
    let attempts = 0;
    const off = manager.registerDeliverySink(owner, async (id, text) => {
      if (++attempts === 1) {
        throw new Error("模拟首次交付中断");
      }
      retry.resolve();
      if (phase === "回执在途") await gate.promise;
      if (manager.isDeliverySuppressed(id)) return;
      delivered.push(text);
    });
    const detach = manager.onDeliverySettled(() => {
      if (manager.getDeliveryState().nextRetryAt !== undefined) first.resolve();
      if (!manager.hasPendingDeliveries()) settled.resolve();
    });
    try {
      const id = manager.register("bash", "等待重试", async () => marker, { ownerId: owner, holdsRun: true });
      await first.promise;
      expect(manager.getDeliveryState().pendingJobIds).toEqual([id]);
      expect(manager.getDeliveryState().nextRetryAt).toBeGreaterThan(0);
      if (phase !== "排队中") await retry.promise;
      if (phase === "已交付") await settled.promise;
      const result = await wait.execute("wait-retry", {}, AbortSignal.timeout(2000));
      gate.resolve();
      if (manager.hasPendingDeliveries()) await settled.promise;
      const body = JSON.stringify(result.content);
      expect(body.includes(marker)).toBe(phase !== "已交付");
      expect(delivered.filter(text => text.includes(marker))).toHaveLength(phase === "已交付" ? 1 : 0);
      expect(attempts).toBe(phase === "排队中" ? 1 : 2);
      expect(manager.isJobResultConsumed(id)).toBe(true);
      expect(manager.getDeliveryState().queued).toBe(0);
    } finally {
      gate.resolve();
      off();
      detach();
      await manager.dispose();
    }
  });
}
