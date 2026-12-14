/** 用真实离线 ask 工具回归整表拒绝和既有会话秘密的历史回读。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { StreamFn } from "@oh-my-pi/pi-agent-core";
import { createAssistantMessageEventStream } from "@oh-my-pi/pi-ai";
import type { CreateAgentSessionResult } from "@oh-my-pi/pi-coding-agent/sdk";
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import type { ManagedSession, SessionLeaseHeader } from "@omp-bot/contracts";
import type { UpBody } from "../channel.js";
import { ToolUi } from "../tool-ui.js";
import { openOfflineAgent } from "./offline-agent.js";
import { offlineAssistant, offlineReply } from "./offline-stream.js";

const cwd = process.cwd();
const agentDir = process.env.PI_CODING_AGENT_DIR;
assert.equal(agentDir, join(cwd, ".omp", "agent"));
assert(agentDir);
const config: ManagedSession = {
  cwd,
  agentDir,
  guiRoot: join(cwd, "gui"),
  artifactDir: join(cwd, "artifacts"),
  sessionId: randomUUID(),
  sessionFile: null,
  modelId: null,
};
for (const dir of [agentDir, config.guiRoot, config.artifactDir])
  mkdirSync(dir, { recursive: true });
writeFileSync(join(agentDir, "config.yml"), "ask:\n  timeout: 0.01\n");
globalThis.fetch = Object.assign(
  async () => {
    throw new Error("SDK 探针不允许访问网络");
  },
  { preconnect: () => {} },
);

const historical = "isolated_saved_value_EG75X7";
const attempted = "isolated_form_reply_87a5b9";
const normal = "用户确认的普通备注";
const secureInput = "isolated_standalone_prompt_ac460";
const lease = { sessionId: config.sessionId, workerInstanceId: randomUUID(), leaseEpoch: 1 };
const header: SessionLeaseHeader = { ...lease, direction: "worker_to_daemon", seq: 1 };
const frames: UpBody[] = [];
let phase: "seed" | "manual" | "timeout" | "normal" = "seed";
const ui = new ToolUi(
  {
    lease,
    header,
    send(frame) {
      frames.push(frame);
      if (frame.type !== "extension_ui_request") return;
      const { requestId, primitive } = frame.request;
      if (primitive === "input") {
        queueMicrotask(() =>
          ui.answer({
            ...lease,
            requestId,
            primitive,
            result: { kind: "submit", value: secureInput },
          }),
        );
      } else if (primitive === "formDialog") {
        const mode = phase;
        queueMicrotask(() =>
          ui.answer({
            ...lease,
            requestId,
            primitive,
            result: {
              kind: "submit",
              data: mode === "normal" ? { note: normal } : { note: attempted, secret: attempted },
              ...(mode === "timeout" ? { timedOut: true } : {}),
            },
          }),
        );
      }
    },
  },
  config.artifactDir,
);
const modelRequests: string[] = [];
let native: CreateAgentSessionResult["session"] | undefined;
const streamFn: StreamFn = (model, context, options) => {
  modelRequests.push(JSON.stringify(context.messages));
  if (phase === "seed" || context.messages.at(-1)?.role !== "user")
    return offlineReply(model, context, options);
  // 含原有已授权的占位符时仍不得把明文还原到普通表单或其结果。
  const placeholder = native?.obfuscator?.placeholderForNamedSecret("form-fixture");
  assert(placeholder && placeholder !== historical);
  const ordinary = `<input name="note" value="${placeholder}">`;
  const html =
    phase === "normal"
      ? '<form><!-- <input type=password> --><textarea name="note"></textarea></form>'
      : phase === "manual"
        ? `<FORM><p>合成拒绝样例</p>${ordinary}<INPUT TYPE=PaSsWoRd name=secret value="${placeholder}"></FORM>`
        : `<form><p>${"提示正文".repeat(16_000)}</p>${ordinary}<fieldset disabled><input/type="&#112assword" name=secret></fieldset></form>`;
  const call = { id: `ask-${phase}`, type: "toolCall" as const, name: "ask", arguments: { html } };
  const stream = createAssistantMessageEventStream();
  const message = offlineAssistant(model, "toolUse");
  stream.push({ type: "start", partial: message });
  message.content.push(call);
  stream.push({ type: "toolcall_end", contentIndex: 0, toolCall: call, partial: message });
  stream.push({ type: "done", reason: "toolUse", message });
  return stream;
};
const results: Extract<AgentSessionEvent, { type: "tool_execution_end" }>[] = [];
const isLive = () => {};
const noSchedules = () => {};
const agent = await openOfflineAgent(
  config,
  isLive,
  (event) => {
    if (event.type === "tool_execution_end") results.push(event);
  },
  noSchedules,
  streamFn,
  ({ session }) => {
    native = session;
  },
);
const journal = agent.sessionFile;
try {
  const bound = ui.bind();
  assert.equal(await bound.input("独立密文输入", undefined, { secret: true }), secureInput);
  await agent.setToolUIContext(bound, true);
  // 先由真实用户消息激活命名秘密，使之后的表单能引用既有历史占位符。
  assert(native);
  const vault = await native.userSecretStore;
  vault.set("form-fixture", historical);
  assert.equal(
    await agent.execute({ type: "send_prompt", text: "先授权本地秘密 @s:form-fixture" }),
    "completed",
  );
  assert(native.obfuscator?.placeholderForNamedSecret("form-fixture"));
  for (const mode of ["manual", "timeout", "normal"] as const) {
    phase = mode;
    const start = frames.length;
    assert.equal(
      await agent.execute({ type: "send_prompt", text: `测试普通表单 ${mode}` }),
      "completed",
    );
    const result = results.find(({ toolCallId }) => toolCallId === `ask-${mode}`);
    assert(result, `真实 SDK 未执行 ${mode} 原生 ask`);
    if (mode === "normal") {
      assert(!result.isError);
      assert(JSON.stringify(result.result).includes(normal));
    } else {
      assert(result.isError);
      assert.match(JSON.stringify(result.result), /表单.*密码|密码.*表单/);
      assert(!frames.slice(start).some(({ type }) => type === "extension_ui_request"));
      assert(!readdirSync(config.artifactDir).some((name) => name.startsWith("ui_prompt-")));
    }
  }
} finally {
  await agent.dispose();
}
const persisted = readFileSync(journal, "utf8");
const reopened = await SessionManager.open(journal, undefined, undefined, { throwIfMissing: true });
try {
  const history = reopened.buildSessionContext().messages;
  assert(
    history.some(
      (entry) => entry.role === "user" && JSON.stringify(entry.content).includes("先授权本地秘密"),
    ),
  );
  for (const mode of ["manual", "timeout"]) {
    const rejected = history.find(
      (entry) => entry.role === "toolResult" && entry.toolCallId === `ask-${mode}`,
    );
    assert.match(JSON.stringify(rejected), /已拒绝整张表单/);
  }
  assert(JSON.stringify(history).includes(normal));
  for (const from of [
    JSON.stringify(frames),
    JSON.stringify(modelRequests),
    persisted,
    JSON.stringify(history),
  ]) {
    for (const forbidden of [historical, attempted, secureInput]) assert(!from.includes(forbidden));
  }
} finally {
  await reopened.close();
}
