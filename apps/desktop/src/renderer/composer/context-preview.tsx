/** 仅在弹层内按需读取脱敏分页；退出分类或替换结算时释放内容。 */
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ContextCategory, ContextPreviewPage } from '@omp-bot/protocol';
import { LoadingState } from '../components/ui';
import { useWorkbench } from '../store';
import { count, labels } from './context-map';
import {
  cpPreviewBackBtnClass,
  cpPreviewBodyClass,
  cpPreviewClass,
  cpPreviewEntryBtnClass,
  cpPreviewEstimateClass,
  cpPreviewExcerptClass,
  cpPreviewHeaderClass,
  cpPreviewIndexClass,
  cpPreviewItemClass,
  cpPreviewItemHeadClass,
  cpPreviewItemTitleClass,
  cpPreviewLabelClass,
  cpPreviewListClass,
  cpPreviewMessageClass,
  cpPreviewMoreBtnClass,
  cpPreviewPreClass,
} from './context.styles';

export interface PreviewSource {
  /** 当前会话槽位。 */ id: string;
  /** 用于拒绝晚到或过期的快照。 */ anchorId: string;
}

interface Target extends PreviewSource {
  /** 正在阅读的分类。 */ category: ContextCategory;
  /** 未选中条目时展示列表。 */ entry?: number;
}

type List = Extract<ContextPreviewPage, { entries: unknown }>;

/** 正文先在内核整体脱敏，分页偏移由内核返回，不使用原文长度。 */
function usePreview({ id, anchorId, category, entry }: Target) {
  const [offset, load] = useState(0);
  const [page, setPage] = useState<ContextPreviewPage>();
  const [error, setError] = useState('');
  const next = page && ('entries' in page ? page.entries.length < page.total ? page.entries.length : undefined : page.next);
  useEffect(() => {
    let active = true;
    const { host } = useWorkbench.getState().client;
    void host.previewContext(id, { anchorId, category, entry, offset }).then(result => {
      if (!active) return;
      if (!result) {
        setError('这份预览已失效，请返回查看占用统计。');
        return;
      }
      setPage(previous => {
        if (!previous) return result;
        if ('entries' in result && 'entries' in previous) return { ...result, entries: previous.entries.concat(result.entries) };
        if ('text' in result && 'text' in previous) return { ...result, text: previous.text + result.text };
        return result;
      });
    }, () => {
      if (active) setError('无法读取预览，请返回后重试。');
    });
    return () => { active = false; };
  }, [id, anchorId, category, entry, offset]);
  const pending = !page || offset === next;
  const tail = error ? <p className={cpPreviewMessageClass} role="status">{error}</p> : pending ? <LoadingState variant="compact" label="正在读取…" /> :
    next !== undefined && <button type="button" className={cpPreviewMoreBtnClass} onClick={() => load(next)}>加载更多</button>;
  return { page, tail };
}

function EntryBody({ target }: { /** 选中条目的读取位置。 */ target: Target }) {
  const { page, tail } = usePreview(target);
  return <div className={cpPreviewBodyClass} tabIndex={0} role="region" aria-label="条目正文"
    onKeyDown={event => {
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) event.stopPropagation();
    }}>
    {page && 'text' in page && (page.text ? <pre className={cpPreviewPreClass}>{page.text}</pre> : <p className={cpPreviewMessageClass}>此条目没有文本内容</p>)}
    {tail}
  </div>;
}

function Estimate({ item }: { /** 条目的原始估算，不作分类占用二次分摊。 */ item: List['entries'][number] }) {
  return <span className={cpPreviewEstimateClass}>{item.tokens === undefined ? '合并计量' : `约 ${count(item.tokens)} 词元`}</span>;
}

interface PreviewProps extends Target {
  /** 打开当前列表中的一条记录。 */ open(index: number): void;
  /** 回到上一级。 */ back(): void;
}

/** 返回列表时恢复所选条目的焦点；关闭浮层后不在会话状态保留预览。 */
export function ContextPreview({ id, anchorId, category, entry, open, back }: PreviewProps) {
  const { page, tail } = usePreview({ id, anchorId, category });
  const list = page && 'entries' in page ? page : undefined;
  const item = entry === undefined ? undefined : list?.entries[entry];
  const root = useRef<HTMLDivElement>(null);
  const previous = useRef<number>(undefined);
  useLayoutEffect(() => {
    const container = root.current!;
    const focus = entry !== undefined ? '.cp-preview-body' : previous.current !== undefined ?
      `[data-entry="${previous.current}"]` : '.cp-context-back';
    container.querySelector<HTMLElement>(focus)?.focus();
    previous.current = entry;
  }, [entry]);
  return <div className={cpPreviewClass} ref={root}>
    <header className={cpPreviewHeaderClass}>
      <button className={cpPreviewBackBtnClass} type="button" onClick={back} aria-label={item ? '返回条目列表' : '返回上下文概览'}>
        <ChevronLeft size={16} />{labels[category]}
      </button>
      {item ? <Estimate item={item} /> : list && <span>{count(list.total)} 个条目</span>}
    </header>
    {item ? <>
      <b className={cpPreviewLabelClass} title={item.label}>{item.label}</b>
      <EntryBody key={entry} target={{ id, anchorId, category, entry }} />
    </> : <div className={cpPreviewListClass}>
      {list?.entries.map((row, index) => <button key={index} className={cpPreviewEntryBtnClass} data-entry={index} type="button" onClick={() => open(index)}>
        <span className={cpPreviewIndexClass}>{index + 1}</span>
        <span className={cpPreviewItemClass}>
          <span className={cpPreviewItemHeadClass}><b className={cpPreviewItemTitleClass} title={row.label}>{row.label}</b><Estimate item={row} /></span>
          {row.preview && <span className={cpPreviewExcerptClass}>{row.preview}</span>}
        </span>
        <ChevronRight size={14} />
      </button>)}
      {list?.total === 0 && <p className={cpPreviewMessageClass} role="status">此分类没有可预览的条目</p>}
      {tail}
    </div>}
  </div>;
}
