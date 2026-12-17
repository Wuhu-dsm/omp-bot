/** 搜索结果与菜单使用 Tailwind CSS v4 工具类；可见文字始终作为 React 文本节点渲染。 */
import { Check, FileCode, FileJson, FileText, Folder } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { excerpt } from './search-data';
import type { SearchRow } from './search-data';
import {
  SEARCH_CONTENT_CLASS,
  SEARCH_DETAIL_CLASS,
  SEARCH_KBD_CLASS,
  SEARCH_MARK_CLASS,
  SEARCH_MENU_CLASS,
  SEARCH_MENU_ITEM_CLASS,
  SEARCH_ROW_CLASS,
  SEARCH_SNIPPET_CLASS,
  SEARCH_TIME_CLASS,
  SEARCH_TITLE_CLASS,
  SEARCH_TITLE_STRONG_CLASS,
  SEARCH_TRUNCATE_CLASS,
} from './search.styles';

function Highlight({ text, query }: { /** 显示文本。 */ text: string; /** 字面关键词。 */ query: string }) {
  if (!query) return text;
  const parts: ReactNode[] = [];
  const matches = text.matchAll(new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu'));
  let end = 0;
  for (const match of matches) {
    const start = match.index;
    if (start > end) parts.push(text.slice(end, start));
    parts.push(<mark className={SEARCH_MARK_CLASS} key={start}>{match[0]}</mark>);
    end = start + match[0].length;
  }
  if (end === 0) return text;
  if (end < text.length) parts.push(text.slice(end));
  return parts;
}

/** 结果行将键盘焦点留在组合框，由 aria-activedescendant 指定当前结果。 */
export function SearchResult({ row, index, selected, query, run }: {
  /** 显示记录。 */ row: SearchRow;
  /** 全列表行序号。 */ index: number;
  /** 是否为当前项。 */ selected: boolean;
  /** 已提交的关键词。 */ query: string;
  /** 激活该记录。 */ run(row: SearchRow): void;
}) {
  const path = row.kind === 'files' ? row.path : undefined;
  const needle = path ? query.replaceAll('\\', '/') : query;
  const pathMatch = path && needle.includes('/');
  const title = excerpt(pathMatch ? path : row.title, needle, 17);
  const ext = path ? row.title.slice(row.title.lastIndexOf('.') + 1).toLowerCase() : undefined;
  const language = ext === 'tsx' || ext === 'ts' ? 'typescript' : ext === 'md' ? 'markdown' : ext;
  const fileIcon = language === 'typescript' ? FileCode : language === 'json' ? FileJson
    : language === 'markdown' ? FileText : undefined;
  const Icon = fileIcon ?? row.icon;

  return <div className={SEARCH_ROW_CLASS} role="option" id={`search-result-${index}`} data-index={index}
    data-language={language} title={path ?? row.title} aria-selected={selected} onClick={() => run(row)}>
    <Icon size={16} className={fileIcon ? 'tool-mark' : undefined} />
    <div className={SEARCH_CONTENT_CLASS}>
      <div className={SEARCH_TITLE_CLASS}>
        <strong className={SEARCH_TITLE_STRONG_CLASS}><Highlight text={title} query={needle} /></strong>
        {row.detail && !pathMatch && <span className={SEARCH_DETAIL_CLASS}>
          {row.kind === 'sessions' && <Folder size={13} />}
          <span className={SEARCH_TRUNCATE_CLASS}><Highlight text={excerpt(row.detail, needle, 17)} query={needle} /></span>
        </span>}
      </div>
      {row.snippet && <div className={SEARCH_SNIPPET_CLASS}><Highlight text={row.snippet} query={needle} /></div>}
    </div>
    {row.keys && <kbd className={SEARCH_KBD_CLASS}><Highlight text={row.keys} query={needle} /></kbd>}
    {row.tail && <span className={SEARCH_TIME_CLASS}>{row.tail}</span>}
  </div>;
}

export interface SearchMenuItem {
  /** 稳定选项键。 */ value: string;
  /** 显示名。 */ label: string;
  /** 类型图标。 */ icon: LucideIcon;
  /** 同名项目的完整目录。 */ title?: string;
}

/** 范围和项目菜单共用单选样式和方向键导航，嵌在搜索窗口内。 */
export function SearchMenu({ kind, items, selected, choose, close }: {
  /** 菜单类型，决定定位。 */ kind: 'scope' | 'project';
  /** 可选项。 */ items: readonly SearchMenuItem[];
  /** 已启用的值。 */ selected: string;
  /** 应用所选值。 */ choose(value: string): void;
  /** 收起菜单并回到输入框。 */ close(): void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const current = root.current?.querySelector<HTMLButtonElement>('[aria-checked=true]');
    (current ?? root.current?.querySelector<HTMLButtonElement>('button'))?.focus();
  }, [kind]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    const { key } = event;
    if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return;
    const buttons = root.current!.querySelectorAll('button');
    const current = Number((event.target as HTMLElement).dataset.index ?? 0);
    const next = key === 'Home' ? 0 : key === 'End' ? buttons.length - 1
      : (current + (key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    event.preventDefault();
    buttons[next]?.focus();
  }

  return <div className={SEARCH_MENU_CLASS} id="search-menu" role="menu" data-type={kind} data-search-menu
    ref={root} aria-label={kind === 'scope' ? '搜索范围' : '按项目筛选'} onKeyDown={onKeyDown}>
    {items.map(({ value, label, title, icon: Icon }, index) => <button key={value} type="button" className={SEARCH_MENU_ITEM_CLASS}
      role="menuitemradio" aria-checked={selected === value} title={title} data-index={index} tabIndex={-1} onClick={() => choose(value)}>
      <Icon size={15} /><span className={SEARCH_TRUNCATE_CLASS}>{label}</span><Check size={15} />
    </button>)}
  </div>;
}
