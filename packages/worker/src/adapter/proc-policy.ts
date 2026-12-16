/** 受管 proc 地址只读开放，副作用必须通过当前 Write 实例的逐次批准。 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { InternalUrlRouter } from "@oh-my-pi/pi-coding-agent/internal-urls/router";
import type { InternalUrl, ProtocolHandler, ResolveContext } from "@oh-my-pi/pi-coding-agent/internal-urls/types";
import { unwrapHashlineHeaderPath } from "@oh-my-pi/pi-coding-agent/tools/hashline-header-path";
import { approvalInvocation, type ApprovalInvocation } from "./approval-scope.ts";
import { stopProcTarget, type ProcStopTarget } from "./proc-target.ts";

interface ApprovedStop {
  /** 真实审批时使用的内部地址。 */ readonly name: string;
  /** 实例身份，不按名称授予后续执行。 */ readonly target: ProcStopTarget;
}

const stops = new WeakMap<ApprovalInvocation, ApprovedStop>();
// Router 为进程级单例。只保存弱引用；即便关会话后迟到的 Shell 写入也不恢复为原生无审批操作。
const sessions = new WeakSet<object>();
const installed = new WeakMap<InternalUrlRouter, ProtocolHandler>();
const invalidWrite = "进程地址只允许写入空内容的 /kill；不支持服务输入或模式变更";

function stopName(url: InternalUrl): string | undefined {
  if ((url.rawPathname ?? url.pathname) !== "/kill" || url.search || url.hash) return;
  const name = url.rawHost;
  if (!name || name === "." || name === ".." || /[/\\]/.test(name)) return;
  return name;
}

/** 使用同一 SDK 正规化规则认出工具参数中的 proc 地址。 */
export function invocationProcUrl(call: ApprovalInvocation): InternalUrl | undefined {
  const raw = call.args?.path;
  if (typeof raw !== "string") return;
  const router = InternalUrlRouter.instance();
  const path = unwrapHashlineHeaderPath(raw);
  if (!router.normalize(path).toLowerCase().startsWith("proc://")) return;
  if (call.tool.name === "write") return router.writeTarget(path)?.url;
  return router.writeTarget(router.split(path).path)?.url;
}

/** 取仅有的可批准动作。原生审批若没有可靠调用身份，地址处理器必定拒绝。 */
export function procStopName(url: InternalUrl, call: ApprovalInvocation): string | undefined {
  if (call.tool.name === "write" && call.args.content === "") return stopName(url);
}

/** 批准属于真实调用对象；路由消费一次后即撤销。 */
export function grantProcStop(call: ApprovalInvocation, name: string, target: ProcStopTarget): void {
  stops.set(call, { name, target });
}

function requireReader(context?: ResolveContext): void {
  const session = context?.session?.getAgentSession?.();
  if (!session || !sessions.has(session) || !context?.session?.getAgentId?.()) {
    throw new Error("读进程地址需要当前受管会话");
  }
}

/** 安装一个覆盖三类调用入口的原生地址门禁，并加入本次实际会话。 */
export function bindProcPolicy(session: AgentSession): void {
  const router = InternalUrlRouter.instance();
  const current = router.getHandler("proc");
  const existing = installed.get(router);
  if (existing) {
    if (current !== existing) throw new Error("进程地址处理器已被替换");
    sessions.add(session);
    return;
  }
  const spec = current?.spec.write;
  if (!current || !spec) throw new Error("SDK 缺少进程地址处理器");
  const handler: ProtocolHandler = {
    scheme: current.scheme,
    spec: {
      ...current.spec,
      write: {
        ...spec,
        tier(url, content) {
          return stopName(url) !== undefined && content === ""
            ? { tier: "exec", policy: "prompt", reason: "停止进程需逐次确认" }
            : { tier: "exec", policy: "deny", reason: invalidWrite };
        },
      },
    },
    promptDoc: current.promptDoc?.bind(current),
    promptReference: current.promptReference?.bind(current),
    locate(url, context, options) {
      requireReader(context);
      return current.locate!(url, context, options);
    },
    readDirectory(url, context) {
      requireReader(context);
      return current.readDirectory!(url, context);
    },
    resolve(url, context) {
      requireReader(context);
      return current.resolve(url, context);
    },
    async write(url, content, context) {
      const name = content === "" ? stopName(url) : undefined;
      if (!name) throw new Error(invalidWrite);
      const call = approvalInvocation("write");
      const session = context?.session?.getAgentSession?.();
      const grant = call && stops.get(call);
      if (!call || grant?.name !== name || context?.toolCall?.id !== call.id || session !== call.session || !sessions.has(session)) {
        throw new Error("未获此次停止操作的明确批准，请使用 Write 单独确认");
      }
      stops.delete(call);
      const text = await stopProcTarget(call.session, name, grant.target, call.live, context.signal);
      return { content: [{ type: "text", text }] };
    },
  };
  router.register(handler);
  installed.set(router, handler);
  sessions.add(session);
}

/** 撤销会话的地址读取和执行权，进程级门禁保持关闭。 */
export function unbindProcPolicy(session: AgentSession): void {
  sessions.delete(session);
}
