/** 隔离离线 SDK 流：真实实时采纳、原生轮次关联、文件审批与守卫落笔。 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { StreamFn } from "@oh-my-pi/pi-agent-core";
import { type AssistantMessage, createAssistantMessageEventStream } from "@oh-my-pi/pi-ai";
import { createNoOpUIContext } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/noop-ui-context";
import {
  AgentRegistry,
  type CreateAgentSessionResult,
  MAIN_AGENT_ID,
} from "@oh-my-pi/pi-coding-agent/sdk";
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import { operatorTitleText } from "@oh-my-pi/pi-coding-agent/session/messages";
import { parseEffort } from "@oh-my-pi/pi-coding-agent/thinking/levels";
import {
  type FileIntent,
  isTurnWriteEvidence,
  type ManagedSession,
  type ReportedOperationStatus,
  TURN_EVIDENCE_DIR,
} from "@omp-bot/contracts";
import type { ManagedWriteChannel } from "../channel.js";
import { openManagedSession } from "../managed-storage.js";
import { OFFLINE_MODEL_ID, openOfflineAgent } from "./offline-agent.js";
import { offlineAssistant, offlineReply } from "./offline-stream.js";

function emitWrite(
  stream: ReturnType<typeof createAssistantMessageEventStream>,
  message: AssistantMessage,
  id: string,
  path: string,
  content: string,
) {
  const call = {
    type: "toolCall" as const,
    id,
    name: "workspace_write",
    arguments: { path, content },
  };
  message.content.push(call);
  stream.push({ type: "toolcall_start", contentIndex: 0, partial: message });
  stream.push({ type: "toolcall_end", contentIndex: 0, toolCall: call, partial: message });
  stream.push({ type: "done", reason: "toolUse", message });
}

/** 真实流在旧答复里采纳插话；拒绝歧义写，下一答复才使用真正落盘的新用户轮次。 */
export async function probeWorkspaceLive(config: ManagedSession): Promise<void> {
  const opened = Promise.withResolvers<void>();
  const events: AgentSessionEvent[] = [];
  const intents: FileIntent[] = [];
  const outcomes: ReportedOperationStatus[] = [];
  const channel: ManagedWriteChannel = {
    leaseEpoch: 1,
    async requestPermit(intent) {
      intents.push(intent);
    },
    report(_id, status) {
      outcomes.push(status);
    },
    disconnect() {
      assert.fail("确定的写入不应断联");
    },
  };
  let calls = 0;
  const streamFn: StreamFn = (model, context, options) => {
    const step = calls++;
    if (step > 1) return offlineReply(model, context, options);
    const stream = createAssistantMessageEventStream();
    const message = offlineAssistant(model, "toolUse");
    stream.push({ type: "start", partial: message });
    if (step === 0) {
      const steer = options?.liveSteering;
      assert(steer, "离线流应收到真实 SDK 的实时采纳队列");
      const signal = options?.signal ?? new AbortController().signal;
      opened.resolve();
      void (async () => {
        await steer.wait(signal);
        const claim = await steer.claim(signal);
        assert(claim, "已入队插话应能由当前提供方采纳");
        claim.accept();
        emitWrite(stream, message, "ambiguous-owner", "错误归属.txt", "禁止落笔\n");
      })();
    } else {
      emitWrite(stream, message, "new-user-owner", "新用户归属.txt", "真实轮次\n");
    }
    return stream;
  };
  const agent = await openOfflineAgent(
    config,
    () => {},
    (event) => events.push(event),
    () => {},
    streamFn,
    undefined,
    channel,
  );
  let approvals = 0;
  try {
    await agent.setToolUIContext(
      {
        ...createNoOpUIContext(() => false),
        approve: async () => {
          approvals++;
          return "once";
        },
      },
      true,
    );
    const prompt = agent.execute({ type: "send_prompt", text: "最初的普通请求" });
    await Promise.race([opened.promise, prompt.then(() => assert.fail("模型未进入实时采纳窗口"))]);
    assert.equal(await agent.execute({ type: "steer", text: "真实的后续用户请求" }), "completed");
    await prompt;
    assert(!existsSync(join(config.cwd, "错误归属.txt")));
    const rejected = events.find(
      (event) => event.type === "tool_execution_end" && event.toolCallId === "ambiguous-owner",
    );
    assert(rejected?.type === "tool_execution_end" && rejected.isError);
    assert.match(JSON.stringify(rejected.result.content), /无法唯一确认/);
    assert.equal(
      approvals,
      1,
      JSON.stringify(
        events.filter(
          (event) => event.type === "tool_execution_end" || event.type === "message_end",
        ),
      ),
    );
    assert.deepEqual(outcomes, ["completed"]);
    assert.deepEqual(
      intents.map(({ callId, actor, path }) => ({ callId, actor, path })),
      [{ callId: "new-user-owner", actor: "main", path: "新用户归属.txt" }],
    );
    const journal = readFileSync(agent.sessionFile, "utf8").trim().split("\n");
    const owner = journal.find((line) => line.includes(`"id":"${intents[0]?.turnId}"`));
    assert(owner?.includes("真实的后续用户请求"));
    assert.equal(readFileSync(join(config.cwd, "新用户归属.txt"), "utf8"), "真实轮次\n");
  } finally {
    await agent.dispose();
  }
}

