import { useLayoutEffect, useMemo, useRef } from 'react';
import { createTwoFilesPatch } from 'diff';
import type { Snapshot } from '../model';
import { SyntaxLine, useSyntax } from '../components/markdown/syntax';
import { snapshotDiff } from './tool-data';

interface Line {
  /** 新文件行号，删除行不含。 */ next?: number;
  /** 原文件行号，新增行不含。 */ previous?: number;
  /** 展示的原文。 */ text: string;
  /** 背景与行号强调类型。 */ mark?: 'add' | 'remove' | 'focus';
}

function lines(text: string) {
  if (!text) return [];
  const rows = text.split(/\r?\n/);
  if (rows.at(-1) === '') rows.pop();
  return rows;
}

function getRows(snapshot: Snapshot, diff: boolean) {
  if (!diff) return lines(snapshot.text).map<Line>((text, index) => {
    const next = index + 1;
    const mark = snapshot.start !== undefined && next >= snapshot.start && next <= (snapshot.end ?? snapshot.start) ? 'focus' : undefined;
    return { next, text, mark };
  });
  const rows: Line[] = [];
  let previous = 1;
  let next = 1;
  for (const change of snapshotDiff(snapshot).changes) {
    const mark = change.added ? 'add' : change.removed ? 'remove' : undefined;
    for (const text of lines(change.value)) {
      rows.push({ text, mark, previous: change.added ? undefined : previous++, next: change.removed ? undefined : next++ });
    }
  }
  return rows;
}

/** 复制实际文件原文或标准统一差异，不混入界面行号。 */
export function previewText(snapshot: Snapshot, diff: boolean) {
  if (!diff) return snapshot.text;
  const oldPath = snapshot.before ? `a/${snapshot.path}` : '/dev/null';
  return createTwoFilesPatch(oldPath, `b/${snapshot.path}`, snapshot.before ?? '', snapshot.text, undefined, undefined, { stripTrailingCr: true });
}

interface Props {
  /** 工具投影的不可变文件快照。 */ snapshot: Snapshot;
  /** 显示本次变更或操作后的文件。 */ diff: boolean;
  /** 文件简称。 */ name: string;
  /** 文件语言。 */ language: string;
  /** 是否自动换行。 */ wrap: boolean;
  /** 每次定位请求改变时重新定位。 */ jump: number;
}

/** 查看同一快照的实际行号和内容，不依赖 Markdown 或磁盘。 */
export function PreviewCode({ snapshot, diff, name, language, wrap, jump }: Props) {
  const region = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => getRows(snapshot, diff), [snapshot, diff]);
  const firstChanged = rows.findIndex(row => row.mark !== undefined);
  const previous = useSyntax(diff ? snapshot.before ?? '' : '', language);
  const next = useSyntax(snapshot.text, language);

  useLayoutEffect(() => {
    const view = region.current;
    if (!view) return;
    view.scrollLeft = 0;
    view.scrollTop = first.current ? view.scrollTop + first.current.getBoundingClientRect().top - view.getBoundingClientRect().top - 60 : 0;
  }, [snapshot, diff, jump]);

  const hasOld = diff && rows.some(row => row.previous !== undefined);
  return <div ref={region} className={`pv-code tool-syntax${wrap ? ' pv-wrap' : ''}`} data-mode={diff ? 'diff' : 'file'}
    tabIndex={0} role="region" aria-label={`${name} ${diff ? '差异' : '文件内容'}`}>
    {rows.length ? <div className="pv-lines">{rows.map((row, index) =>
      <div key={index} className="pv-row" data-mark={row.mark || ''} ref={index === firstChanged ? first : undefined}>
        {hasOld && <span className="pv-line" aria-hidden="true">{row.previous}</span>}
        <span className="pv-line" aria-hidden="true">{row.next}</span>
        {diff && <span className="pv-sign" aria-hidden="true">{row.mark === 'add' ? '+' : row.mark === 'remove' ? '-' : ''}</span>}
        <code><SyntaxLine plain={row.text} tokens={row.next !== undefined ? next?.[row.next - 1] : previous?.[(row.previous ?? 1) - 1]} /></code>
      </div>)}</div> : <p className="desktop-preview-empty">{diff ? '没有差异' : '空文件'}</p>}
  </div>;
}
