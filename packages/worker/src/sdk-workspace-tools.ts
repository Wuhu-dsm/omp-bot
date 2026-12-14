/** 将可信轮次与原生工具调用绑定；模型只提供路径、内容或子任务描述。 */
import { type as schema } from "@oh-my-pi/omptype";
import type { AgentToolResult } from "@oh-my-pi/pi-agent-core";
import type { CustomTool } from "@oh-my-pi/pi-coding-agent/extensibility/custom-tools/types";
import type { ExtensionUIContext } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import type { CreateAgentSessionResult } from "@oh-my-pi/pi-coding-agent/sdk";
import { PLACEHOLDER_RE } from "@oh-my-pi/pi-coding-agent/secrets/placeholder";
import type { TurnOwner } from "@omp-bot/contracts";
import { guardManagedTool, MANAGED_TOOL_NAMES, WORKSPACE_TOOL_NAMES } from "./sdk-tool-policy.js";
import { prepareWorkspaceWritePolicy } from "./sdk-workspace-policy.js";
import type { WorkspaceCall, WorkspaceWrites } from "./workspace-writes.js";

/** 子任务入口接收父调用已捕获的归属和该调用的取消信号。 */
export type DelegateWorkspaceTask = (
  call: WorkspaceCall,
  prompt: string,
  ui: ExtensionUIContext,
  signal?: AbortSignal,
) => Promise<AgentToolResult<unknown>>;

interface PreparedWorkspaceCall {
  /** 启动工具时捕获的真实轮次和调用身份。 */
  readonly call: WorkspaceCall;
  /** 写操作初次核验后，与本次调用绑定的同步配置复核。 */
  readonly assertPolicy?: () => void;
  /** 绑定 SDK 展开前的字符串值；不保留可能被原生包装器就地改写的参数对象。 */
  readonly original: string;
  /** 仅完整写入有正文；删除、委托均不接受该字段。 */
  readonly content?: string;
}

/** 按单个 SDK 实例管理调用绑定；不会把子调用标识或上下文联到另一次会话。 */
export class WorkspaceToolScope {
  readonly #prepared = new Map<string, PreparedWorkspaceCall>();
  #session?: CreateAgentSessionResult["session"];

  constructor(
    private readonly readOwner?: () => TurnOwner | undefined,
    private readonly actor: WorkspaceCall["actor"] = "main",
    private readonly parentCallId: string | null = null,
  ) {}

  /** 原生 gate 始终保留；新工具还必须证明可用的原生用户节点。 */
  attach(result: CreateAgentSessionResult): void {
    const { agent } = result.session;
    this.#session = result.session;
    const nativeToolGate = agent.beforeToolCall;
    agent.beforeToolCall = async (context, signal) => {
      const blocked = guardManagedTool(context);
      if (blocked) return blocked;
      const name = context.tool.name;
      if (WORKSPACE_TOOL_NAMES.includes(name)) {
        const callId = context.toolCall.id;
        const owner = this.readOwner?.();
        if (
          !owner ||
          !callId ||
          callId.length > 256 ||
          this.#prepared.has(callId) ||
          agent.peekLiveSteeredMessages().length !== 0
        ) {
          return { block: true, reason: "无法唯一确认写入所属的已投递用户轮次" };
        }
        const call = { owner, callId, actor: this.actor, parentCallId: this.parentCallId };
        const { path, content, prompt } = context.args;
        if (name === "workspace_write" || name === "workspace_delete") {
          if (
            typeof path !== "string" ||
            (name === "workspace_write" && typeof content !== "string")
          )
            return { block: true, reason: "工作区操作缺少原始参数" };
          const assertPolicy = await prepareWorkspaceWritePolicy(result.session.settings, name);
          signal?.throwIfAborted();
          this.#prepared.set(callId, {
            call,
            assertPolicy,
            original: path,
            ...(typeof content === "string" && name === "workspace_write" && { content }),
          });
        } else if (typeof prompt === "string") {
          this.#prepared.set(callId, { call, original: prompt });
        }
      }
      return nativeToolGate?.(context, signal);
    };
  }

  /** 清除被 SDK 原生审批或中止跳过、未真正执行的准备记录。 */
  endTurn(): void {
    this.#prepared.clear();
  }

  /** 仅消费一次；流结束前实时采纳但还没落节点的输入同样不允许落笔。 */
  #take(callId: string): PreparedWorkspaceCall {
    const prepared = this.#prepared.get(callId);
    this.#prepared.delete(callId);
    if (!prepared || !this.#session || this.#session.agent.peekLiveSteeredMessages().length !== 0) {
      throw new Error("无法唯一确认写入所属的已投递用户轮次");
    }
    return prepared;
  }

  /** 私有执行参数不可用于展示、持久化或委托；必须在路径访问及审批工件生成前拦截。 */
  #assertPublic(original: string | undefined, text: string): void {
    if (original !== text) throw new Error("工作区参数被展开或改写，不能安全转交");
    const boundary = this.#session?.obfuscator;
    if (!boundary?.hasSecrets()) return;
    // 普通输出脱敏关闭时，已登记值和可逆别名仍不能跨出当前会话。
    const redacted = boundary.withOutputRedaction(() => boundary.obfuscate(text));
    if (redacted !== text || boundary.getNamedSecrets().some(({ value }) => text.includes(value)))
      throw new Error("工作区参数含无法安全转交的密钥");
    for (const [alias] of text.matchAll(PLACEHOLDER_RE)) {
      if (boundary.describePlaceholder(alias)) throw new Error("工作区参数含受保护的密钥引用");
    }
  }

  /** 写删路径、正文共用与委托相同的会话秘密边界。 */
  takeWrite(callId: string, path: string, content?: string) {
    const prepared = this.#take(callId);
    const { call, assertPolicy } = prepared;
    if (!assertPolicy) throw new Error("无法核验本次工作区操作的当前配置");
    this.#assertPublic(prepared.original, path);
    if (content !== undefined) this.#assertPublic(prepared.content, content);
    return { call, assertPolicy };
  }

  /** 在父 SDK 的脱敏边界检查已处理参数；只转交可证明安全的原始描述。 */
  takeTask(callId: string, prompt: string): WorkspaceCall {
    const { call, original } = this.#take(callId);
    this.#assertPublic(original, prompt);
    return call;
  }
}

