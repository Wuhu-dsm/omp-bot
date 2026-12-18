/** 右侧会话概览「目标」分组：列出本会话全部目标、运行态动效与暂停态图标，点击弹出目标全貌。 */
import type { GoalHistoryItem, GoalModeStatus } from '@omp-bot/protocol';
import { Check, CheckCircle2, ChevronDown, Copy, PauseCircle, X, XCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Dialog } from '../components/ui';
import type { Chat } from '../model';
import { useWorkbench } from '../store';
import { GoalBudgetEditor } from './goal-budget-editor';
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
  WF_GOAL_COPY_BTN_CLASS,
  WF_GOAL_DIALOG_BODY_CLASS,
  WF_GOAL_DIALOG_CLASS,
  WF_GOAL_DIALOG_CLOSE_CLASS,
  WF_GOAL_DIALOG_FOOTER_CLASS,
  WF_GOAL_DIALOG_HEAD_CLASS,
  WF_GOAL_DIALOG_LABEL_CLASS,
  WF_GOAL_DIALOG_METRICS_CLASS,
  WF_GOAL_DIALOG_OVERLAY_CLASS,
  WF_GOAL_DIALOG_TITLE_CLASS,
} from './goal-overview.styles';
import {
  WF_POP_BAR_CLASS,
  WF_POP_BAR_FILL_CLASS,
  WF_POP_BTN_CLASS,
  WF_POP_BTN_DANGER_CLASS,
  WF_POP_METRIC_CLASS,
  WF_POP_PILL_CLASS,
} from './styles';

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

