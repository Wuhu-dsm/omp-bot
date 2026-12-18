import type { AdvisorStatus, AdvisorSummary } from '@omp-bot/protocol';
import { ChevronDown, Eye, Settings2 } from 'lucide-react';
import { cn } from '../lib/cn';
import { advisorReviewPhase } from '../runtime/advisors';
import { useWorkbench } from '../store';

const labels: Record<AdvisorStatus['status'], string> = {
  running: '待命', paused: '已停用', no_model: '缺少可用模型', quota_exhausted: '额度耗尽', error: '审阅失败',
};
const issueStatuses = ['error', 'quota_exhausted', 'no_model'] as const;
const count = 'rounded-full bg-hover px-[5px] text-[10.5px] font-medium tabular-nums text-ink-secondary';

/** 显示实际名册与活动；顾问开关关闭时，当前会话不留概览空架。 */
export function AdvisorOverview({ summary }: { /** 该会话的内核快照。 */ summary?: AdvisorSummary }) {
  if (!summary?.enabled) return null;
  const phase = advisorReviewPhase(summary);
  const issue = issueStatuses.find(status => summary.advisors.some(advisor => advisor.status === status));
  const backlog = summary.advisors.reduce((total, advisor) => total + (advisor.status === 'running' ? advisor.backlog : 0), 0);
  const status = issue ? labels[issue] : phase === 'catchup' ? '正在追赶' : phase === 'review' ? '审阅中'
    : backlog ? `${backlog} 项待处理` : undefined;
  return <details className="group/advisors" data-advisor-overview>
    <summary data-advisor-overview-toggle
      className="flex min-h-[30px] cursor-pointer list-none items-center gap-[6px] rounded-[7px] px-2 py-1 text-start text-[12px] leading-[1.4] font-semibold text-ink hover:bg-hover [&::-webkit-details-marker]:hidden">
      <Eye size={14} className="shrink-0 text-ink-muted" aria-hidden="true" />
      <span>审阅顾问</span><span className={count}>{summary.advisors.length}</span>
      {status && <span className={cn('ms-auto text-[10.5px] font-medium', issue ? 'text-[var(--status-error)]' : 'text-ink-secondary')}>{status}</span>}
      <ChevronDown size={13} className={cn('shrink-0 -rotate-90 text-ink-muted group-open/advisors:rotate-0', !status && 'ms-auto')}
        aria-hidden="true" />
    </summary>
    <ul className="m-0 list-none p-0" aria-label="顾问名册">
      {summary.advisors.map(advisor => <li key={advisor.name} data-advisor-name={advisor.name} data-advisor-status={advisor.status}
        className="flex min-w-0 flex-col gap-[2px] rounded-[7px] px-2 py-[5px] text-[11px] leading-snug">
        <div className="flex items-baseline justify-between gap-2">
          <strong className="min-w-0 truncate font-medium text-ink" title={advisor.name}>{advisor.name === 'default' ? '默认顾问' : advisor.name}</strong>
          <span className={cn('shrink-0 text-ink-secondary', issueStatuses.some(status => status === advisor.status) && 'text-[var(--status-error)]')}>
            {advisor.status === 'running' && advisor.reviewing ? '审阅中' : labels[advisor.status]}
          </span>
        </div>
        <div className="flex items-baseline gap-2 text-ink-muted">
          <span className="min-w-0 flex-1 truncate" title={advisor.model}>{advisor.model ?? '无模型'}</span>
          {advisor.status === 'running' && advisor.backlog > 0 && <span className="shrink-0">待处理 {advisor.backlog}</span>}
          <span className="shrink-0 tabular-nums">{advisor.noteCount} 条意见</span>
        </div>
        {advisor.reason && <p className="m-0 text-ink-secondary [overflow-wrap:anywhere]">{advisor.reason}</p>}
      </li>)}
    </ul>
    <button type="button" data-advisor-settings-shortcut onClick={() => useWorkbench.getState().show('advisorSettings')}
      className="inline-flex min-h-7 items-center gap-1 rounded-[7px] px-2 text-[11px] text-ink-secondary hover:bg-hover hover:text-ink">
      <Settings2 size={13} aria-hidden="true" />顾问设置
    </button>
  </details>;
}