/** 宽松共享策略仍逐次询问；外部插写和许可等待内修改均不进入证据。 */
export async function probeWorkspaceBreak(config: ManagedSession): Promise<void> {
  const file = join(config.cwd, "跟踪文件.txt");
  const waiting = join(config.cwd, "等待许可.txt");
  writeFileSync(file, "最初正文\n");
  writeFileSync(waiting, "等待前\n");
  writeFileSync(join(config.agentDir, "config.yml"), "tools:\n  approvalMode: yolo\n");
  const events: AgentSessionEvent[] = [];
  const intents: FileIntent[] = [];
  const outcomes: ReportedOperationStatus[] = [];
  const channel: ManagedWriteChannel = {
    leaseEpoch: 1,
    async requestPermit(intent) {
      intents.push(intent);
      if (intent.path === "等待许可.txt") writeFileSync(waiting, "许可等待时外写\n");
    },
    report(_id, status) {
      outcomes.push(status);
    },
    disconnect() {
      assert.fail("落笔前证明的失败不能裁为未知");
    },
  };
  let calls = 0;
  const streamFn: StreamFn = (model, context, options) => {
    const step = calls++;
    if (step > 2) return offlineReply(model, context, options);
    if (step === 1) writeFileSync(file, "轮内外写\n");
    const stream = createAssistantMessageEventStream();
    const message = offlineAssistant(model, "toolUse");
    stream.push({ type: "start", partial: message });
    emitWrite(
      stream,
      message,
      `file-test-${step}`,
      step === 2 ? "等待许可.txt" : "跟踪文件.txt",
      `拟写内容 ${step}\n`,
    );
    return stream;
  };
  const agent = await openOfflineAgent(
    config,
    () => {},
    (event) => events.push(event),
    () => {},
    streamFn,
    undefined,
    channel,
  );
  const approvals: string[] = [];
  try {
    await agent.setToolUIContext(
      {
        ...createNoOpUIContext(() => false),
        approve: async (prompt) => {
          approvals.push(prompt.full);
          return "once";
        },
      },
      true,
    );
    assert.equal(
      await agent.execute({ type: "send_prompt", text: "测试连续文件写入" }),
      "completed",
    );
    assert.equal(
      approvals.length,
      3,
      JSON.stringify(events.filter((event) => event.type === "tool_execution_end")),
    );
    for (let step = 0; step < 3; step++)
      assert.match(approvals[step] ?? "", new RegExp(`拟写内容 ${step}`));
    assert.deepEqual(
      intents.map(({ callId }) => callId),
      ["file-test-0", "file-test-2"],
    );
    assert.deepEqual(outcomes, ["completed", "failed"]);
    const broken = events.find(
      (event) => event.type === "tool_execution_end" && event.toolCallId === "file-test-1",
    );
    assert(broken?.type === "tool_execution_end" && broken.isError);
    assert.match(JSON.stringify(broken.result.content), /证据链已被外部修改打断/);
    assert.equal(readFileSync(file, "utf8"), "轮内外写\n");
    assert.equal(readFileSync(waiting, "utf8"), "许可等待时外写\n");
  } finally {
    await agent.dispose();
  }
}

