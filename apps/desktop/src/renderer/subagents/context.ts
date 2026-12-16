/** 主流、审批与侧栏使用同一实例导航，不在各处各建一个弹层。 */
import { createContext, useContext } from 'react';
import type { AgentView, Collaboration } from './model';

export interface SubagentNavigation {
  /** 当前会话的实例和树。 */ view: Collaboration;
  /** 显式打开某一实例，收起后焦点回到入口。 */ open(key: string, source: HTMLElement): void;
  /** SDK 或窗口已经受理本实例的停止。 */ stopping(agent: AgentView): boolean;
  /** 主对话被窄窗或放大视图遮住，不能视为已读。 */ covered: boolean;
}

export const SubagentContext = createContext<SubagentNavigation | null>(null);

/** 消费当前会话的子代理栏导航。 */
export function useSubagents() {
  return useContext(SubagentContext);
}
