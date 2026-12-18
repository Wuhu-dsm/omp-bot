/** 右侧会话概览「目标」分组：列出本会话全部目标、运行态动效与暂停态图标，点击或 /goal show 在统一右侧抽屉新增「目标全貌」标签。 */
import type { GoalHistoryItem, GoalModeStatus } from '@omp-bot/protocol';
import { CheckCircle2, ChevronDown, PauseCircle, XCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Chat } from '../model';
import {
  OV_GOAL_CHEVRON_CLASS,
  OV_GOAL_COUNT_CLASS,
  OV_GOAL_GLYPH_CLASS,
  OV_GOAL_ITEM_CLASS,
  OV_GOAL_LIST_CLASS,
  OV_GOAL_SECTION_CLASS,
  OV_GOAL_SPINNER_ARC_CLASS,
  OV_GOAL_SPINNER_CLASS,
  OV_GOAL_SPINNER_CORE_CLASS,
  OV_GOAL_TAG_CLASS,
  OV_GOAL_TITLE_CLASS,
  OV_GOAL_TOGGLE_CLASS,
} from './goal-overview.styles';

const statusMeta: Record<Exclude<GoalModeStatus, 'inactive'>, { /** 中文状态文案。 */ label: string }> = {
  active: { label: '运行中' },
  guided: { label: '引导访谈中' },
  paused: { label: '已暂停' },
  'budget-limited': { label: '已达预算' },
  complete: { label: '已完成' },
  dropped: { label: '已放弃' },
};

function oneLineSummary(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** 根据目标状态渲染运行中轨道动效、静态暂停圆标或已完成/放弃图标。 */
function GoalStatusGlyph({ status }: { /** 目标状态。 */ status: Exclude<GoalModeStatus, 'inactive'> }) {
  if (status === 'active' || status === 'guided') {
    return (
      <span className={OV_GOAL_GLYPH_CLASS} data-status={status} data-goal-animated="true" aria-hidden="true">
        <svg className={OV_GOAL_SPINNER_CLASS} viewBox="0 0 16 16" fill="none">
          <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.24" strokeWidth="1.7" />
          <path className={OV_GOAL_SPINNER_ARC_CLASS} d="M8 2a6 6 0 0 1 5.7 4.15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle className={OV_GOAL_SPINNER_CORE_CLASS} cx="8" cy="8" r="2.3" fill="currentColor" />
        </svg>
      </span>
    );
  }
  if (status === 'paused' || status === 'budget-limited') {
    return (
      <span className={OV_GOAL_GLYPH_CLASS} data-status={status} data-goal-animated="false" aria-hidden="true">
        <PauseCircle size={15} strokeWidth={1.9} />
      </span>
    );
  }
  if (status === 'complete') {
    return (
      <span className={OV_GOAL_GLYPH_CLASS} data-status={status} data-goal-animated="false" aria-hidden="true">
        <CheckCircle2 size={15} strokeWidth={1.85} />
      </span>
    );
  }
  return (
    <span className={OV_GOAL_GLYPH_CLASS} data-status={status} data-goal-animated="false" aria-hidden="true">
      <XCircle size={15} strokeWidth={1.85} />
    </span>
  );
}

/** 从 chat.goal 提取有序目标列表（兼容仅含活跃快照而尚未附带 history 的旧快照）。 */
export function resolveSessionGoals(chat: Pick<Chat, 'goal'>): GoalHistoryItem[] {
  const goal = chat.goal;
  if (!goal) return [];
  if (goal.history && goal.history.length > 0) return goal.history;
  if (goal.status !== 'inactive' && (goal.objective || goal.status === 'guided')) {
    return [{
      id: goal.id ?? 'guided',
      objective: goal.objective || '引导目标访谈 · 正在澄清目标与验收标准',
      status: goal.status,
      turns: goal.turns,
      tokensUsed: goal.tokensUsed,
      ...(goal.tokenBudget !== undefined ? { tokenBudget: goal.tokenBudget } : {}),
      ...(goal.timeUsedSeconds !== undefined ? { timeUsedSeconds: goal.timeUsedSeconds } : {}),
      ...(goal.updatedAt !== undefined ? { updatedAt: goal.updatedAt } : {}),
    }];
  }
  return [];
}

/** 挂载于右侧 SessionOverview 的「目标」可折叠分组；点击条目或 /goal show 直接在右侧抽屉打开目标全貌标签。 */
export function GoalOverviewSection({ chat, onOpenGoal }: {
  /** 当前会话状态。 */ chat: Pick<Chat, 'goal' | 'goalDetailSeq'>;
  /** 在统一右侧抽屉中打开指定目标全貌标签。 */ onOpenGoal?(item: GoalHistoryItem, source?: HTMLElement): void;
}) {
  const [expanded, setExpanded] = useState(true);
  const lastSeq = useRef(chat.goalDetailSeq ?? 0);
  const items = resolveSessionGoals(chat);

  useEffect(() => {
    const seq = chat.goalDetailSeq ?? 0;
    if (seq <= lastSeq.current) return;
    lastSeq.current = seq;
    if (items.length === 0) return;
    const live = items.find(item => item.id === chat.goal?.id) ?? items[0];
    if (live) onOpenGoal?.(live);
  }, [chat.goalDetailSeq, chat.goal?.id, items, onOpenGoal]);

  if (items.length === 0) {
    return <section className={OV_GOAL_SECTION_CLASS} data-goal-overview aria-label="会话目标">
      <button type="button" className={OV_GOAL_TOGGLE_CLASS} data-goal-overview-toggle aria-expanded="false" disabled>
        <span>目标</span>
        <span className={OV_GOAL_COUNT_CLASS} data-goal-overview-count>0</span>
      </button>
    </section>;
  }

  return (
    <section className={OV_GOAL_SECTION_CLASS} data-goal-overview aria-label="会话目标">
      <button type="button" className={OV_GOAL_TOGGLE_CLASS} data-goal-overview-toggle
        aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>
        <span>目标</span>
        <span className={OV_GOAL_COUNT_CLASS} data-goal-overview-count>{items.length}</span>
        <ChevronDown className={OV_GOAL_CHEVRON_CLASS} size={13} data-expanded={expanded ? 'true' : 'false'} aria-hidden="true" />
      </button>

      {expanded && (
        <ul className={OV_GOAL_LIST_CLASS} data-goal-overview-list>
          {items.map(item => {
            const summary = oneLineSummary(item.objective);
            const meta = statusMeta[item.status];
            const tagText = item.status === 'active'
              ? `${item.turns}轮`
              : item.status === 'paused' ? '暂停'
                : item.status === 'budget-limited' ? '达预算'
                  : item.status === 'guided' ? '访谈' : '';
            return (
              <li key={item.id}>
                <button type="button" className={OV_GOAL_ITEM_CLASS}
                  data-overview-goal-item={item.id}
                  data-goal-status={item.status}
                  title={`${meta.label} · ${summary}`}
                  aria-label={`${meta.label}：${summary}`}
                  onClick={event => onOpenGoal?.(item, event.currentTarget)}>
                  <GoalStatusGlyph status={item.status} />
                  <span className={OV_GOAL_TITLE_CLASS}>{summary}</span>
                  {tagText && <span className={OV_GOAL_TAG_CLASS} data-status={item.status}>{tagText}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
