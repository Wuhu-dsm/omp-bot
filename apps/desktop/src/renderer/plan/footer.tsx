/** 右侧计划审阅抽屉底栏：极简双行布局，无边框堆砌。 */
import { Check, ChevronDown, Download } from 'lucide-react';
import { useState } from 'react';
import type { PlanReviewChoiceId, PlanReviewState } from '@omp-bot/protocol';
import { Popover } from '../components/ui';

type ExecuteStrategy = Exclude<PlanReviewChoiceId, 'refine' | 'save'>;

const STRATEGIES: ReadonlyArray<{
  /** 策略标识。 */ id: ExecuteStrategy;
  /** 中文标题。 */ label: string;
  /** 一句话说明。 */ desc: string;
}> = [
  { id: 'compact', label: '压缩上下文并执行', desc: '推荐 · 总结规划过程后执行，延迟切模保护缓存' },
  { id: 'execute', label: '清空上下文并执行', desc: '重置当前上下文，仅携带最终批准计划干净执行' },
  { id: 'keep', label: '保留上下文直接执行', desc: '完整保留规划期对话，立即退出计划模式执行' },
];

interface PlanFooterProps {
  /** 待审阅计划快照。 */ review: PlanReviewState;
  /** 当前最新正文（含源码区编辑稿）。 */ content: string;
  /** 是否有未同步的源码编辑。 */ edited: boolean;
  /** 决策正在提交中，禁用重复点击。 */ busy: boolean;
  /** 另存计划（不关闭审阅）。 */ onSave(): void;
  /** 结算执行或打回决策。 */
  onResolve(choice: Exclude<PlanReviewChoiceId, 'save'>, options: {
    /** 所选执行模型档位下标。 */ tierIndex?: number;
    /** 批注打回意见。 */ feedback?: string;
  }): void;
}

