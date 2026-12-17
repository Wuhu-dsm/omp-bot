/** 本模型最近一次结算的窗口与缓存统计。切换分类不重新估算窗口。 */
import { ChevronRight } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CacheUsage, ContextCategory, ContextSnapshot } from '@omp-bot/protocol';
import { Picker, type Menus } from './picker';
import { cellCount, contextMap, count, share, type Segment } from './context-map';
import { ContextPreview, type PreviewSource } from './context-preview';
import { cn } from '../lib/cn';
import {
  cpCacheClass,
  cpCacheSubClass,
  cpCacheValueClass,
  cpCellClass,
  cpCellHintClass,
  cpCellsClass,
  cpContextNarrowClass,
  cpContextWideClass,
  cpDistributionClass,
  cpMeterClass,
  cpMeterFillClass,
  cpMeterTrackClass,
  cpSegmentColorClasses,
  cpUsageClass,
  cpUsageEmptyTdClass,
  cpUsageEmptyTitleClass,
  cpUsageFootClass,
  cpUsageRowBtnClass,
  cpUsageRowClass,
  cpUsageRowThClass,
  cpUsageShareTdClass,
  cpUsageTableClass,
  cpUsageTbodyClass,
  cpUsageTfootClass,
  cpUsageThHeadClass,
  cpUsageTokensTdClass,
  cpWindowHeadClass,
  cpWindowHeadValueClass,
  cpWindowMapClass,
} from './context.styles';

function Cache({ label, usage }: {
  /** 命中的统计范围。 */ label: string;
  /** 未报告输入用量时不显示为零命中。 */ usage?: CacheUsage;
}) {
  return <div>{label}<b className={cpCacheValueClass}>{usage ? share(usage.read, usage.total) : '暂无数据'}</b>
    {usage && <span className={cpCacheSubClass} title="缓存读取词元 / 输入总词元">{count(usage.read)} / {count(usage.total)}</span>}
  </div>;
}

function category(part: Segment) {
  return part.id !== 'used' && part.id !== 'free' && part.id !== 'reserve' && part.tokens > 0 ? part.id : undefined;
}

interface OverviewProps {
  /** 上轮窗口与缓存统计。 */ usage: ContextSnapshot;
  /** 当前模型窗口容量。 */ limit: number;
  /** 冷态没有读取入口。 */ open?: (key: ContextCategory) => void;
}

function Breakdown({ usage, limit, open }: OverviewProps) {
  const { tokens, categories, compactions } = usage;
  const { cells, used, free, buffer } = useMemo(() => contextMap(usage, limit), [usage, limit]);
  const [hover, highlight] = useState<Segment>();
  function row(part: Segment) {
    const key = open && category(part);
    return <tr key={part.id} className={cn(cpUsageRowClass, cpSegmentColorClasses[part.id])} data-segment={part.id} data-lit={hover === part || undefined}
      onMouseEnter={() => highlight(part)} onMouseLeave={() => highlight(undefined)}>
      <th className={cpUsageRowThClass} scope="row">{key ? <button type="button" className={cpUsageRowBtnClass} onClick={() => open!(key)} onFocus={() => highlight(part)}
        onBlur={() => highlight(undefined)}>{part.label}<ChevronRight size={13} /></button> : part.label}</th>
      <td className={cpUsageTokensTdClass}>{count(part.tokens)}</td><td className={cpUsageShareTdClass}>{share(part.tokens, limit)}</td>
    </tr>;
  }
  return <>
    <div className={cpWindowHeadClass}><b className={cpWindowHeadValueClass}>已用 {share(tokens, limit)}</b>
      <span>{count(tokens)} / {limit ? count(limit) : '未知'} 词元</span></div>
    <div className={cpDistributionClass}>
      {limit > 0 && <div className={cpWindowMapClass}>
        <div className={cpCellsClass} aria-hidden="true" onMouseLeave={() => highlight(undefined)}>
          {cells.map(({ owner, start, end, full }, index) => {
            const key = open && category(owner);
            // 不足一格的小分类仍可从表格定位它所在的格子。
            const lit = hover && hover.tokens > 0 && hover.start < end && hover.end > start;
            return <i key={index} className={cn(cpCellClass, cpSegmentColorClasses[owner.id])} data-segment={owner.id} data-partial={!full || undefined} data-lit={lit || undefined}
              data-openable={key ? '' : undefined} title={`第 ${index + 1} 格 · ${owner.label}`}
              onMouseEnter={() => highlight(owner)} onClick={key ? () => open!(key) : undefined} />;
          })}
        </div>
        <div className={cpCellHintClass}>{hover ? `${hover.label} · ${count(hover.tokens)} 词元` :
          `每格约 ${count(Math.round(limit / cellCount))} 词元`}</div>
      </div>}
      <table className={cpUsageTableClass} aria-label="上下文分类占用">
        <thead><tr><th className={cpUsageThHeadClass}>分类（估算）</th><th className={cpUsageThHeadClass}>词元</th><th className={cpUsageThHeadClass}>占窗口</th></tr></thead>
        <tbody className={cpUsageTbodyClass}>{categories ? used.map(row) : <tr><td className={cpUsageEmptyTdClass} colSpan={3}>此记录没有分类明细</td></tr>}</tbody>
        {limit > 0 && <tfoot className={cpUsageTfootClass}>{buffer.tokens > 0 && row(buffer)}{row(free)}</tfoot>}
      </table>
    </div>
    <div className={cpCacheClass}>
      <Cache label="上轮缓存命中" usage={usage.lastCache} />
      <Cache label="会话缓存命中" usage={usage.sessionCache} />
    </div>
    <small className={cpUsageFootClass}>截至上轮结束，不含草稿{compactions ? ` · 已压缩 ${compactions} 次` : ''}
      {categories && <span>{open ? '点击分类可预览内容' : '会话未运行，仅显示统计'}</span>}
    </small>
  </>;
}

