/** 右侧抽屉「目标全貌」内嵌视图：替代原独立居中弹窗，在抽屉 Tab 内查看与控制目标。 */
import type { GoalModeStatus } from '@omp-bot/protocol';
import { Check, CheckCircle2, Copy, PauseCircle, XCircle } from 'lucide-react';
import { useState } from 'react';
import type { Chat } from '../model';
import { useWorkbench } from '../store';
import { GoalBudgetEditor } from '../workflow/goal-budget-editor';
import { resolveSessionGoals } from '../workflow/goal-overview';
import {
  OV_GOAL_GLYPH_CLASS,
  OV_GOAL_SPINNER_ARC_CLASS,
  OV_GOAL_SPINNER_CLASS,
  OV_GOAL_SPINNER_CORE_CLASS,
  WF_GOAL_COPY_BTN_CLASS,
  WF_GOAL_DIALOG_BODY_CLASS,
  WF_GOAL_DIALOG_LABEL_CLASS,
  WF_GOAL_DIALOG_METRICS_CLASS,
} from '../workflow/goal-overview.styles';
import {
  WF_POP_BAR_CLASS,
  WF_POP_BAR_FILL_CLASS,
  WF_POP_BTN_CLASS,
  WF_POP_BTN_DANGER_CLASS,
  WF_POP_METRIC_CLASS,
  WF_POP_PILL_CLASS,
} from '../workflow/styles';
import { RD_PANE_SCROLL_CLASS, RD_PANE_SUBHEAD_CLASS } from './styles';

const statusMeta: Record<Exclude<GoalModeStatus, 'inactive'>, { /** 中文状态文案。 */ label: string; /** 徽标色阶。 */ tone?: 'warn' | 'violet' | 'muted' }> = {
  active: { label: '运行中' },
  guided: { label: '引导访谈中', tone: 'violet' },
  paused: { label: '已暂停', tone: 'warn' },
  'budget-limited': { label: '已达预算', tone: 'warn' },
  complete: { label: '已完成' },
  dropped: { label: '已放弃', tone: 'muted' },
};

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return String(tokens);
}

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem ? `${m} 分 ${rem} 秒` : `${m} 分钟`;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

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
    return <span className={OV_GOAL_GLYPH_CLASS} data-status={status}><PauseCircle size={15} strokeWidth={1.9} /></span>;
  }
  if (status === 'complete') {
    return <span className={OV_GOAL_GLYPH_CLASS} data-status={status}><CheckCircle2 size={15} strokeWidth={1.85} /></span>;
  }
  return <span className={OV_GOAL_GLYPH_CLASS} data-status={status}><XCircle size={15} strokeWidth={1.85} /></span>;
}

