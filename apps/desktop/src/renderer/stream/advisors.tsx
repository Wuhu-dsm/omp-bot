import type { AdvisorCard, AdvisorNote, AdvisorSeverity, AdvisorSummary } from '@omp-bot/protocol';
import { ChevronRight, Eye, LoaderCircle } from 'lucide-react';
import { cn } from '../lib/cn';
import { advisorReviewPhase } from '../runtime/advisors';
import type { TurnViewState } from './tool-group';

const visibleNotes = 3;
const severity: Record<AdvisorSeverity, { /** 等级的中文全称。 */ label: string; /** 复用主题语义色。 */ className: string }> = {
  blocker: { label: '阻断', className: 'text-[var(--status-error)]' },
  concern: { label: '关注', className: 'text-[var(--status-attention)]' },
  nit: { label: '建议', className: 'text-ink-secondary' },
};

function AdvisorNoteRow({ item }: { /** SDK 提供的原文及署名。 */ item: AdvisorNote }) {
  const rank = item.severity && severity[item.severity];
  return <li data-advisor-note data-advisor-severity={item.severity}
    className="border-s-2 border-hairline ps-2.5 text-[13px] text-ink [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-baseline gap-x-2 text-[11px] leading-5">
      <span className={cn('font-semibold', rank ? rank.className : 'text-ink-muted')}>{rank ? rank.label : '无级别'}</span>
      {item.advisor && <span className="text-ink-secondary">{item.advisor}</span>}
    </div>
    <p className="m-0 whitespace-pre-wrap">{item.note}</p>
  </li>;
}

/** 独立展示同一份原生记录，默认预览前三条，额外意见无需展开整轮执行记录。 */
export function AdvisorNotes({ card, memory, onExpand }: {
  /** 原生已交付意见。 */ card: AdvisorCard;
  /** 虚拟行卸载时保存手动的展收选择。 */ memory: TurnViewState;
  /** 仅在贴底阅读时跟随展开。 */ onExpand?(): void;
}) {
  if (!card.notes.length) return null;
  const key = `advisor:${card.id}`;
  const more = card.notes.length - visibleNotes;
  return <article data-advisor-card={card.id} aria-label="顾问意见"
    className="rounded-xl border border-hairline bg-[color-mix(in_srgb,var(--surface-popover)_32%,transparent)] px-3.5 py-3">
    <header className="mb-2 flex items-center gap-2 text-[13px] font-semibold text-ink">
      <Eye size={15} className="shrink-0 text-ink-secondary" aria-hidden="true" />顾问意见
      <span className="text-[11px] font-normal tabular-nums text-ink-muted">{card.notes.length} 条</span>
    </header>
    <ol className="m-0 flex list-none flex-col gap-2 p-0">
      {card.notes.slice(0, visibleNotes).map((item, i) => <AdvisorNoteRow key={i} item={item} />)}
    </ol>
    {more > 0 && <details data-advisor-more className="group/notes mt-2" open={memory.disclosures.get(key)}
      onToggle={event => {
        const { open } = event.currentTarget;
        if (open && !memory.disclosures.get(key)) onExpand?.();
        memory.disclosures.set(key, open);
      }}>
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded px-1 text-[12px] text-ink-secondary hover:text-ink focus-visible:outline-2 focus-visible:outline-[var(--stream-accent)] [&::-webkit-details-marker]:hidden">
        <ChevronRight size={14} className="group-open/notes:rotate-90" aria-hidden="true" />
        <span className="group-open/notes:hidden">展开其余 {more} 条</span><span className="hidden group-open/notes:inline">收起其余意见</span>
      </summary>
      <ol className="m-0 mt-2 flex list-none flex-col gap-2 p-0" start={visibleNotes + 1}>
        {card.notes.slice(visibleNotes).map((item, i) => <AdvisorNoteRow key={i} item={item} />)}
      </ol>
    </details>}
  </article>;
}

/** 仅在原生顾问真正审阅或追赶进度时显示。 */
export function AdvisorProgress({ summary }: { /** 当前会话的实时快照。 */ summary?: AdvisorSummary }) {
  const phase = advisorReviewPhase(summary);
  if (!phase) return null;
  return <div data-advisor-progress={phase} role="status" className="flex items-center gap-2 py-1 text-[13px] text-ink-secondary">
    <LoaderCircle size={15} className="shrink-0 motion-safe:animate-spin" aria-hidden="true" />
    {phase === 'catchup' ? '顾问正在追赶审阅积压' : '顾问审阅中'}
  </div>;
}
