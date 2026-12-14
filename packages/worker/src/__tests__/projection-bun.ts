/** 在受管 Bun 内验证双通道落盘、回读与后续终态，不访问 SDK 服务。 */

import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session-events";
import type { SessionLeaseHeader } from "@omp-bot/contracts";
import { validateWorkerToDaemonFrame } from "@omp-bot/contracts";
import { createProjection, readArtifact } from "../projection.js";

const [artifactDir, headerJson] = process.argv.slice(2);
assert(artifactDir && headerJson);
const project = createProjection(artifactDir);
const header = JSON.parse(headerJson) as SessionLeaseHeader;
const initialRss = process.memoryUsage.rss();
const text = "a".repeat(30 * 1024 * 1024);
const detail = "b".repeat(30 * 1024 * 1024);
const result = {
  type: "tool_execution_end",
  toolCallId: "call",
  toolName: "read",
  isError: false,
  result: { content: [{ type: "text", text }], details: { log: detail } },
} satisfies AgentSessionEvent;

const tool = project(result, header);
assert(tool?.type === "tool_execution_end" && tool.artifacts?.length === 2);
const projectedRss = process.memoryUsage.rss();
const contentHash = createHash("sha256")
  .update('[{"type":"text","text":"')
  .update(text)
  .update('"}]')
  .digest("hex");
const detailsHash = createHash("sha256")
  .update('{"log":"')
  .update(detail)
  .update('"}')
  .digest("hex");
for (const ref of tool.artifacts) {
  const expected = ref.channel === "content" ? contentHash : detailsHash;
  assert.equal(ref.sha256, expected);
  assert.equal(createHash("sha256").update(readArtifact(artifactDir, ref)).digest("hex"), expected);
}
const end = project({ type: "agent_end", messages: [] } satisfies AgentSessionEvent, {
  ...header,
  seq: 1,
});
assert(end?.type === "agent_end");
assert(validateWorkerToDaemonFrame({ ...header, type: "session_event", event: tool }).ok);
assert(validateWorkerToDaemonFrame({ ...header, seq: 1, type: "session_event", event: end }).ok);
const workerFrames = [tool, end].map((event, seq) => ({
  ...header,
  seq,
  type: "session_event",
  event,
}));
const maxFrame = Math.max(...workerFrames.map((frame) => Buffer.byteLength(JSON.stringify(frame))));
process.stdout.write(
  JSON.stringify({
    events: [tool, end],
    maxFrame,
    initialRss,
    projectedRss,
    verifiedRss: process.memoryUsage.rss(),
  }),
);
