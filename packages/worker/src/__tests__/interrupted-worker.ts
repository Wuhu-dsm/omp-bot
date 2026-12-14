/** 仅测试入口：在原生回合实际进入模型请求后模拟进程崩溃，绝不制造终态回执。 */

import assert from "node:assert/strict";
import { existsSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { runWorker } from "../worker-host.js";

runWorker(async () => {
  const { openOfflineAgent } = await import("./offline-agent.js");
  const { offlineReply, readTool } = await import("./offline-stream.js");
  const { createAssistantMessageEventStream } = await import("@oh-my-pi/pi-ai");
  const { getProjectDir, getNativesDir } = await import("@oh-my-pi/pi-utils/dirs");
  return (config, guard, events, schedules) => {
    assert.equal(getNativesDir(), join(dirname(config.guiRoot), "natives"));
    assert.equal(getProjectDir(), config.cwd);
    assert.equal(process.env.OMP_BOT_PROJECT_INJECTION, undefined);
    return openOfflineAgent(
      config,
      guard,
      (event) => {
        if (
          event.type === "message_end" &&
          event.message.role === "user" &&
          existsSync(join(config.cwd, "break-storage"))
        ) {
          renameSync(config.artifactDir, `${config.artifactDir}-unavailable`);
        }
        events(event);
      },
      schedules,
      (model, context, options) => {
        const message = JSON.stringify(context.messages.at(-1));
        if (message.includes("读取隔离样本")) return readTool(model, context, options);
        if (message.includes("第二条投递中断")) process.exit(73);
        const orphan = message.includes("原进程断联测试");
        if (message.includes("插话占用槽位")) {
          const stream = createAssistantMessageEventStream();
          writeFileSync(join(config.cwd, "entered"), String(process.pid));
          void (async () => {
            const deadline = performance.now() + 10000;
            while (!existsSync(join(config.cwd, "release")) && performance.now() < deadline)
              await delay(30);
            const reply = await offlineReply(model, context, options);
            for await (const event of reply) stream.push(event);
          })();
          return stream;
        }
        if (orphan || message.includes("第一条正常投递")) {
          const gate = new Int32Array(new SharedArrayBuffer(4));
          const deadline = performance.now() + 10_000;
          writeFileSync(join(config.cwd, "entered"), String(process.pid));
          while (!existsSync(join(config.cwd, "release")) && performance.now() < deadline)
            Atomics.wait(gate, 0, 0, 30);
          if (orphan) return createAssistantMessageEventStream();
        }
        return offlineReply(model, context, options);
      },
    );
  };
});
