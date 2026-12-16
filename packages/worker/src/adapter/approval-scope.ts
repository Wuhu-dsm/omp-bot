/** 为桌面审批关联真实工具调用；权限裁决、强制询问和工具执行仍由 SDK 完成。 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { resolveToolCallIntent } from "@oh-my-pi/pi-coding-agent/job-widgets/intent";
import { getApprovalGrants } from "@oh-my-pi/pi-coding-agent/tools/approval-cache";

interface Invocation {
  /** 本次调用所属的真实会话。 */ session: AgentSession;
  /** 与模型发出的工具块对应的标识。 */ id: string;
  /** 已注册的工具名。 */ name: string;
  /** 进入审批执行器的参数，不从展示文本反推。 */ args: Record<string, unknown>;
  /** 用户主动拒绝时希望交给助手的替代做法。 */ alternative?: string;
}

// approve 只收到展示摘要，不携带调用 ID。并行工具不能共享一个“当前命令”槽位。
const executing = new AsyncLocalStorage<Invocation>();
const advice = "\n用户建议：";

/** 只认 SDK 拒绝终态和该终态附带的说明，不把普通失败投影为拒绝。 */
export function isToolDenial(text: string | undefined, name: string): boolean {
  const denial = `Tool call denied by user: ${name}`;
  return text === denial || text?.startsWith(denial + advice) === true;
}

/** 在当前会话注册的执行入口外关联参数，保留原审批执行器及其接收者。 */
export function bindApprovalScope(session: AgentSession, names: readonly string[]): void {
  for (const name of names) {
    const tool = session.getToolByName(name);
    if (!tool) continue;
    const execute = tool.execute;
    tool.execute = async function (id, args, signal, update, context) {
      const call: Invocation = { session, id, name, args: args as Record<string, unknown> };
      try {
        return await executing.run(call, () => execute.call(this, id, args, signal, update, context));
      } catch (error) {
        // 拒绝说明属于这一次工具结果，不能作为新的用户消息插入后续轮次。
        if (call.alternative && error instanceof Error && isToolDenial(error.message, name)) {
          throw new Error(error.message + advice + call.alternative);
        }
        throw error;
      }
    };
  }
}

/** 只在对应调用栈内取原始参数，避免嵌套工具借用外层调用的身份。 */
export function approvalInvocation(name: string) {
  const call = executing.getStore();
  if (!call || call.name !== name) return;
  const { session, id, args } = call;
  const cwd = session.sessionManager.getCwd();
  return {
    /** 调用标识仅用于归并审批与对应的执行行。 */
    id, args, cwd,
    intent: resolveToolCallIntent(session.messages, id),
    deny(text: string) { call.alternative = text; },
    // SDK 的工具级 session 会覆盖不同参数；改用同一授权库的独立精确键，命中也只答复 once。
    exactGrant() {
      const grants = getApprovalGrants(session.settings.getAgentDir(), session.sessionManager.getSessionId());
      const operation = name === "bash" ? [args.command, args.pty, args.name, args.ready, args.notify, args.timeout] :
        name === "eval" ? [args.language, args.code, args.reset, args.timeout] : args;
      const targets = session.getToolByName(name)?.approvalCacheTargets?.(args);
      const key = "omp-bot:call:" + createHash("sha256").update(JSON.stringify([cwd, name, operation, targets])).digest("hex");
      return {
        approved: grants.present([key]).has(key),
        remember(always: boolean) { grants.record(key, name, always ? "global" : "session"); },
      };
    },
  };
}