/** 为每个受管 SDK 实例显式重注册安全工具，子任务不注册委托入口。 */
export function workspaceTools(
  scope: WorkspaceToolScope,
  writes: WorkspaceWrites,
  flushOwner: () => Promise<void>,
  delegate?: DelegateWorkspaceTask,
) {
  const write: CustomTool = {
    name: "workspace_write",
    label: "写入工作区文件",
    description: "申请一次人工批准，在现有普通目录内新建或完整覆盖一个项目相对路径的文件。",
    parameters: schema({ path: "string > 0", content: "string" }),
    strict: true,
    approval: "write",
    loadMode: "essential",
    async execute(callId, { path, content }, _update, ctx, signal) {
      const { call, assertPolicy } = scope.takeWrite(callId, path, content);
      await flushOwner();
      const text = await writes.apply(
        call,
        path,
        content,
        ctx.hasUI ? ctx.ui : undefined,
        assertPolicy,
        signal,
      );
      return { content: [{ type: "text", text }], details: null };
    },
  };
  const remove: CustomTool = {
    name: "workspace_delete",
    label: "删除工作区文件",
    description: "申请一次人工批准，删除一个项目相对路径的普通文件；不支持目录。",
    parameters: schema({ path: "string > 0" }),
    strict: true,
    approval: "write",
    loadMode: "essential",
    async execute(callId, { path }, _update, ctx, signal) {
      const { call, assertPolicy } = scope.takeWrite(callId, path);
      await flushOwner();
      const text = await writes.apply(
        call,
        path,
        null,
        ctx.hasUI ? ctx.ui : undefined,
        assertPolicy,
        signal,
      );
      return { content: [{ type: "text", text }], details: null };
    },
  };
  const customTools = [write, remove];
  if (delegate) {
    customTools.push({
      name: "workspace_task",
      label: "委托工作区子任务",
      description: "在同一工作区内运行一个独立的受限子任务；其文件改动仍逐次要求人工批准。",
      parameters: schema({ prompt: "0 < string <= 8192" }),
      strict: true,
      approval: "read",
      loadMode: "essential",
      async execute(callId, { prompt }, _update, ctx, signal) {
        const call = scope.takeTask(callId, prompt);
        if (!ctx.hasUI || !ctx.ui) throw new Error("没有可用的人工交互，未委托工作区子任务");
        await flushOwner();
        return delegate(call, prompt, ctx.ui, signal);
      },
    });
  }
  // 限制模式不会自动启用显式注册的工具，须同时列入原生激活名单。
  return {
    customTools,
    toolNames: [...MANAGED_TOOL_NAMES, ...customTools.map(({ name }) => name)],
  };
}
