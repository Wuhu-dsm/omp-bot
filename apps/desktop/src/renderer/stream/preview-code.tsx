import { useLayoutEffect, useMemo, useRef } from 'react';
import { createTwoFilesPatch } from 'diff';
import type { ReadRange } from '@omp-bot/protocol';
import type { Snapshot } from '../model';
import { SyntaxLine, useSyntax } from '../components/markdown/syntax';
import { cn } from '../lib/cn';
import { snapshotDiff } from './tool-data';
import {
  PV_CODE_CLASS,
  PV_EMPTY_CLASS,
  PV_LINE_CLASS,
  PV_LINES_CLASS,
  PV_LINES_NOWRAP_CLASS,
  PV_ROW_CLASS,
  PV_SIGN_CLASS,
  PV_WRAP_CODE_CLASS,
} from './preview.styles';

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

/** 历史快照只能证实首尾两行；正文文件链接仍按所请求的连续范围定位。 */
export function previewRanges(snapshot: Snapshot | undefined, local: boolean): readonly ReadRange[] | undefined {
  if (!snapshot || snapshot.result || snapshot.failed || snapshot.image) return;
  if (snapshot.read?.ranges) return snapshot.read.ranges;
  const { start, end = start } = snapshot;
  if (start === undefined || end === undefined) return;
  if (local || start === end) return [{ start, end }];
  return [{ start, end: start }, { start: end, end }];
}

function getRows(snapshot: Snapshot, diff: boolean, ranges: readonly ReadRange[] | undefined) {
  if (!diff) {
    const rows = lines(snapshot.text).map<Line>((text, index) => ({ next: index + 1, text }));
    if (ranges) for (const { start, end } of ranges) {
      for (let index = Math.max(0, start - 1); index < end && index < rows.length; index++) rows[index].mark = 'focus';
    }
    return rows;
  }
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
  /** 只强调这些已核实的行段，正文链接除外。 */ ranges?: readonly ReadRange[];
  /** 对象标识区分重复的定位操作；未传行号时定位到第一处变更。 */ jump?: { /** 要定位的源行。 */ line?: number };
}

/** 查看同一快照的实际行号和内容，不依赖 Markdown 或磁盘。 */
export function PreviewCode({ snapshot, diff, name, language, wrap, ranges, jump }: Props) {
  const region = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => getRows(snapshot, diff, ranges), [snapshot, diff, ranges]);
  const firstChanged = useMemo(() => rows.findIndex(row => row.mark !== undefined), [rows]);
  const previous = useSyntax(diff ? snapshot.before ?? '' : '', language);
  const next = useSyntax(snapshot.text, language);

  useLayoutEffect(() => {
    const view = region.current;
    if (!view) return;
    view.scrollLeft = 0;
    const line = jump?.line ?? (!diff ? ranges?.[0]?.start : undefined);
    const row = (line === undefined ? null : view.querySelector(`[data-line="${line}"]`)) ?? first.current;
    view.scrollTop = row ? view.scrollTop + row.getBoundingClientRect().top - view.getBoundingClientRect().top - 60 : 0;
  }, [snapshot, diff, ranges, jump]);

  const hasOld = diff && rows.some(row => row.previous !== undefined);
  return <div ref={region} className={cn(PV_CODE_CLASS, wrap && PV_WRAP_CODE_CLASS)} data-mode={diff ? 'diff' : 'file'}
    tabIndex={0} role="region" aria-label={`${name} ${diff ? '差异' : '文件内容'}`}>
    {rows.length ? <div className={cn(PV_LINES_CLASS, !wrap && PV_LINES_NOWRAP_CLASS)}>{rows.map((row, index) =>
      <div key={index} className={PV_ROW_CLASS} data-mark={row.mark || ''} data-line={row.next} ref={index === firstChanged ? first : undefined}>
        {hasOld && <span className={PV_LINE_CLASS} aria-hidden="true">{row.previous}</span>}
        <span className={PV_LINE_CLASS} aria-hidden="true">{row.next}</span>
        {diff && <span className={PV_SIGN_CLASS} aria-hidden="true">{row.mark === 'add' ? '+' : row.mark === 'remove' ? '-' : ''}</span>}
        <code><SyntaxLine plain={row.text} tokens={row.next !== undefined ? next?.[row.next - 1] : previous?.[(row.previous ?? 1) - 1]} /></code>
      </div>)}</div> : <p className={PV_EMPTY_CLASS}>{diff ? '没有差异' : '空文件'}</p>}
  </div>;
}
