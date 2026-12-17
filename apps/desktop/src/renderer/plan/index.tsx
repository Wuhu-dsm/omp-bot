/** 计划模式前端模块出口：右侧抽屉、概览摘要行与对话流提案卡片。 */
import { Lightbulb } from 'lucide-react';
import type { PlanModeSnapshot } from '@omp-bot/protocol';
import { useWorkbench } from '../store';
export { PlanDrawer } from './drawer';

/** 会话概览中的轻量计划入口行。 */
export function PlanSummary({ plan, onOpen }: {
  /** 当前会话计划快照。 */ plan: PlanModeSnapshot;
  /** 打开右侧计划抽屉。 */ onOpen(source: HTMLElement): void;
}) {
  const status = plan.status === 'reviewing' ? '待审阅' : plan.status === 'planning' ? '规划中' : '已批准';
  return <button type="button" className="pl-summary" data-plan-summary="" onClick={e => onOpen(e.currentTarget)}>
    <Lightbulb size={15} aria-hidden="true" />
    <span className="pl-summary-label">{plan.title || '计划草案'}</span>
    <small>{status}</small>
  </button>;
}

/** 对话流内 propose 工具调用完成后的克制提案摘要卡。 */
export function PlanProposeCard({ title, filePath, pending }: {
  /** 计划标题。 */ title: string;
  /** 计划文件路径。 */ filePath?: string;
  /** 当前是否待用户审阅。 */ pending: boolean;
}) {
  return <div className="pl-stream-card" data-plan-propose-card="">
    <div className="pl-stream-info">
      <div className="pl-stream-title">
        <Lightbulb size={15} aria-hidden="true" />
        <span>{title}</span>
      </div>
      <div className="pl-stream-sub">{filePath || 'local://PLAN.md'} · {pending ? '待审阅' : '已提交计划审阅'}</div>
    </div>
    <button type="button" className="pl-stream-btn" onClick={() => useWorkbench.getState().planOpenDrawer()}>
      {pending ? '查看审阅' : '查看计划'}
    </button>
  </div>;
}
