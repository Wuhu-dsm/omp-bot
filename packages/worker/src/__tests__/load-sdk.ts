/** 仅在隔离的受管 Bun 测试进程中探测真实 SDK 与原生叶子包。 */
import { checkRuntime } from "../runtime-check.js";

checkRuntime();
const { createAgentSession } = await import("@oh-my-pi/pi-coding-agent/sdk");
const { sessionDirForCwd } = await import("@oh-my-pi/pi-coding-agent/session/session-paths");
const { grep } = await import("@oh-my-pi/pi-natives");
const bucket = sessionDirForCwd(process.cwd(), `${process.cwd()}/gui`);
if (typeof createAgentSession !== "function" || typeof grep !== "function" || !bucket) {
  throw new Error("受管内核加载失败");
}
console.log(JSON.stringify({ bun: Bun.version, bucket }));