/** 渲染于统一右侧抽屉内的目标全貌与控制面板。 */
export function GoalDetailPane({ chat, goalId }: {
  /** 当前会话。 */ chat: Pick<Chat, 'goal'>;
  /** 要展示的目标标识。 */ goalId: string;
}) {
  const [dropConfirm, setDropConfirm] = useState(false);
  const [budgetEditing, setBudgetEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const items = resolveSessionGoals(chat);
  const selected = items.find(item => item.id === goalId) ?? items[0];

  if (!selected) {
    return <div className={RD_PANE_SCROLL_CLASS} data-goal-detail-pane="">
      <p className="m-0 text-ink-muted text-[13px]">当前会话暂无目标记录。</p>
    </div>;
  }

  const isCurrentLive = Boolean(
    chat.goal
    && (chat.goal.status === 'active' || chat.goal.status === 'paused' || chat.goal.status === 'budget-limited' || chat.goal.status === 'guided')
    && (selected.id === chat.goal.id || (chat.goal.status === 'guided' && selected.id === 'guided')),
  );
  const budgetPct = selected.tokenBudget && selected.tokenBudget > 0
    ? Math.min(100, Math.round((selected.tokensUsed / selected.tokenBudget) * 100))
    : undefined;

  return <div className={RD_PANE_SCROLL_CLASS} data-goal-detail-pane="" data-goal-detail-status={selected.status}>
    <div className={RD_PANE_SUBHEAD_CLASS}>
      <GoalStatusGlyph status={selected.status} />
      <h3 className="m-0 text-[14px] font-semibold text-ink">目标全貌</h3>
      <span className={WF_POP_PILL_CLASS} data-tone={statusMeta[selected.status].tone}>
        {statusMeta[selected.status].label}
      </span>
    </div>

    <div className={WF_GOAL_DIALOG_LABEL_CLASS}>
      <span>目标描述与验收条件</span>
      <button type="button" className={WF_GOAL_COPY_BTN_CLASS} onClick={() => {
        void navigator.clipboard?.writeText(selected.objective);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      }}>
        {copied ? <><Check size={12} />已复制</> : <><Copy size={12} />复制全文</>}
      </button>
    </div>
    <pre className={WF_GOAL_DIALOG_BODY_CLASS} data-goal-detail-objective="">{selected.objective}</pre>

    <div className={WF_GOAL_DIALOG_METRICS_CLASS}>
      <div className={WF_POP_METRIC_CLASS}><span>已执行轮次</span><strong>第 {selected.turns} 轮</strong></div>
      <div className={WF_POP_METRIC_CLASS}>
        <span>词元消耗</span>
        <strong>
          {formatCompactTokens(selected.tokensUsed)}
          {selected.tokenBudget ? ` / ${formatCompactTokens(selected.tokenBudget)}` : ''}
        </strong>
      </div>
      {selected.timeUsedSeconds !== undefined && selected.timeUsedSeconds > 0 && (
        <div className={WF_POP_METRIC_CLASS}><span>累计耗时</span><strong>{formatDuration(selected.timeUsedSeconds)}</strong></div>
      )}
      {selected.updatedAt !== undefined && (
        <div className={WF_POP_METRIC_CLASS}><span>最近更新</span><strong>{formatTime(selected.updatedAt)}</strong></div>
      )}
    </div>

    {budgetPct !== undefined && (
      <div className={WF_POP_BAR_CLASS} aria-label={`词元预算已用 ${budgetPct}%`}>
        <div className={WF_POP_BAR_FILL_CLASS} style={{ width: `${budgetPct}%` }} />
      </div>
    )}

    {isCurrentLive && selected.status !== 'guided' && budgetEditing && (
      <GoalBudgetEditor
        currentBudget={selected.tokenBudget}
        onSave={value => useWorkbench.getState().goalBudget(value)}
        onCancel={() => setBudgetEditing(false)}
      />
    )}

    {isCurrentLive && (
      <div className="flex items-center gap-2 pt-2 border-t border-hairline">
        {selected.status !== 'guided' && !dropConfirm && (
          <>
            <button type="button" className={WF_POP_BTN_CLASS} data-goal-detail-toggle-pause="" onClick={() => {
              const state = useWorkbench.getState();
              void (selected.status === 'active' ? state.goalPause() : state.goalResume());
            }}>
              {selected.status === 'active' ? '暂停目标' : '继续目标'}
            </button>
            <button type="button" className={WF_POP_BTN_CLASS} data-goal-detail-edit-budget="" onClick={() => setBudgetEditing(prev => !prev)}>
              调整预算
            </button>
            <button type="button" className={WF_POP_BTN_DANGER_CLASS} data-goal-detail-ask-drop="" onClick={() => { setBudgetEditing(false); setDropConfirm(true); }}>
              放弃目标
            </button>
          </>
        )}
        {selected.status === 'guided' && !dropConfirm && (
          <button type="button" className={WF_POP_BTN_DANGER_CLASS} onClick={() => setDropConfirm(true)}>取消访谈</button>
        )}
        {dropConfirm && (
          <>
            <button type="button" className={WF_POP_BTN_CLASS} onClick={() => setDropConfirm(false)}>取消</button>
            <button type="button" className={WF_POP_BTN_DANGER_CLASS} data-goal-detail-confirm-drop="" onClick={() => {
              void useWorkbench.getState().goalDrop();
              setDropConfirm(false);
            }}>确认放弃</button>
          </>
        )}
      </div>
    )}
  </div>;
}