/** 挂载于右侧 SessionOverview 的「目标」可折叠分组与点击全貌弹窗；无目标时自动隐藏。 */
export function GoalOverviewSection({ chat }: { /** 当前会话状态。 */ chat: Pick<Chat, 'goal' | 'goalDetailSeq'> }) {
  const [expanded, setExpanded] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dropConfirm, setDropConfirm] = useState(false);
  const [budgetEditing, setBudgetEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const lastSeq = useRef(chat.goalDetailSeq ?? 0);

  const items = resolveSessionGoals(chat);

  useEffect(() => {
    const seq = chat.goalDetailSeq ?? 0;
    if (seq <= lastSeq.current) return;
    lastSeq.current = seq;
    if (items.length === 0) return;
    setExpanded(true);
    const live = items.find(item => item.id === chat.goal?.id) ?? items[0];
    if (live) {
      setSelectedId(live.id);
      setDropConfirm(false);
      setBudgetEditing(false);
      setCopied(false);
    }
  }, [chat.goalDetailSeq, chat.goal?.id, items]);
  if (items.length === 0) {
    return <section className={OV_GOAL_SECTION_CLASS} data-goal-overview aria-label="会话目标">
      <button type="button" className={OV_GOAL_TOGGLE_CLASS} data-goal-overview-toggle aria-expanded="false" disabled>
        <span>目标</span>
        <span className={OV_GOAL_COUNT_CLASS} data-goal-overview-count>0</span>
      </button>
    </section>;
  }

  const selected = selectedId ? items.find(item => item.id === selectedId) : undefined;
  const isCurrentLive = Boolean(
    selected
    && chat.goal
    && (chat.goal.status === 'active' || chat.goal.status === 'paused' || chat.goal.status === 'budget-limited' || chat.goal.status === 'guided')
    && (selected.id === chat.goal.id || (chat.goal.status === 'guided' && selected.id === 'guided')),
  );
  const budgetPct = selected?.tokenBudget && selected.tokenBudget > 0
    ? Math.min(100, Math.round((selected.tokensUsed / selected.tokenBudget) * 100))
    : undefined;

  const closeDialog = () => {
    setSelectedId(null);
    setDropConfirm(false);
    setBudgetEditing(false);
    setCopied(false);
  };

  return (
    <section className={OV_GOAL_SECTION_CLASS} data-goal-overview aria-label="会话目标">
      <button type="button" className={OV_GOAL_TOGGLE_CLASS} data-goal-overview-toggle aria-expanded={expanded}
        onClick={() => setExpanded(prev => !prev)}>
        <span>目标</span>
        <span className={OV_GOAL_COUNT_CLASS} data-goal-overview-count>{items.length}</span>
        <ChevronDown size={13} className={OV_GOAL_CHEVRON_CLASS} aria-hidden="true" />
      </button>

      {expanded && (
        <ul className={OV_GOAL_LIST_CLASS}>
          {items.map(item => {
            const meta = statusMeta[item.status];
            const summary = oneLineSummary(item.objective);
            const showTag = item.status === 'active' || item.status === 'paused' || item.status === 'budget-limited' || item.status === 'guided';
            const tagText = item.status === 'active'
              ? (item.turns > 0 ? `${item.turns}轮` : '运行中')
              : meta.label;
            return (
              <li key={item.id}>
                <button type="button" className={OV_GOAL_ITEM_CLASS} data-overview-goal-item={item.id}
                  data-goal-status={item.status} title={`${meta.label} · ${summary}`}
                  aria-label={`${meta.label}：${summary}`}
                  onClick={() => { setSelectedId(item.id); setDropConfirm(false); setBudgetEditing(false); setCopied(false); }}>
                  <GoalStatusGlyph status={item.status} />
                  <span className={OV_GOAL_TITLE_CLASS}>{summary}</span>
                  {showTag && <span className={OV_GOAL_TAG_CLASS} data-status={item.status}>{tagText}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <Dialog.Root open={Boolean(selected)} onOpenChange={open => { if (!open) closeDialog(); }}>
        <Dialog.Portal>
          <Dialog.Overlay className={WF_GOAL_DIALOG_OVERLAY_CLASS} />
          {selected && (
            <Dialog.Content className={WF_GOAL_DIALOG_CLASS} data-goal-detail-dialog data-goal-detail-status={selected.status}
              aria-describedby={undefined}>
              <div className={WF_GOAL_DIALOG_HEAD_CLASS}>
                <GoalStatusGlyph status={selected.status} />
                <Dialog.Title className={WF_GOAL_DIALOG_TITLE_CLASS}>目标全貌</Dialog.Title>
                <span className={WF_POP_PILL_CLASS} data-tone={statusMeta[selected.status].tone}>
                  {statusMeta[selected.status].label}
                </span>
                <button type="button" className={WF_GOAL_DIALOG_CLOSE_CLASS} aria-label="关闭目标全貌" onClick={closeDialog}>
                  <X size={15} />
                </button>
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
              <pre className={WF_GOAL_DIALOG_BODY_CLASS} data-goal-detail-objective>{selected.objective}</pre>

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

              <div className={WF_GOAL_DIALOG_FOOTER_CLASS}>
                {isCurrentLive && selected.status !== 'guided' && !dropConfirm && (
                  <>
                    <button type="button" className={WF_POP_BTN_CLASS} data-goal-detail-toggle-pause onClick={() => {
                      const state = useWorkbench.getState();
                      void (selected.status === 'active' ? state.goalPause() : state.goalResume());
                    }}>
                      {selected.status === 'active' ? '暂停目标' : '继续目标'}
                    </button>
                    <button type="button" className={WF_POP_BTN_CLASS} data-goal-detail-edit-budget onClick={() => setBudgetEditing(prev => !prev)}>
                      调整预算
                    </button>
                    <button type="button" className={WF_POP_BTN_DANGER_CLASS} data-goal-detail-ask-drop onClick={() => { setBudgetEditing(false); setDropConfirm(true); }}>
                      放弃目标
                    </button>
                  </>
                )}
                {isCurrentLive && selected.status === 'guided' && !dropConfirm && (
                  <button type="button" className={WF_POP_BTN_DANGER_CLASS} onClick={() => setDropConfirm(true)}>取消访谈</button>
                )}
                {isCurrentLive && dropConfirm && (
                  <>
                    <button type="button" className={WF_POP_BTN_CLASS} onClick={() => setDropConfirm(false)}>取消</button>
                    <button type="button" className={WF_POP_BTN_DANGER_CLASS} data-goal-detail-confirm-drop onClick={() => {
                      void useWorkbench.getState().goalDrop();
                      setDropConfirm(false);
                    }}>确认放弃</button>
                  </>
                )}
                <button type="button" className={WF_POP_BTN_CLASS} data-goal-detail-close onClick={closeDialog}>关闭</button>
              </div>
            </Dialog.Content>
          )}
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  );
}
