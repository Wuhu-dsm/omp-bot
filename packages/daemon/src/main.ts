/** 独立 Node 控制面；启动凭据仅经宿主 IPC 或私有管道交付，禁止写日志。 */
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { ControlPlane } from "./control.js";

const bun = process.env.OMP_BOT_BUN;
if (!bun || !isAbsolute(bun)) throw new Error("请用 OMP_BOT_BUN 指定受管 Bun 的绝对路径");
if (!process.send && process.stdout.isTTY) throw new Error("请由本地宿主通过私有管道启动控制面");
const plane = new ControlPlane({
  bun,
  dataDir: process.env.OMP_BOT_DATA_DIR ?? join(homedir(), ".omp-bot"),
  agentDir: process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".omp/agent"),
});
const server = await plane.listen();
const sessionId = plane.register(process.argv[2] ?? process.cwd());
const connection = { sessionId, origin: server.origin, token: server.token };
let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  await server.close();
  await plane.close();
  if (process.connected) process.disconnect();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
if (process.send) {
  process.once("disconnect", shutdown);
  process.send(connection);
} else {
  process.stdin.once("end", shutdown).resume();
  process.stdout.write(`${JSON.stringify(connection)}\n`);
}
