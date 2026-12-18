/** 概览和目标全貌使用同一份状态文案与图标；旧记录没有运行或放弃的含义。 */
import type { GoalHistoryItem } from '@omp-bot/protocol';
import { CheckCircle2, History, PauseCircle, XCircle } from 'lucide-react';
import {
  OV_GOAL_GLYPH_CLASS, OV_GOAL_SPINNER_ARC_CLASS, OV_GOAL_SPINNER_CLASS, OV_GOAL_SPINNER_CORE_CLASS,
} from './goal-overview.styles';

type Status = GoalHistoryItem['status'];

/** 目标状态的完整说明、概览短标签和详情色阶。 */
export const goalStatus: Record<Status, {
  /** 可访问名称与详情标题。 */ label: string;
  /** 概览中与正文并列的短标签。 */ tag?: string;
  /** 详情徽标色阶。 */ tone?: 'warn' | 'violet' | 'muted';
}> = {
  active: { label: '运行中' },
  guided: { label: '引导访谈中', tag: '访谈', tone: 'violet' },
  paused: { label: '已暂停', tag: '暂停', tone: 'warn' },
  'budget-limited': { label: '已达预算', tag: '达预算', tone: 'warn' },
  complete: { label: '已完成' },
  dropped: { label: '已放弃', tone: 'muted' },
  history: { label: '仅历史', tag: '仅历史', tone: 'muted' },
};

/** 只有运行和引导状态显示动态轨道。 */
export function GoalStatusGlyph({ status }: { /** 当前记录的展示状态。 */ status: Status }) {
  const animated = status === 'active' || status === 'guided';
  const Icon = status === 'complete' ? CheckCircle2 : status === 'dropped' ? XCircle : status === 'history' ? History : PauseCircle;
  return (
    <span className={OV_GOAL_GLYPH_CLASS} data-status={status} data-goal-animated={animated} aria-hidden="true">
      {animated ? (
        <svg className={OV_GOAL_SPINNER_CLASS} viewBox="0 0 16 16" fill="none">
          <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.24" strokeWidth="1.7" />
          <path className={OV_GOAL_SPINNER_ARC_CLASS} d="M8 2a6 6 0 0 1 5.7 4.15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle className={OV_GOAL_SPINNER_CORE_CLASS} cx="8" cy="8" r="2.3" fill="currentColor" />
        </svg>
      ) : <Icon size={15} strokeWidth={Icon === PauseCircle ? 1.9 : 1.85} />}
    </span>
  );
}
