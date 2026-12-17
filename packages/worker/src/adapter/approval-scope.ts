/** 用实际的执行器、会话和 UI 标识关联审批，不以模型文本或最近一次调用猜测身份。 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { AgentTool } from "@oh-my-pi/pi-agent-core";
import type { AgentSession, ExtensionUIContext } from "@oh-my-pi/pi-coding-agent";
import { resolveToolCallIntent } from "@oh-my-pi/pi-coding-agent/job-widgets/intent";
import { AstEditScope, bindCodeToolPolicy } from "./ast-edit-scope.ts";
import type { NestedToolObserver } from "./nested-tools.ts";

export interface ApprovalInvocation {
  /** 真实 SDK 会话。 */ readonly session: AgentSession;
  /** 当前执行实例。 */ readonly tool: AgentTool;
  /** SDK 调用标识。 */ readonly id: string;
  /** 嵌套时由 SDK 提供的外层调用，不继承外层的授权。 */ readonly parentId?: string;
  /** 子会话的答复不得读取或写入持久批准。 */ readonly subagent?: true;
  /** 进入原生审批执行器的参数。 */ readonly args: Record<string, unknown>;
  /** 此调用仍能执行或答复。 */ live(): boolean;
  /** 将替代建议只附加到本次拒绝的模型结果。 */ deny(text: string): void;
}

interface ActiveInvocation extends ApprovalInvocation {
  /** 使用该 UI 发起的答复才属于当前执行。 */ readonly ui: ExtensionUIContext;
}
const execution = new AsyncLocalStorage<ActiveInvocation>();
const advice = "\n用户建议：";

/** 只认 SDK 拒绝终态和本次拒绝说明，不把执行错误投影为拒绝。 */
export function isToolDenial(text: string | undefined, name: string): boolean {
  const denial = `Tool call denied by user: ${name}`;
  return text === denial || text?.startsWith(denial + advice) === true;
}

/** 同一策略只包裹每个真实实例一次，停用后连迟到的答复也不能复用。 */
export class ApprovalScope {
  readonly #bound = new WeakSet<AgentTool>();
  readonly #edits = new AstEditScope();
  #session?: AgentSession;
  #ui?: ExtensionUIContext;
  #nested?: NestedToolObserver;

  /** 保存本会话有效执行器并在真正进入 SDK 执行器时关联调用。 */
  public bind(
    session: AgentSession, ui: ExtensionUIContext, tools: readonly AgentTool[],
    subagent?: true, nested?: NestedToolObserver,
  ): void {
    this.#session = session;
    this.#ui = ui;
    if (!subagent) this.#nested = nested;
    const scope = this;
    for (const tool of tools) {
      if (this.#bound.has(tool)) continue;
      bindCodeToolPolicy(session, tool);
      this.#bound.add(tool);
      const execute = tool.execute;
      if (tool.name === "ast_edit") this.#edits.bind(session);
      tool.execute = async function (id, args, signal, update, context) {
        const boundUi = scope.#ui;
        const sessionId = session.sessionId;
        const valid = (): boolean => scope.#session === session && scope.#ui === boundUi &&
          session.sessionId === sessionId && !session.isDisposed && session.getToolByName(tool.name) === tool && !signal?.aborted;
        if (!boundUi || !valid()) throw new Error(`工具执行实例已经失效：${tool.name}`);
        let active = true;
        let alternative: string | undefined;
        // Eval 工具桥在 SDK 运行时附加此字段，公开 AgentToolContext 没有声明它。
        const parentId = context && "parentToolCallId" in context && typeof context.parentToolCallId === "string"
          ? context.parentToolCallId : undefined;
        const call: ActiveInvocation = {
          session, ui: boundUi, tool, id, parentId, subagent,
          args: args as Record<string, unknown>,
          live: () => active && valid(),
          deny(text) { alternative = text; },
        };
        const observer = !subagent && parentId ? scope.#nested : undefined;
        observer?.onStart(call);
        try {
          const result = await execution.run(call, async () => {
            const run = () => execute.call(this, id, args, signal, update, context);
            if (tool.name === "ast_edit") return scope.#edits.apply(call, run);
            const raw = await run();
            // SDK 的搜索后端也可能把请求失败作为普通文本结果返回。
            if (tool.name === "web_search" && raw.details?.error) return { ...raw, isError: true };
            return raw;
          });
          observer?.onEnd(call, result);
          return result;
        } catch (error) {
          const finalError = alternative && error instanceof Error && isToolDenial(error.message, tool.name)
            ? new Error(error.message + advice + alternative) : error;
          observer?.onEnd(call, undefined, finalError);
          throw finalError;
        } finally {
          active = false;
        }
      };
    }
  }

  /** 撤销旧会话的权限上下文；保留实例包装以拒绝迟到执行。 */
  public dispose(): void {
    this.#edits.dispose();
    this.#nested?.clear();
    this.#nested = undefined;
    this.#session = undefined;
    this.#ui = undefined;
  }
}

/** 读取当前栈内活跃的任意真实调用（供 Eval prelude 关联外层 eval 调用）。 */
export function currentInvocation(ui?: ExtensionUIContext): ApprovalInvocation | undefined {
  const call = execution.getStore();
  if (!call?.id || !call.live() || (ui && call.ui !== ui)) return;
  return call;
}

/** 只在已有真实调用的栈内读取身份，没有 ID 的嵌套辅助不得借用外层身份。 */
export function approvalInvocation(name: string, ui?: ExtensionUIContext): ApprovalInvocation | undefined {
  const call = execution.getStore();
  if (!call?.id || !call.live() || call.tool.name !== name || (ui && call.ui !== ui)) return;
  return call;
}

/** 原生对话中的意图只用于显示，嵌套调用不借用父工具的意图。 */
export function approvalIntent(call: ApprovalInvocation): string | undefined {
  return call.parentId ? undefined : resolveToolCallIntent(call.session.messages, call.id);
}
