/** 一段相邻读取只折叠常规行；执行中、未完成和失败始终保留独立入口。 */
import { useId, useMemo, type ReactNode } from 'react';
import { ChevronRight, Files } from 'lucide-react';
import type { Tool } from '../model';
import { groupSummary } from './groups';
import { toolInfo } from './tool-data';
import {
  READ_BUNDLE_CLASS,
  READ_BUNDLE_ROWS_CLASS,
  READ_BUNDLE_TOGGLE_CLASS,
  READ_RUN_SINGLE_CLASS,
} from './tool-group.styles';

interface Props {
  /** 至少两次连续调用才显示收展；单次读使用同一位置以保留焦点。 */ entry: Tool | Tool[];
  /** 当前轮还有后续帧。 */ live: boolean;
  /** 展开全部常规行。 */ open: boolean;
  /** 键盘正在操作的调用不能被折叠或淘汰。 */ focusedCall?: string;
  /** 只在用户操作时记录开合。 */ toggle(open: boolean): void;
  /** 复用原有逐项预览、范围和错误交互。 */ renderRow(tool: Tool): ReactNode;
}

/** 相同首项从单次长成连续段时保留同一个详情节点。 */
export function ReadBundle({ entry, live, open, focusedCall, toggle, renderRow }: Props) {
  const listId = useId();
  const bundle = Array.isArray(entry) ? entry : undefined;
  const summary = useMemo(() => bundle && groupSummary(bundle, live, true), [bundle, live]);
  const id = Array.isArray(entry) ? entry[0].id : entry.id;
  const rows = Array.isArray(entry) ? (open ? entry : entry.filter(tool =>
    tool.id === focusedCall || tool.status === 'running' || toolInfo(tool).state === 'error')).map(renderRow) : renderRow(entry);

  return <div className={bundle ? READ_BUNDLE_CLASS : READ_RUN_SINGLE_CLASS} data-read-run={id} data-read-bundle={bundle && id}>
    {summary && <button type="button" className={READ_BUNDLE_TOGGLE_CLASS} aria-expanded={open}
      aria-controls={listId} onClick={() => toggle(!open)} title={summary.text}>
      <Files size={15} aria-hidden="true" /><span>{summary.text}</span>
      {summary.failures > 0 && <strong>{summary.failures} 次失败</strong>}
      <ChevronRight className="read-bundle-chevron" size={14} aria-hidden="true" />
    </button>}
    <div id={listId} className={READ_BUNDLE_ROWS_CLASS}>{rows}</div>
  </div>;
}