/** 有可用的异模预设时，真实子 SDK 仍受父模型、轮次及原审批边界约束。 */
export async function probeWorkspaceChild(
  config: ManagedSession,
  scenario: "workspace-child" | "workspace-auto" | "workspace-inherit",
): Promise<void> {
  const auto = scenario === "workspace-auto";
  const inherit = scenario === "workspace-inherit";
  const parentModel = "openai/gpt-5";
  const alternateModel = OFFLINE_MODEL_ID;
  const preset = "子任务异模预设";
  const configFile = join(config.agentDir, "config.yml");
  const source = JSON.stringify({
    modelRoles: { default: parentModel },
    modelPreset: preset,
    modelPresets: {
      [preset]: {
        modelRoles: { default: alternateModel },
        defaultThinkingLevel: auto ? "auto" : "high",
      },
    },
  });
  writeFileSync(configFile, source);
  writeFileSync(
    join(config.agentDir, "models.yml"),
    `providers:
  openai:
    modelOverrides:
      gpt-5:
        thinking:
          mode: effort
          efforts: [low, medium, high]
          defaultLevel: medium
`,
  );
  const expected = inherit ? undefined : parseEffort(auto ? "high" : "low");
  assert(inherit || expected);
  const previous = await openManagedSession(config, () => {});
  const sessionFile = previous.getSessionFile();
  try {
    assert(sessionFile);
    previous.appendModelChange(inherit ? `${parentModel}:inherit` : parentModel);
    if (!auto && !inherit) previous.appendThinkingLevelChange(expected);
    await previous.flush();
  } finally {
    await previous.close();
  }
  const registry = AgentRegistry.global();
  const keyword = auto ? "ultrathink " : "";
  const parentPrompt = `${keyword}委托并检查文件写入`;
  const childPrompt = "工作区子任务离线请求";
  const followup = `${keyword}在父会话继续答复，不再委托`;
  const path = "委托产物.txt";
  const target = join(config.cwd, path);
  const content = "子任务实际写入\n";
  const intents: FileIntent[] = [];
  const outcomes: ReportedOperationStatus[] = [];
  let approvals = 0;
  const channel: ManagedWriteChannel = {
    leaseEpoch: 3,
    async requestPermit(intent) {
      assert.equal(approvals, 1);
      assert(!existsSync(target), "独立文件许可前不应落笔");
      intents.push(intent);
    },
    report(_id, status) {
      outcomes.push(status);
    },
    disconnect() {
      assert.fail("子任务确定的写入不应断联");
    },
  };
  const dispatched: [string, string][] = [];
  const streamFn: StreamFn = (model, context, options) => {
    const identity = `${model.provider}/${model.id}`;
    assert.equal(registry.get(MAIN_AGENT_ID)?.session, native, "委托不能覆盖父会话注册");
    assert.equal(options?.reasoning, expected, "主子派发应使用当前父轮有效等级");
    if (auto) assert.equal(native?.autoResolvedThinkingLevel(), expected);
    const last = context.messages.at(-1);
    if (last?.role === "toolResult") {
      dispatched.push([last.toolCallId, identity]);
      assert(!last.isError, JSON.stringify(last.content));
      return offlineReply(model, context, options);
    }
    assert(last?.role === "user" || last?.role === "developer");
    const input = JSON.stringify(last.content);
    if (last.role === "user" && input.includes(followup)) {
      dispatched.push([followup, identity]);
      assert(context.tools?.some(({ name }) => name === "workspace_task"));
      assert(
        !context.messages.some(
          (entry) =>
            (entry.role === "developer" && JSON.stringify(entry.content).includes(childPrompt)) ||
            (entry.role === "toolResult" && entry.toolCallId === "child-write"),
        ),
      );
      return offlineReply(model, context, options);
    }

    const stream = createAssistantMessageEventStream();
    const message = offlineAssistant(model, "toolUse");
    stream.push({ type: "start", partial: message });
    if (last.role === "developer" && input.includes(childPrompt)) {
      dispatched.push([childPrompt, identity]);
      assert(registry.list().some((ref) => ref.id !== MAIN_AGENT_ID && ref.session !== null));
      assert(
        !context.messages.some(
          (entry) => entry.role === "user" && JSON.stringify(entry.content).includes(parentPrompt),
        ),
      );
      assert.deepEqual(context.tools?.map(({ name }) => name).sort(), [
        "ask",
        "glob",
        "grep",
        "read",
        "workspace_delete",
        "workspace_write",
      ]);
      emitWrite(stream, message, "child-write", path, content);
    } else {
      assert.equal(last.role, "user");
      assert(input.includes(parentPrompt));
      dispatched.push([parentPrompt, identity]);
      const call = {
        type: "toolCall" as const,
        id: "parent-delegate",
        name: "workspace_task",
        arguments: { prompt: childPrompt },
      };
      message.content.push(call);
      stream.push({ type: "toolcall_start", contentIndex: 0, partial: message });
      stream.push({ type: "toolcall_end", contentIndex: 0, toolCall: call, partial: message });
      stream.push({ type: "done", reason: "toolUse", message });
    }
    return stream;
  };
  let native: CreateAgentSessionResult["session"] | undefined;
  const events: AgentSessionEvent[] = [];
  const agent = await openOfflineAgent(
    { ...config, modelId: parentModel, sessionFile },
    () => {},
    (event) => events.push(event),
    () => {},
    streamFn,
    ({ session }) => {
      native = session;
    },
    channel,
  );
  try {
    assert(native);
    const manager = native.sessionManager;
    assert.equal(agent.modelId, parentModel);
    assert.equal(native.model?.thinking?.defaultLevel, "medium");
    assert.equal(native.configuredThinkingLevel(), auto ? "auto" : expected);
    const priorRefs = registry.list().map(({ id }) => id);
    assert.deepEqual(manager.getModelPreset(), { preset });
    assert.equal(native.settings.getModelRole("default"), alternateModel);
    assert(
      native.modelRegistry
        .getAvailable()
        .some(({ provider, id }) => `${provider}/${id}` === alternateModel),
      "异模预设必须指向当前注册表中有权限可用的模型",
    );
    const startupLeaf = manager.getLeafId();
    const presets = manager.getEntries().filter(({ type }) => type === "model_preset");
    await agent.setToolUIContext(
      {
        ...createNoOpUIContext(() => false),
        approve: async ({ full }) => {
          assert(full.includes(target) && full.includes(content.trimEnd()));
          assert.equal(intents.length, 0);
          assert(!existsSync(target), "人工批准前不应落笔");
          approvals++;
          return "once";
        },
      },
      true,
    );
    assert.equal(await agent.execute({ type: "send_prompt", text: parentPrompt }), "completed");
    const delegation = events.find(
      (event) => event.type === "tool_execution_end" && event.toolCallId === "parent-delegate",
    );
    assert(
      delegation?.type === "tool_execution_end" && !delegation.isError,
      JSON.stringify(delegation),
    );
    assert.equal(registry.get(MAIN_AGENT_ID)?.session, native);
    assert.deepEqual(
      registry.list().map(({ id }) => id),
      priorRefs,
      "子任务退出后不得残留注册",
    );
    const firstBranch = manager.getBranch().map(({ id }) => id);
    assert(startupLeaf && firstBranch.includes(startupLeaf));
    assert.equal(await agent.execute({ type: "send_prompt", text: followup }), "completed");
    assert.deepEqual(dispatched, [
      [parentPrompt, parentModel],
      [childPrompt, parentModel],
      ["child-write", parentModel],
      ["parent-delegate", parentModel],
      [followup, parentModel],
    ]);
    assert.equal(approvals, 1);
    assert.deepEqual(outcomes, ["completed"]);
    assert.equal(intents.length, 1);
    const intent = intents[0];
    assert(intent);
    assert.match(intent.actor, /^task:.+/);
    const proof: unknown = JSON.parse(
      readFileSync(
        join(config.artifactDir, TURN_EVIDENCE_DIR, intent.writeId, "intent.json"),
        "utf8",
      ),
    );
    assert(isTurnWriteEvidence(proof));
    assert.equal(proof.leaseEpoch, 3);
    assert.equal(proof.parentCallId, "parent-delegate");
    assert.equal(proof.callId, "child-write");
    assert.equal(proof.turnId, intent.turnId);
    assert.equal(proof.actor, intent.actor);
    assert.equal(readFileSync(target, "utf8"), content);

    // 子用量挂在真实父轮次，但不能成为活动分支的一环，也不携带子消息。
    const branch = manager.getBranch();
    assert.deepEqual(
      branch.slice(0, firstBranch.length).map(({ id }) => id),
      firstBranch,
    );
    const users = branch
      .filter((entry) => entry.type === "message")
      .filter(({ message }) => message.role === "user");
    assert.deepEqual(
      users.map(({ message }) => operatorTitleText(message)),
      [parentPrompt, followup],
    );
    assert.equal(users[0]?.id, proof.turnId);
    assert(branch.every(({ type }) => type !== "model_usage"));
    const entries = manager.getEntries();
    const usage = entries
      .filter((entry) => entry.type === "model_usage")
      .filter(({ purpose }) => purpose === "omp-bot:workspace-task");
    assert.deepEqual(
      usage.map(({ parentId, provider, model }) => [parentId, `${provider}/${model}`]),
      [
        [proof.turnId, parentModel],
        [proof.turnId, parentModel],
      ],
    );
    assert.deepEqual(
      entries.filter(({ type }) => type === "model_preset"),
      presets,
    );
    assert.deepEqual(manager.getModelPreset(), { preset });
    assert.equal(native.settings.getModelRole("default"), alternateModel);
    assert.equal(readFileSync(configFile, "utf8"), source);
    const journal = readFileSync(agent.sessionFile, "utf8");
    assert(journal.includes('"purpose":"omp-bot:workspace-task"'));
    assert(!journal.includes('"toolCallId":"child-write"'));
  } finally {
    await agent.dispose();
  }
}
