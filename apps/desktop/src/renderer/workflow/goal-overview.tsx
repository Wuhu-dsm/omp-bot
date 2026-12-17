/** 右侧会话概览「目标」分组：列出本会话全部目标、运行态动效与暂停态图标，点击弹出目标全貌。 */
import type { GoalHistoryItem, GoalModeStatus } from '@omp-bot/protocol';
import { Check, CheckCircle2, ChevronDown, Copy, PauseCircle, X, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Dialog } from '../components/ui';
import type { Chat } from '../model';
import { useWorkbench } from '../store';
import './goal-overview.css';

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
      <span className="ov-goal-glyph" data-status={status} data-goal-animated="true" aria-hidden="true">
        <svg className="ov-goal-spinner" viewBox="0 0 16 16" fill="none">
          <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.24" strokeWidth="1.7" />
          <path className="ov-goal-spinner-arc" d="M8 2a6 6 0 0 1 5.7 4.15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle className="ov-goal-spinner-core" cx="8" cy="8" r="2.3" fill="currentColor" />
        </svg>
      </span>
    );
  }
  if (status === 'paused' || status === 'budget-limited') {
    return (
      <span className="ov-goal-glyph" data-status={status} data-goal-animated="false" aria-hidden="true">
        <PauseCircle size={15} strokeWidth={1.9} />
      </span>
    );
  }
  if (status === 'complete') {
    return (
      <span className="ov-goal-glyph" data-status={status} data-goal-animated="false" aria-hidden="true">
        <CheckCircle2 size={15} strokeWidth={1.85} />
      </span>
    );
  }
  return (
    <span className="ov-goal-glyph" data-status={status} data-goal-animated="false" aria-hidden="true">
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
export function GoalOverviewSection({ chat }: { /** 当前会话状态。 */ chat: Pick<Chat, 'goal'> }) {
  const [expanded, setExpanded] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dropConfirm, setDropConfirm] = useState(false);
  const [copied, setCopied] = useState(false);

  const items = resolveSessionGoals(chat);
  if (items.length === 0) return null;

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
    setCopied(false);
  };

  return (
    <section className="ov-goal-section" data-goal-overview aria-label="会话目标">
      <button type="button" className="ov-goal-toggle" data-goal-overview-toggle aria-expanded={expanded}
        onClick={() => setExpanded(prev => !prev)}>
        <span>目标</span>
        <span className="ov-goal-count" data-goal-overview-count>{items.length}</span>
        <ChevronDown size={13} className="ov-goal-chevron" aria-hidden="true" />
      </button>

      {expanded && (
        <ul className="ov-goal-list">
          {items.map(item => {
            const meta = statusMeta[item.status];
            const summary = oneLineSummary(item.objective);
            const showTag = item.status === 'active' || item.status === 'paused' || item.status === 'budget-limited' || item.status === 'guided';
            const tagText = item.status === 'active'
              ? (item.turns > 0 ? `${item.turns}轮` : '运行中')
              : meta.label;
            return (
              <li key={item.id}>
                <button type="button" className="ov-goal-item" data-overview-goal-item={item.id}
                  data-goal-status={item.status} title={`${meta.label} · ${summary}`}
                  aria-label={`${meta.label}：${summary}`}
                  onClick={() => { setSelectedId(item.id); setDropConfirm(false); setCopied(false); }}>
                  <GoalStatusGlyph status={item.status} />
                  <span className="ov-goal-title">{summary}</span>
                  {showTag && <span className="ov-goal-tag" data-status={item.status}>{tagText}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <Dialog.Root open={Boolean(selected)} onOpenChange={open => { if (!open) closeDialog(); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="wf-goal-dialog-overlay" />
          {selected && (
            <Dialog.Content className="wf-goal-dialog" data-goal-detail-dialog data-goal-detail-status={selected.status}
              aria-describedby={undefined}>
              <div className="wf-goal-dialog-head">
                <GoalStatusGlyph status={selected.status} />
                <Dialog.Title className="wf-goal-dialog-title">目标全貌</Dialog.Title>
                <span className="wf-pop-pill" data-tone={statusMeta[selected.status].tone}>
                  {statusMeta[selected.status].label}
                </span>
                <button type="button" className="wf-goal-dialog-close" aria-label="关闭目标全貌" onClick={closeDialog}>
                  <X size={15} />
                </button>
              </div>

              <div className="wf-goal-dialog-label">
                <span>目标描述与验收条件</span>
                <button type="button" className="wf-goal-copy-btn" onClick={() => {
                  void navigator.clipboard?.writeText(selected.objective);
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1500);
                }}>
                  {copied ? <><Check size={12} />已复制</> : <><Copy size={12} />复制全文</>}
                </button>
              </div>
              <pre className="wf-goal-dialog-body" data-goal-detail-objective>{selected.objective}</pre>

              <div className="wf-goal-dialog-metrics">
                <div className="wf-pop-metric"><span>已执行轮次</span><strong>第 {selected.turns} 轮</strong></div>
                <div className="wf-pop-metric">
                  <span>词元消耗</span>
                  <strong>
                    {formatCompactTokens(selected.tokensUsed)}
                    {selected.tokenBudget ? ` / ${formatCompactTokens(selected.tokenBudget)}` : ''}
                  </strong>
                </div>
                {selected.timeUsedSeconds !== undefined && selected.timeUsedSeconds > 0 && (
                  <div className="wf-pop-metric"><span>累计耗时</span><strong>{formatDuration(selected.timeUsedSeconds)}</strong></div>
                )}
                {selected.updatedAt !== undefined && (
                  <div className="wf-pop-metric"><span>最近更新</span><strong>{formatTime(selected.updatedAt)}</strong></div>
                )}
              </div>

              {budgetPct !== undefined && (
                <div className="wf-pop-bar" aria-label={`词元预算已用 ${budgetPct}%`}>
                  <div className="wf-pop-bar-fill" style={{ width: `${budgetPct}%` }} />
                </div>
              )}

              <div className="wf-goal-dialog-footer">
                {isCurrentLive && selected.status !== 'guided' && !dropConfirm && (
                  <>
                    <button type="button" className="wf-pop-btn" data-goal-detail-toggle-pause onClick={() => {
                      const state = useWorkbench.getState();
                      void (selected.status === 'active' ? state.goalPause() : state.goalResume());
                    }}>
                      {selected.status === 'active' ? '暂停目标' : '继续目标'}
                    </button>
                    <button type="button" className="wf-pop-btn danger" data-goal-detail-ask-drop onClick={() => setDropConfirm(true)}>
                      放弃目标
                    </button>
                  </>
                )}
                {isCurrentLive && selected.status === 'guided' && !dropConfirm && (
                  <button type="button" className="wf-pop-btn danger" onClick={() => setDropConfirm(true)}>取消访谈</button>
                )}
                {isCurrentLive && dropConfirm && (
                  <>
                    <button type="button" className="wf-pop-btn" onClick={() => setDropConfirm(false)}>取消</button>
                    <button type="button" className="wf-pop-btn danger" data-goal-detail-confirm-drop onClick={() => {
                      void useWorkbench.getState().goalDrop();
                      setDropConfirm(false);
                    }}>确认放弃</button>
                  </>
                )}
                <button type="button" className="wf-pop-btn" data-goal-detail-close onClick={closeDialog}>关闭</button>
              </div>
            </Dialog.Content>
          )}
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  );
}
