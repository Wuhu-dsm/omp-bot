/** 子任务是真实内存 SDK 会话；它不持有独立租约，不发现任何第三方工具。 */
import { randomUUID } from "node:crypto";
import type { StreamFn } from "@oh-my-pi/pi-agent-core";
import { ThinkingLevel } from "@oh-my-pi/pi-agent-core/thinking";
import { routedModelsAreEqual } from "@oh-my-pi/pi-catalog/models";
import {
  type CreateAgentSessionOptions,
  type CreateAgentSessionResult,
  createAgentSession,
} from "@oh-my-pi/pi-coding-agent/sdk";
import { USER_INTERRUPT_LABEL } from "@oh-my-pi/pi-coding-agent/session/messages";
import { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import { bindSdkUi } from "./sdk-ui.js";
import {
  type DelegateWorkspaceTask,
  WorkspaceToolScope,
  workspaceTools,
} from "./sdk-workspace-tools.js";
import type { WorkspaceWrites } from "./workspace-writes.js";

const taskTime = 180_000;
const taskRequests = 8;
const taskOutput = 16_384;

/** 绑定独立 child actor，限定同模型、同工作区、同 UI、无递归且可被父运行中断。 */
export function workspaceTaskRunner(
  parentOptions: CreateAgentSessionOptions,
  readParent: () => CreateAgentSessionResult,
  writes: WorkspaceWrites,
  flushOwner: () => Promise<void>,
  streamFn?: StreamFn,
): DelegateWorkspaceTask {
  let running = false;
  return async (call, prompt, ui, parentSignal) => {
    if (running) throw new Error("此工作区会话已有一个活动子任务");
    parentSignal?.throwIfAborted();
    const { session: parent } = readParent();
    const model = parent.model;
    if (!model) throw new Error("子任务需要父会话已有的模型");
    const usageOwner = { sessionId: parent.sessionId, parentId: call.owner.turnId };
    const taskId = randomUUID();
    const actor = `task:${taskId}` as const;
    const cwd = parentOptions.cwd;
    const manager = SessionManager.inMemory(cwd);
    manager.adoptArtifactManager(parent.sessionManager.getArtifactManager());
    const scope = new WorkspaceToolScope(() => call.owner, actor, call.callId);
    const time = AbortSignal.timeout(taskTime);
    const signal = parentSignal ? AbortSignal.any([parentSignal, time]) : time;
    let child: CreateAgentSessionResult["session"] | undefined;
    let unsubscribe: (() => void) | undefined;
    let aborting: Promise<void> | undefined;
    const abort = () => {
      aborting ??= child?.abort({ reason: USER_INTERRUPT_LABEL });
    };
    let requests = 0;
    running = true;
    try {
      const result = await createAgentSession({
        ...parentOptions,
        // 合成委托不重新分类。没有有效等级也要显式继承，否则 SDK 会重选模型默认值。
        thinkingLevel: parent.thinkingLevel ?? ThinkingLevel.Inherit,
        // 只设 taskDepth 仍会注册成 Main，并在退出时注销父会话的进程身份。
        agentId: taskId,
        parentTaskPrefix: taskId,
        expectedAgentRef: null,
        model: { ...model, maxTokens: Math.min(model.maxTokens ?? 4096, 4096) },
        modelRegistry: parent.modelRegistry,
        sessionManager: manager,
        ...workspaceTools(scope, writes, flushOwner),
        taskDepth: 1,
        deadline: Date.now() + taskTime,
        assertDispatchModel(next) {
          signal.throwIfAborted();
          parentOptions.assertDispatchModel?.(next);
          if (!routedModelsAreEqual(next, model) || ++requests > taskRequests) {
            throw new Error("子任务超出允许的模型或请求次数");
          }
        },
      });
      child = result.session;
      if (!routedModelsAreEqual(child.model, model)) throw new Error("子任务未使用父会话模型");
      if (streamFn) child.agent.streamFn = streamFn;
      child.disableStopTimeTodoReminders();
      scope.attach(result);
      unsubscribe = child.subscribe((event) => {
        if (event.type === "turn_end" || event.type === "agent_end") scope.endTurn();
      });
      signal.addEventListener("abort", abort, { once: true });
      signal.throwIfAborted();
      await bindSdkUi(result, ui, true);
      signal.throwIfAborted();
      const accepted = await child.prompt(prompt, {
        synthetic: true,
        attribution: "agent",
        throwOnDrop: true,
        expandPromptTemplates: false,
        runCommands: false,
      });
      if (!accepted) throw new Error("原生子任务没有接收委托");
      await child.waitForIdle();
      await child.waitForRunEnd();
      signal.throwIfAborted();
      const final = child.agent.state.messages.findLast((message) => message.role === "assistant");
      if (final?.role !== "assistant" || final.stopReason !== "stop")
        throw new Error("子任务没有正常结束");
      let text = "";
      for (const item of final.content) {
        if (item.type !== "text") continue;
        text += item.text.slice(0, taskOutput - text.length);
        if (text.length >= taskOutput) break;
      }
      const usage = manager.getUsageStatistics();
      return {
        content: [{ type: "text", text: text || "工作区子任务已结束，没有文本结果。" }],
        details: {
          actor,
          workspaceTaskUsage: {
            input: usage.input,
            output: usage.output,
            cacheRead: usage.cacheRead,
            cacheWrite: usage.cacheWrite,
            totalTokens: usage.totalTokens,
            cost: usage.cost,
          },
        },
      };
    } finally {
      signal.removeEventListener("abort", abort);
      unsubscribe?.();
      try {
        await aborting;
        if (child) {
          parentOptions.assertDispatchModel?.(model);
          // 包括已失败或中断但确实有用量的请求；只写计费字段，不移动父叶节点。
          for (const entry of manager.getEntries()) {
            const usageEntry =
              entry.type === "model_usage"
                ? entry
                : entry.type === "message" && entry.message.role === "assistant"
                  ? entry.message
                  : undefined;
            if (usageEntry?.usage) {
              const { api, provider, model: usedModel, usage, stopReason } = usageEntry;
              parent.sessionManager.appendModelUsage(
                {
                  purpose: "omp-bot:workspace-task",
                  api,
                  provider,
                  model: usedModel,
                  usage,
                  stopReason,
                },
                usageOwner,
              );
            }
          }
        }
      } finally {
        try {
          if (child) await child.dispose();
          else await manager.close();
        } finally {
          running = false;
        }
      }
    }
  };
}