/** 上行单行内联执行模型下拉 + 弱化另存；下行轻量批注打回 + 胶囊策略主按钮。 */
export function PlanFooter({ review, edited, busy, onSave, onResolve }: PlanFooterProps) {
  const tiers = review.tiers ?? [];
  const multiTier = tiers.length > 1;
  const [tierIndex, setTierIndex] = useState(() => Math.max(0, Math.min(review.selectedTierIndex ?? 0, Math.max(0, tiers.length - 1))));
  const [strategy, setStrategy] = useState<ExecuteStrategy>('compact');
  const [tierOpen, setTierOpen] = useState(false);
  const [strategyOpen, setStrategyOpen] = useState(false);
  const [refineOpen, setRefineOpen] = useState(false);
  const [feedback, setFeedback] = useState('');

  const selectedTier = multiTier ? tiers[tierIndex] ?? tiers[0] : undefined;
  const keepOption = review.options.find(item => item.id === 'keep');
  const keepDisabledReason = selectedTier ? selectedTier.keepDisabledReason : (keepOption?.disabled ? keepOption.disabledReason : undefined);
  const keepUsage = selectedTier?.contextUsage;
  const effectiveStrategy: ExecuteStrategy = strategy === 'keep' && keepDisabledReason ? 'compact' : strategy;
  const activeStrategy = STRATEGIES.find(s => s.id === effectiveStrategy) ?? STRATEGIES[0]!;

  function submitRefine() {
    const text = feedback.trim();
    if (!text || busy) return;
    setRefineOpen(false);
    setFeedback('');
    onResolve('refine', { feedback: text });
  }

  return <footer className="pl-footer" data-plan-footer="">
    {refineOpen && <div className="pl-refine-box" data-plan-refine="">
      <textarea id="planRefineInput" rows={2} value={feedback} disabled={busy}
        placeholder="写下修改意见、边界约束或补充要求，提交后留在计划模式继续迭代…"
        onChange={e => setFeedback(e.currentTarget.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            submitRefine();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            setRefineOpen(false);
          }
        }} />
      <div className="pl-refine-actions">
        <span className="pl-refine-hint">{edited ? '将一并携带源码改动' : 'Ctrl+Enter 快速发送'}</span>
        <button type="button" className="pl-btn-text" onClick={() => setRefineOpen(false)}>取消</button>
        <button type="button" className="pl-btn-soft" id="planSubmitRefine" disabled={busy || !feedback.trim()}
          onClick={submitRefine}>发送修订意见</button>
      </div>
    </div>}

    <div className="pl-footer-meta">
      {multiTier && selectedTier ? <div className="pl-tier-wrap">
        <span className="pl-tier-label">执行模型</span>
        <Popover.Root open={tierOpen} onOpenChange={setTierOpen}>
          <Popover.Trigger asChild>
            <button type="button" className="pl-inline-select" id="planTierTrigger" disabled={busy} aria-label="选择执行模型档位">
              <span>{selectedTier.label} · {selectedTier.modelName}</span>
              <ChevronDown size={13} aria-hidden="true" />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content className="pl-float-menu pl-tier-menu" side="top" align="start" sideOffset={6} collisionPadding={10}>
              {tiers.map((tier, idx) => <button key={`${tier.role}-${tier.modelId}`} type="button" className="pl-menu-item"
                data-selected={idx === tierIndex || undefined}
                onClick={() => {
                  setTierIndex(idx);
                  if (strategy === 'keep' && tier.keepDisabledReason) setStrategy('compact');
                  setTierOpen(false);
                }}>
                <span className="pl-menu-row">
                  <strong>{tier.label} · {tier.modelName}</strong>
                  {idx === tierIndex && <Check size={13} aria-hidden="true" />}
                </span>
                <small>{tier.keepDisabledReason ? `保留上下文不可用${tier.contextUsage ? `（${tier.contextUsage}）` : ''}` : (tier.contextUsage ? `窗口余量充足（${tier.contextUsage}）` : `${tier.provider}/${tier.modelId}`)}</small>
              </button>)}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div> : <span className="pl-tier-spacer" />}
      <button type="button" className="pl-ghost-action" id="planSaveBtn" disabled={busy} onClick={onSave}
        title="导出计划为本地文件（不关闭审阅）">
        <Download size={13} aria-hidden="true" />
        <span>另存</span>
      </button>
    </div>

    <div className="pl-footer-actions">
      <button type="button" className="pl-btn-soft" id="planRefineBtn" disabled={busy}
        aria-expanded={refineOpen} onClick={() => setRefineOpen(open => !open)}>批注打回</button>
      <div className="pl-split-cta">
        <button type="button" className="pl-cta-main" id="planExecuteBtn" disabled={busy}
          data-plan-strategy={effectiveStrategy}
          onClick={() => onResolve(effectiveStrategy, { ...(multiTier ? { tierIndex } : {}) })}>
          {activeStrategy.label}
        </button>
        <Popover.Root open={strategyOpen} onOpenChange={setStrategyOpen}>
          <Popover.Trigger asChild>
            <button type="button" className="pl-cta-caret" id="planStrategyTrigger" disabled={busy}
              aria-label="选择执行上下文策略">
              <ChevronDown size={13} aria-hidden="true" />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content className="pl-float-menu pl-strategy-menu" side="top" align="end" sideOffset={8} collisionPadding={10}>
              {STRATEGIES.map(item => {
                const disabled = item.id === 'keep' && Boolean(keepDisabledReason);
                const detail = disabled ? keepDisabledReason : (item.id === 'keep' && keepUsage ? `${item.desc}（${keepUsage}）` : item.desc);
                return <button key={item.id} type="button" className="pl-menu-item" disabled={disabled}
                  data-plan-choice={item.id} data-selected={item.id === effectiveStrategy || undefined}
                  onClick={() => {
                    setStrategy(item.id);
                    setStrategyOpen(false);
                  }}>
                  <span className="pl-menu-row">
                    <strong>{item.label}</strong>
                    {item.id === effectiveStrategy && <Check size={13} aria-hidden="true" />}
                  </span>
                  <small>{detail}</small>
                </button>;
              })}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>
    </div>
  </footer>;
}
