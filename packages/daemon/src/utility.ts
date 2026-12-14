/** Electron UtilityProcess 入口。父端只获得受限用例及已验证的事件，从不获得认证令牌。 */
import { homedir } from "node:os";
import { join } from "node:path";
import {
  type HostCall,
  type HostChunk,
  hasOnlyKeys,
  isHostCall,
  isRecord,
  type UiEventEnvelope,
} from "@omp-bot/contracts";
import { DesktopHost, PublicFailure } from "./desktop/host.js";

/** 构建时指定受管 Worker；生产版不可从环境、参数或网页替换。 */
declare const TEST_WORKER_ENTRY: string | null;
interface PrivatePort {
  /** 仅接收宿主的数据。 */
  on(event: "message", listener: (message: { data: unknown }) => void): void;
  /** 送达已验证的事件或分片。 */
  postMessage(value: HostChunk | UiEventEnvelope | { type: "ready" }): void;
}
const port = (process as NodeJS.Process & { parentPort: PrivatePort }).parentPort;
const host = new DesktopHost(
  {
    bun: process.env.OMP_BOT_BUN ?? "",
    agentDir: process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".omp/agent"),
    dataDir: process.env.OMP_BOT_DATA_DIR ?? join(homedir(), ".omp-bot"),
    ...(TEST_WORKER_ENTRY ? { entry: TEST_WORKER_ENTRY } : {}),
    onEvent: (event) => port.postMessage(event),
  },
  process.cwd(),
);

function reply(id: number, body: object) {
  // 二次 JSON 转义的最坏情况为每个 UTF-16 码元六字节，保留信封余量。
  const json = JSON.stringify(body);
  for (let pos = 0; pos < json.length; pos += 10000) {
    port.postMessage({ id, chunk: json.slice(pos, pos + 10000), last: pos + 10000 >= json.length });
  }
}
async function serve({ id, request }: HostCall) {
  try {
    reply(id, { ok: true, value: await host.request(request) });
  } catch (error) {
    const message =
      error instanceof PublicFailure
        ? error.message
        : request.type === "artifact"
          ? "工件不可用或内容校验失败"
          : request.type === "history"
            ? "会话历史不可读"
            : "工作台未能完成此请求";
    reply(id, { ok: false, message });
  }
}
let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  await host.close();
  process.exit(0);
}
process.once("SIGTERM", shutdown);
await host.ready();
port.on("message", ({ data }) => {
  if (closing) return;
  if (isRecord(data) && data.type === "shutdown" && hasOnlyKeys(data, "type")) void shutdown();
  else if (isHostCall(data)) void serve(data);
  else if (isRecord(data) && typeof data.id === "number" && Number.isSafeInteger(data.id))
    reply(data.id, { ok: false, message: "请求无效或超过通信上限" });
});
port.postMessage({ type: "ready" });
