/** Q4：运行与业务相同的真实会话、读工具注册和事件投影；只替换模型传输。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { preflightSharedConfig } from "../preflight.js";
import { createProjection } from "../projection.js";
import { createTestAgent } from "./offline-agent.js";

const sessionId = randomUUID();
const lease = {
  sessionId,
  workerInstanceId: randomUUID(),
  leaseEpoch: 1,
  direction: "worker_to_daemon" as const,
};
const cwd = process.cwd();
const agentDir = resolve("agent");
const guiRoot = resolve("gui");
const artifactDir = resolve("artifacts");
for (const path of [agentDir, guiRoot, artifactDir]) mkdirSync(path, { recursive: true });
preflightSharedConfig(agentDir, cwd);
const project = createProjection(artifactDir);
let seq = 0;
const session = await createTestAgent(
  { sessionId, cwd, agentDir, guiRoot, artifactDir, sessionFile: null, modelId: null },
  () => assert.equal(process.ppid > 0, true),
  (event) => {
    const projected = project(event, { ...lease, seq });
    if (projected) seq++;
  },
  () => {
    throw new Error("空闲探针不修改定时提示");
  },
);
try {
  assert.equal(await session.execute({ type: "send_prompt", text: "离线内存探针" }), "completed");
  assert.ok(seq > 0);
  assert.deepEqual(session.pins(), []);
  console.log("before");
  for await (const line of console) {
    if (line === "close") break;
    assert.equal(line, "gc");
    Bun.gc(true);
    console.log("after");
  }
} finally {
  await session.dispose();
}
process.exit(0);