interface ContextProps {
  /** 当前模型已结算的数据。 */ usage?: ContextSnapshot;
  /** 无快照时取模型目录容量。 */ limit: number;
  /** 输入器浮层状态。 */ menus: Menus;
  /** 仍由本会话内核持有的结算快照。 */ source?: PreviewSource;
}

/** 圆环始终显示窗口比例，展开时才构建明细。 */
export function ContextPicker({ usage, limit, menus, source }: ContextProps) {
  const percent = usage && limit ? Math.min(100, usage.tokens / limit * 100) : 0;
  const [selected, select] = useState<ContextCategory>();
  const [entry, read] = useState<number>();
  const panel = useRef<HTMLDivElement>(null);
  const restore = useRef<ContextCategory>(undefined);
  const preview = selected && source;
  useLayoutEffect(() => {
    if (!preview && restore.current) {
      panel.current?.querySelector<HTMLButtonElement>(`[data-segment="${restore.current}"] button`)?.focus();
      restore.current = undefined;
    }
  }, [preview]);
  function back() {
    if (entry !== undefined) read(undefined);
    else {
      restore.current = selected;
      select(undefined);
    }
  }
  return <Picker kind="context" id="contextTrigger" label="查看上下文" alignEnd menus={menus}
    className={usage ? cpContextWideClass : cpContextNarrowClass} onOpen={() => { select(undefined); read(undefined); }}
    onEscape={event => { if (preview) { event.preventDefault(); back(); } }}
    hint={usage && limit ? `上下文占用 ${share(usage.tokens, limit)}` : '暂无上下文用量'} trigger={
      <svg className={cpMeterClass} viewBox="0 0 20 20" aria-hidden="true">
        <circle className={cpMeterTrackClass} cx="10" cy="10" r="7.3" /><circle className={cpMeterFillClass} cx="10" cy="10" r="7.3" pathLength="100" strokeDasharray={`${percent} 100`} />
      </svg>}>
    {() => <div ref={panel} className={cpUsageClass} tabIndex={0} data-cp-autofocus role="region" aria-label="上下文用量">
      {preview && selected ? <ContextPreview {...preview} category={selected} entry={entry} open={read} back={back} /> :
        usage ? <Breakdown usage={usage} limit={limit} open={source ? select : undefined} /> : <>
          <strong className={cpUsageEmptyTitleClass}>上下文用量<span>暂无数据</span></strong>
          <small className={cpUsageFootClass}>{limit ? `窗口容量 ${count(limit)} 词元 · ` : ''}本轮结束后由内核报告</small>
        </>}
    </div>}
  </Picker>;
}
