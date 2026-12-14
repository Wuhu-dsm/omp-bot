/** P4：两个独立发布树复用同一份接点脚本。只对照根导出，不以它构造会话。 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { AuthStorage } from "@oh-my-pi/pi-ai";
import * as root from "@oh-my-pi/pi-coding-agent";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { createAgentSession } from "@oh-my-pi/pi-coding-agent/sdk";
import { AgentSession } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import { offlineReply } from "./offline-stream.js";

const cwd = process.cwd();
const agentDir = join(cwd, "agent");
const settings = (await Settings.init({ cwd, agentDir })).overlay({
  "models.offline": true,
  "retry.enabled": false,
  "compaction.enabled": false,
  "security.enabled": false,
});
const authStorage = await AuthStorage.create(":memory:");
authStorage.keys.setRuntime("openai", "offline-fixture-no-network");
const { session } = await createAgentSession({
  cwd,
  agentDir,
  settings,
  authStorage,
  sessionManager: SessionManager.inMemory(cwd),
  toolNames: ["read"],
  restrictToolNames: true,
  disableExtensionDiscovery: true,
  enableLsp: false,
  enableIrc: false,
  enableMCP: false,
  skipPythonPreflight: true,
  cacheWarming: "off",
  noContextFiles: true,
  skills: [],
  rules: [],
  promptTemplates: [],
  slashCommands: [],
});
session.agent.streamFn = offlineReply;
let text = "";
const unsubscribe = session.subscribe((event) => {
  if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta")
    text += event.assistantMessageEvent.delta;
});
try {
  await session.prompt("升级接点检查");
  assert.equal(text, "离线处理完成。");
} finally {
  unsubscribe();
  await session.dispose();
  authStorage.close();
}
const manifest = await Bun.file(Bun.argv[2] ?? "").json();
console.log(
  JSON.stringify({
    version: manifest.version,
    root: Object.keys(root),
    subpaths: Object.keys(manifest.exports),
    session: Object.getOwnPropertyNames(AgentSession.prototype),
    manager: Object.getOwnPropertyNames(SessionManager.prototype),
  }),
);
process.exit(0);
