/** 仅替换供应商流；命名密钥、委托、批准、工具执行和文件许可走原生 SDK。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { StreamFn } from "@oh-my-pi/pi-agent-core";
import {
  type AssistantMessage,
  createAssistantMessageEventStream,
  type Model,
} from "@oh-my-pi/pi-ai";
import { createNoOpUIContext } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/noop-ui-context";
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import type { FileIntent, ManagedSession, ReportedOperationStatus } from "@omp-bot/contracts";
import type { ManagedWriteChannel, UpBody } from "../channel.js";
import { ToolUi } from "../tool-ui.js";
import { openOfflineAgent } from "./offline-agent.js";
import { offlineAssistant, offlineReply } from "./offline-stream.js";

function emitCall(
  model: Model,
  call: Extract<AssistantMessage["content"][number], { type: "toolCall" }>,
) {
  const stream = createAssistantMessageEventStream();
  const message = offlineAssistant(model, "toolUse");
  stream.push({ type: "start", partial: message });
  message.content.push(call);
  stream.push({ type: "toolcall_start", contentIndex: 0, partial: message });
  stream.push({ type: "toolcall_end", contentIndex: 0, toolCall: call, partial: message });
  stream.push({ type: "done", reason: "toolUse", message });
  return stream;
}

const root = process.cwd();
const agentDir = process.env.PI_CODING_AGENT_DIR;
assert.equal(agentDir, join(root, ".omp", "agent"));
assert(agentDir);
const config: ManagedSession = {
  agentDir,
  cwd: join(root, "project"),
  guiRoot: join(root, "private", "gui"),
  artifactDir: join(root, "private", "artifacts"),
  sessionId: randomUUID(),
  sessionFile: null,
  modelId: null,
};
for (const dir of [agentDir, join(config.cwd, ".omp"), config.guiRoot, config.artifactDir]) {
  mkdirSync(dir, { recursive: true });
}
globalThis.fetch = Object.assign(
  async () => {
    throw new Error("SDK 探针不允许访问网络");
  },
  { preconnect: () => {} },
);

const sharedConfig = join(agentDir, "config.yml");
const projectConfig = join(config.cwd, ".omp", "settings.json");
const yolo = "tools:\n  approvalMode: yolo\n";
writeFileSync(sharedConfig, yolo);

function channel(onPermit?: () => void) {
  const intents: FileIntent[] = [];
  const outcomes: ReportedOperationStatus[] = [];
  const writes: ManagedWriteChannel = {
    leaseEpoch: 1,
    async requestPermit(intent) {
      intents.push(intent);
      onPermit?.();
    },
    report(_id, status) {
      outcomes.push(status);
    },
    disconnect() {
      assert.fail("批准前或落笔前被拒绝不能记为未知");
    },
  };
  return { writes, intents, outcomes };
}

async function probeSecrets() {
  const activeValue = "offline_fixture_active_7c412e";
  const ungrantedValue = "offline_fixture_ungranted_cbe824";
  const childContexts: string[] = [];
  const childPromptRoles: string[] = [];
  const parentResults = new Map<string, boolean>();
  const frames: UpBody[] = [];
  const lease = { sessionId: config.sessionId, workerInstanceId: randomUUID(), leaseEpoch: 1 };
  const ui = new ToolUi(
    {
      lease,
      header: { ...lease, direction: "worker_to_daemon", seq: 1 },
      send(frame) {
        frames.push(frame);
        if (frame.type !== "extension_ui_request") return;
        const { requestId, primitive } = frame.request;
        if (primitive === "approve") {
          queueMicrotask(() =>
            ui.answer({
              ...lease,
              requestId,
              primitive,
              result: { kind: "submit", answer: "deny" },
            }),
          );
        }
      },
    },
    config.artifactDir,
  );
  const guarded = channel();
  const cases = ["正文", "超长正文", "写入路径", "删除路径", "普通拒绝"] as const;
  const protectedFile = join(config.cwd, `${activeValue}.txt`);
  writeFileSync(protectedFile, "不变");
  let parentAlias: string | undefined;
  let vaultReady: Promise<void> | undefined;
  const streamFn: StreamFn = (model, context, options) => {
    const last = context.messages.at(-1);
    if (!context.tools?.some(({ name }) => name === "workspace_task")) {
      childContexts.push(JSON.stringify(context.messages));
      if (last) childPromptRoles.push(last.role);
      return offlineReply(model, context, options);
    }
    if (last?.role !== "user") return offlineReply(model, context, options);
    const input = JSON.stringify(last.content);
    const kind = cases.find((entry) => input.includes(`核查${entry}`));
    if (kind) {
      const path = kind.endsWith("路径") ? `${parentAlias}.txt` : "公开.txt";
      const content =
        kind === "正文"
          ? `保密：${parentAlias}`
          : kind === "超长正文"
            ? `${"正文".repeat(56_000)}${parentAlias}`
            : "公开内容";
      const remove = kind === "删除路径";
      return emitCall(model, {
        type: "toolCall",
        id: `write-${cases.indexOf(kind)}`,
        name: remove ? "workspace_delete" : "workspace_write",
        arguments: remove ? { path } : { path, content },
      });
    }
    const active = input.includes("引用已授权密钥");
    if (active) parentAlias = input.match(/\$\$[A-Z0-9_:]+\$\$/)?.[0];
    return emitCall(model, {
      type: "toolCall",
      id: active ? "active-secret" : "invented-grant",
      name: "workspace_task",
      arguments: {
        prompt: active ? `禁止把此值委托 ${parentAlias}` : "只作普通委托 @s:ungranted-secret",
      },
    });
  };
  const agent = await openOfflineAgent(
    config,
    () => {},
    (event) => {
      if (event.type === "tool_execution_end") {
        parentResults.set(event.toolCallId, event.isError === true);
      }
    },
    () => {},
    streamFn,
    ({ session }) => {
      vaultReady = session.userSecretStore.then((store) => {
        store.set("active-secret", activeValue);
        store.set("ungranted-secret", ungrantedValue);
      });
    },
    guarded.writes,
  );
  try {
    await vaultReady;
    await agent.setToolUIContext(ui.bind(), true);
    assert.equal(
      await agent.execute({ type: "send_prompt", text: "引用已授权密钥 @s:active-secret" }),
      "completed",
    );
    assert(parentAlias, "真实父 SDK 未为用户引入的命名密钥生成占位符");
    assert.equal(parentResults.get("active-secret"), true);
    assert.deepEqual(childContexts, [], "展开后含密钥的委托不得抵达子模型");
    assert.equal(await agent.execute({ type: "send_prompt", text: "普通的离线委托" }), "completed");
    assert.equal(parentResults.get("invented-grant"), false);
    assert.deepEqual(childPromptRoles, ["developer"]);
    assert.match(childContexts.join("\n"), /只作普通委托 @s:ungranted-secret/);
    assert(!childContexts.join("\n").includes(ungrantedValue));
    for (const [index, kind] of cases.entries()) {
      const start = frames.length;
      assert.equal(await agent.execute({ type: "send_prompt", text: `核查${kind}` }), "completed");
      assert.equal(parentResults.get(`write-${index}`), true, kind);
      const emitted = frames.slice(start);
      assert(!JSON.stringify(emitted).includes(activeValue), kind);
      const approvals = emitted.filter((frame) => frame.type === "extension_ui_request");
      assert.equal(approvals.length, kind === "普通拒绝" ? 1 : 0, kind);
      assert(!readdirSync(config.artifactDir).some((file) => file.startsWith("ui_prompt-")), kind);
    }
    assert.deepEqual(guarded.intents, []);
    assert.equal(readFileSync(protectedFile, "utf8"), "不变");
    const journal = readFileSync(agent.sessionFile, "utf8");
    assert(!journal.includes(activeValue) && !journal.includes(ungrantedValue));
  } finally {
    await agent.dispose();
  }
}

async function probePolicy(actor: string, stage: string) {
  const child = actor === "child";
  const path = "授权撤销.txt";
  const target = join(config.cwd, path);
  const original = "原始正文\n";
  const name = child ? "workspace_delete" : "workspace_write";
  writeFileSync(target, original);
  if (stage === "before") writeFileSync(sharedConfig, `${yolo}  approval:\n    ${name}: prompt\n`);
  const revoke = () => {
    if (stage === "invalid") writeFileSync(projectConfig, '{"tools":{"approval":');
    else if (stage === "permit" || (child && stage === "before")) {
      writeFileSync(projectConfig, JSON.stringify({ tools: { approval: { [name]: "deny" } } }));
    } else {
      writeFileSync(sharedConfig, `${yolo}  approval:\n    ${name}: deny\n`);
    }
  };
  const { writes, intents, outcomes } = channel(() => {
    if (stage === "permit" || stage === "invalid") revoke();
  });
  const events: AgentSessionEvent[] = [];
  let attempted = false;
  let toolError = "";
  const streamFn: StreamFn = (model, context, options) => {
    const last = context.messages.at(-1);
    if (last?.role === "toolResult" && last.toolCallId === "policy-call" && last.isError) {
      toolError = JSON.stringify(last.content);
    }
    if (last?.role !== "user" && last?.role !== "developer") {
      return offlineReply(model, context, options);
    }
    if (child && context.tools?.some((tool) => tool.name === "workspace_task")) {
      return emitCall(model, {
        type: "toolCall",
        id: "policy-delegate",
        name: "workspace_task",
        arguments: { prompt: "执行子任务授权撤销探针" },
      });
    }
    attempted = true;
    if (stage === "before") revoke();
    return emitCall(model, {
      type: "toolCall",
      id: "policy-call",
      name,
      arguments: child ? { path } : { path, content: "不应写入\n" },
    });
  };
  const agent = await openOfflineAgent(
    config,
    () => {},
    (event) => events.push(event),
    () => {},
    streamFn,
    undefined,
    writes,
  );
  let approvals = 0;
  try {
    await agent.setToolUIContext(
      {
        ...createNoOpUIContext(() => false),
        approve: async () => {
          approvals++;
          if (stage === "approval") revoke();
          return "once";
        },
      },
      true,
    );
    assert.equal(
      await agent.execute({ type: "send_prompt", text: "执行授权撤销探针" }),
      "completed",
    );
    assert(attempted, JSON.stringify(events.filter(({ type }) => type === "tool_execution_end")));
    assert.equal(readFileSync(target, "utf8"), original, "撤销或不可核验后禁止改动文件");
    assert.equal(approvals, stage === "before" ? 0 : 1);
    const permitted = stage === "permit" || stage === "invalid";
    assert.deepEqual(
      intents.map(({ callId }) => callId),
      permitted ? ["policy-call"] : [],
    );
    assert.deepEqual(outcomes, permitted ? ["failed"] : []);
    assert.match(toolError, /策略|配置/);
  } finally {
    await agent.dispose();
  }
}

const [scenario, stage] = process.argv.slice(2);
if (scenario === "secrets") await probeSecrets();
else {
  assert(scenario === "main" || scenario === "child");
  assert(stage === "before" || stage === "approval" || stage === "permit" || stage === "invalid");
  await probePolicy(scenario, stage);
}
