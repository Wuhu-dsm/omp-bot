/** 会话概览「目标」分组：列出本会话全部目标，点击条目打开对应的抽屉标签。 */
import type { GoalHistoryItem } from '@omp-bot/protocol';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import type { Chat } from '../model';
import { resolveSessionGoals } from './goals';
import { GoalStatusGlyph, goalStatus } from './goal-status';
import {
  OV_GOAL_CHEVRON_CLASS,
  OV_GOAL_COUNT_CLASS,
  OV_GOAL_ITEM_CLASS,
  OV_GOAL_LIST_CLASS,
  OV_GOAL_SECTION_CLASS,
  OV_GOAL_TAG_CLASS,
  OV_GOAL_TITLE_CLASS,
  OV_GOAL_TOGGLE_CLASS,
} from './goal-overview.styles';

/** 折叠只影响列表展示，不参与命令或胶囊的打开动作。 */
export function GoalOverviewSection({ chat, onOpenGoal }: {
  /** 当前会话状态。 */ chat: Pick<Chat, 'goal'>;
  /** 在统一右侧抽屉中打开指定目标全貌标签。 */ onOpenGoal(item: GoalHistoryItem): void;
}) {
  const [expanded, setExpanded] = useState(true);
  const items = resolveSessionGoals(chat);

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
            const summary = item.objective.replace(/\s+/g, ' ').trim();
            const meta = goalStatus[item.status];
            const tagText = item.status === 'active' ? `${item.turns}轮` : meta.tag;
            return (
              <li key={item.id}>
                <button type="button" className={OV_GOAL_ITEM_CLASS}
                  data-overview-goal-item={item.id}
                  data-goal-status={item.status}
                  title={`${meta.label} · ${summary}`}
                  aria-label={`${meta.label}：${summary}`}
                  onClick={() => onOpenGoal(item)}>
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
