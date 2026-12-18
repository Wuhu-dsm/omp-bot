/** 顾问只使用独立 SDK 工具实例；不会借用主轮或其他顾问的批准。 */
import type { AgentSession, CreateAgentSessionOptions } from '@oh-my-pi/pi-coding-agent';
import { redactSdkText } from './session-events.ts';
import { approvalDetails } from './tool-approval.ts';
import type { UiRequestSender } from './ui-bridge.ts';
import { toolAction } from './tool-policy.ts';

const once = '仅允许这一次';
const deny = '拒绝';
// 会调用主会话服务、嵌套执行器或计算机控制的工具不属于顾问的审批边界。
const localTools = ['read', 'grep', 'glob', 'find', 'ast_grep', 'write', 'edit'] as const;

/** SDK 只在真实工具进入审批经纪人后调用此通道，所有有副作用的调用逐次确认。 */
export function advisorToolPolicy(send: UiRequestSender, getSession: () => AgentSession): NonNullable<CreateAgentSessionOptions['advisorToolPolicy']> {
  return {
    names: localTools,
    approve(advisorName, toolName) {
      return async (prompt, opts) => {
        const signal = opts?.signal;
        const session = getSession();
        if (!signal || signal.aborted || session.isDisposed || session.isAborting || session.isSessionTransitioning) return 'deny';
        const name = redactSdkText(advisorName, session);
        const full = redactSdkText(prompt.full, session);
        const detail = approvalDetails(full, false);
        const action = toolAction(toolName) ?? `使用工具 ${toolName}`;
        const target = /^(?:文件|路径)：([^\n]+)/m.exec(detail)?.[1];
        const response = await send({
          method: 'select', title: `允许顾问${action}？`, message: detail,
          options: [once, deny],
          meta: { kind: 'approval', approval: true, advisor: name, sourceLabel: `来自审阅顾问 · ${name}`,
            toolName, target, cwd: redactSdkText(session.sessionManager.getCwd(), session), scopes: ['once', 'deny'] },
        }, signal);
        return !signal.aborted && !session.isDisposed && !session.isAborting && !session.isSessionTransitioning &&
          !response.cancelled && response.value === once ? 'once' : 'deny';
      };
    },
  };
}
