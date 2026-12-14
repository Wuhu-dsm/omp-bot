/** 隔离离线 SDK 流：真实实时采纳、原生轮次关联、文件审批与守卫落笔。 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { StreamFn } from "@oh-my-pi/pi-agent-core";
import { type AssistantMessage, createAssistantMessageEventStream } from "@oh-my-pi/pi-ai";
import { createNoOpUIContext } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/noop-ui-context";
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import {
  type FileIntent,
  isTurnWriteEvidence,
  type ManagedSession,
  type ReportedOperationStatus,
  TURN_EVIDENCE_DIR,
} from "@omp-bot/contracts";
import type { ManagedWriteChannel } from "../channel.js";
import { openOfflineAgent } from "./offline-agent.js";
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

/** 子任务真实使用第二个原生 SDK，继承批准和租约，但不能递归委托。 */
export async function probeWorkspaceChild(config: ManagedSession): Promise<void> {
  const intents: FileIntent[] = [];
  const outcomes: ReportedOperationStatus[] = [];
  const channel: ManagedWriteChannel = {
    leaseEpoch: 3,
    async requestPermit(intent) {
      intents.push(intent);
    },
    report(_id, status) {
      outcomes.push(status);
    },
    disconnect() {
      assert.fail("子任务确定的写入不应断联");
    },
  };
  let enteredChild = false;
  const streamFn: StreamFn = (model, context, options) => {
    const last = context.messages.at(-1);
    if (last?.role !== "user" && last?.role !== "developer") {
      return offlineReply(model, context, options);
    }
    const stream = createAssistantMessageEventStream();
    const message = offlineAssistant(model, "toolUse");
    stream.push({ type: "start", partial: message });
    if (JSON.stringify(last.content).includes("工作区子任务离线请求")) {
      assert.equal(last.role, "developer");
      enteredChild = true;
      const shown = context.tools?.map(({ name }) => name) ?? [];
      assert(shown.includes("workspace_write") && shown.includes("ask"));
      assert(!shown.includes("workspace_task") && !shown.includes("task"));
      emitWrite(stream, message, "child-write", "委托产物.txt", "子任务实际写入\n");
    } else {
      const call = {
        type: "toolCall" as const,
        id: "parent-delegate",
        name: "workspace_task",
        arguments: { prompt: "工作区子任务离线请求" },
      };
      message.content.push(call);
      stream.push({ type: "toolcall_start", contentIndex: 0, partial: message });
      stream.push({ type: "toolcall_end", contentIndex: 0, toolCall: call, partial: message });
      stream.push({ type: "done", reason: "toolUse", message });
    }
    return stream;
  };
  const events: AgentSessionEvent[] = [];
  const agent = await openOfflineAgent(
    config,
    () => {},
    (event) => events.push(event),
    () => {},
    streamFn,
    undefined,
    channel,
  );
  try {
    await agent.setToolUIContext(
      {
        ...createNoOpUIContext(() => false),
        approve: async ({ full }) => {
          assert.match(full, /子任务实际写入/);
          return "once";
        },
      },
      true,
    );
    assert.equal(
      await agent.execute({ type: "send_prompt", text: "委托并检查文件写入" }),
      "completed",
    );
    assert(
      enteredChild,
      JSON.stringify(events.filter((event) => event.type === "tool_execution_end")),
    );
    assert.deepEqual(outcomes, ["completed"]);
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
    assert.equal(readFileSync(join(config.cwd, "委托产物.txt"), "utf8"), "子任务实际写入\n");
    const journal = readFileSync(agent.sessionFile, "utf8");
    assert(journal.includes('"purpose":"omp-bot:workspace-task"'));
    assert(
      journal
        .split("\n")
        .some(
          (line) => line.includes(`"id":"${proof.turnId}"`) && line.includes("委托并检查文件写入"),
        ),
    );
  } finally {
    await agent.dispose();
  }
}
