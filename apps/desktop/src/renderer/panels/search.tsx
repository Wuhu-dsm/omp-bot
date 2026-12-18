/** 全局搜索本地管理范围、组字、菜单及选择；工作台负责实际跳转。 */
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, CornerDownLeft, Filter, Folder, Layers, Search, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { ColdSearchHit } from '../../shared/desktop';
import { LoadingState } from '../components/ui';
import { withViewTransition } from '../lib/view-transition';
import { useWorkbench } from '../store';
import { indexFiles, indexProjects, scopeKeys, scopes, searchGroups, supportsProject } from './search-data';
import type { SearchRow, SearchScope } from './search-data';
import { SearchMenu, SearchResult } from './search-view';
import {
  SEARCH_BAR_CLASS,
  SEARCH_CLEAR_CLASS,
  SEARCH_CONFIRM_KBD_CLASS,
  SEARCH_EMPTY_BTN_CLASS,
  SEARCH_EMPTY_CLASS,
  SEARCH_EMPTY_TITLE_CLASS,
  SEARCH_FILTER_CLASS,
  SEARCH_GROUP_CLASS,
  SEARCH_HEADING_BTN_CLASS,
  SEARCH_HEADING_CLASS,
  SEARCH_HINTS_CLASS,
  SEARCH_HINT_CLOSE_CLASS,
  SEARCH_HINT_CONFIRM_CLASS,
  SEARCH_HINT_ICON_KBD_CLASS,
  SEARCH_HINT_SPAN_CLASS,
  SEARCH_HINT_TEXT_KBD_CLASS,
  SEARCH_INPUT_CLASS,
  SEARCH_LIVE_CLASS,
  SEARCH_PANEL_CLASS,
  SEARCH_PROJECT_CLASS,
  SEARCH_RESULTS_CLASS,
  SEARCH_SCOPE_CLASS,
  SEARCH_TRUNCATE_CLASS,
} from './search.styles';

interface ColdResults {
  /** 归属关键词。 */ query: string;
  /** 已完成的冷态命中。 */ hits: readonly ColdSearchHit[];
  /** 正文检索是否失败。 */ failed?: boolean;
}

const emptyHits: readonly ColdSearchHit[] = [];
const noFiles = [] as const;
const verbs = { sessions: '打开会话', actions: '执行', projects: '查看会话', files: '预览文件', settings: '打开设置' };
const scopeMenu = scopeKeys.map(value => ({ value, label: scopes[value][0], icon: scopes[value][1] }));

/** 只向宿主提交会话范围内的定稿关键词，过期结果不能覆盖下一次查询。 */
function useColdResults(query: string) {
  const client = useWorkbench(state => state.client);
  const [result, setResult] = useState<ColdResults>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!query) return;
    let current = true;
    const timer = setTimeout(() => {
      void client.cold.searchSessions(query).then(hits => {
        if (current) setResult({ query, hits });
      }, () => {
        if (current) setResult({ query, hits: emptyHits, failed: true });
      });
    }, 120);
    return () => { current = false; clearTimeout(timer); };
  }, [client, query, retry]);

  return {
    data: result?.query === query ? result : undefined,
    refresh() { setResult(undefined); setRetry(attempt => attempt + 1); },
  };
}

/** 打开即重置检索状态，不持有会话或偏好的副本。 */
export function SearchPanel() {
  const chats = useWorkbench(state => state.chats);
  const projects = useWorkbench(state => state.projects);
  const theme = useWorkbench(state => state.prefs.theme);
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>('all');
  const [project, setProject] = useState('');
  const [menu, setMenu] = useState<'scope' | 'project'>();
  const [selected, setSelected] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const pointer = useRef<{ x: number; y: number }>(null);
  const ordered = useMemo(() => [...chats].sort((a, b) => b.updated - a.updated), [chats]);
  const directory = useMemo(() => indexProjects(projects, chats), [projects, chats]);
  const showFiles = scope === 'all' || scope === 'files';
  const files = useMemo(() => showFiles ? indexFiles(chats) : noFiles, [chats, showFiles]);
  const coldQuery = scope === 'all' || scope === 'sessions' ? query : '';
  const cold = useColdResults(coldQuery);
  const hits = cold.data?.hits ?? emptyHits;
  const loading = Boolean(coldQuery && !cold.data);
  const failed = cold.data?.failed;
  const groups = useMemo(() => searchGroups({ scope, query, project, theme, chats: ordered,
    projects: directory, files, cold: hits }), [scope, query, project, theme, ordered, directory, files, hits]);
  const rows = useMemo(() => groups.flatMap(group => group.rows), [groups]);
  const foundIndex = selected ? rows.findIndex(row => row.id === selected) : -1;
  const activeIndex = foundIndex >= 0 ? foundIndex : rows.length ? 0 : -1;
  const active = rows[activeIndex];
  const activeProject = directory.find(item => item.id === project);

  useEffect(() => { input.current?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [scope, project, query]);

  function closeMenu() {
    setMenu(undefined);
    input.current?.focus({ preventScroll: true });
  }

  function change(nextScope: SearchScope, nextProject = project) {
    setScope(nextScope);
    setProject(supportsProject(nextScope) ? nextProject : '');
    setSelected(undefined);
    closeMenu();
  }

  function reset() {
    setText('');
    setQuery('');
    setSelected(undefined);
    closeMenu();
  }

  function commit(value: string) {
    const next = value.trim().toLowerCase();
    if (next === query) return;
    setQuery(next);
    setSelected(undefined);
  }

  function activate(row?: SearchRow) {
    if (!row || composing.current) return;
    if (row.kind === 'projects') {
      setText('');
      setQuery('');
      change('sessions', row.project);
      return;
    }
    const state = useWorkbench.getState();
    withViewTransition(() => {
      if (row.kind === 'settings') return state.show(row.setting);
      if (row.kind === 'actions') {
        if (row.action === 'settings') return state.show('general');
        if (row.action === 'sidebar') state.collapse(!state.collapsed);
        else state.prefer({ theme: state.prefs.theme === 'light' ? 'dark' : 'light' });
      } else if (row.kind === 'sessions') state.open(row.chatId);
      else {
        if (state.active !== row.preview.chatId) state.open(row.preview.chatId);
        state.inspect(row.preview);
      }
      state.show();
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented) return;
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) {
      if (event.key === 'Escape') event.preventDefault();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      closeMenu();
      input.current?.select();
      return;
    }
    if (event.key === 'Escape' && menu) {
      event.preventDefault();
      closeMenu();
      return;
    }
    const target = event.target as HTMLElement;
    const trigger = target.dataset.searchTrigger;
    if ((trigger === 'scope' || trigger === 'project') && event.key === 'ArrowDown') {
      event.preventDefault();
      setMenu(trigger);
      return;
    }
    if (target !== input.current) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      activate(active);
    } else if (rows.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const index = Math.max(0, Math.min(rows.length - 1, activeIndex + (event.key === 'ArrowDown' ? 1 : -1)));
      setSelected(rows[index].id);
      document.getElementById(`search-result-${index}`)?.scrollIntoView({ block: 'nearest' });
    }
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const previous = pointer.current;
    if (previous?.x === event.clientX && previous.y === event.clientY) return;
    pointer.current = { x: event.clientX, y: event.clientY };
    if (event.pointerType === 'touch') return;
    const row = (event.target as Element).closest<HTMLElement>('[data-index]');
    const found = rows[Number(row?.dataset.index)];
    if (found && found.id !== active?.id) setSelected(found.id);
  }

  const close = () => withViewTransition(() => useWorkbench.getState().show());
  const projectMenu = menu === 'project' ? [{ value: '', label: '全部项目', icon: Layers },
    ...directory.map(item => ({ value: item.id, label: item.name, title: item.cwd, icon: Folder }))] : [];
  const empty = loading ? '正在搜索历史会话…' : failed ? '暂时无法搜索历史正文' : '没有匹配的结果';
  const recover = project ? '取消项目筛选' : query ? '清除关键词' : '搜索全部';
  let offset = 0;

  return <section className={SEARCH_PANEL_CLASS} aria-label="全局搜索" onKeyDown={onKeyDown} onPointerDown={event => {
    if (menu && !(event.target as Element).closest('[data-search-menu], [data-search-trigger]')) setMenu(undefined);
  }} onBlur={event => {
    if (menu && (event.target as Element).closest('[data-search-menu]')
      && !(event.relatedTarget as Element | null)?.closest('[data-search-menu], [data-search-trigger]')) setMenu(undefined);
  }}>
    <div className={SEARCH_BAR_CLASS}>
      <button type="button" className={SEARCH_SCOPE_CLASS} aria-haspopup="menu" aria-expanded={menu === 'scope'}
        aria-controls={menu === 'scope' ? 'search-menu' : undefined} data-search-trigger="scope"
        aria-label={`搜索范围，${scopes[scope][0]}`} onClick={() => menu === 'scope' ? closeMenu() : setMenu('scope')}>
        <span>{scopes[scope][0]}</span><ChevronDown size={14} />
      </button>
      <input className={SEARCH_INPUT_CLASS} ref={input} value={text} role="combobox" type="text" aria-label="搜索内容"
        aria-expanded={Boolean(rows.length)} aria-controls="search-results" aria-autocomplete="list"
        aria-activedescendant={active ? `search-result-${activeIndex}` : undefined} autoComplete="off" spellCheck={false}
        placeholder={project && scope === 'all' ? '搜索会话或文件…' : scopes[scope][2]}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={event => {
          composing.current = false;
          setText(event.currentTarget.value);
          commit(event.currentTarget.value);
        }} onChange={event => {
          setText(event.currentTarget.value);
          if (!composing.current && !(event.nativeEvent as InputEvent).isComposing) commit(event.currentTarget.value);
        }} />
      <button type="button" className={SEARCH_CLEAR_CLASS} hidden={!text} aria-label="清除搜索" title="清除搜索"
        onClick={reset}><X size={15} /></button>
      {activeProject && <button type="button" className={SEARCH_PROJECT_CLASS} title={`移除项目筛选 ${activeProject.name}`}
        aria-label={`移除项目筛选 ${activeProject.name}`} onClick={() => change(scope, '')}>
        <Folder size={13} /><span className={SEARCH_TRUNCATE_CLASS}>{activeProject.name}</span><X size={13} />
      </button>}
      <button type="button" className={SEARCH_FILTER_CLASS} hidden={!supportsProject(scope)}
        data-active={project ? '' : undefined} aria-label="按项目筛选" title="按项目筛选" data-search-trigger="project"
        aria-haspopup="menu" aria-expanded={menu === 'project'} aria-controls={menu === 'project' ? 'search-menu' : undefined}
        onClick={() => menu === 'project' ? closeMenu() : setMenu('project')}><Filter size={18} /></button>
      {menu && <SearchMenu kind={menu} items={menu === 'scope' ? scopeMenu : projectMenu}
        selected={menu === 'scope' ? scope : project} close={closeMenu}
        choose={value => menu === 'scope' ? change(value as SearchScope) : change(scope, value)} />}
    </div>
    <div className={SEARCH_RESULTS_CLASS} id="search-results" role="listbox" aria-label="搜索结果" hidden={!rows.length}
      ref={list} onPointerMove={onPointerMove}>
      {groups.map(group => {
        const start = offset;
        offset += group.rows.length;
        return <div className={SEARCH_GROUP_CLASS} role="group" aria-label={group.title} data-kind={group.kind} key={group.kind}>
          <div className={SEARCH_HEADING_CLASS}>{scope === 'all' ? <button type="button" className={SEARCH_HEADING_BTN_CLASS}
            aria-label={`查看全部${scopes[group.kind][0]}`} onClick={() => change(group.kind)}>
            {group.title}<ChevronRight size={12} />
          </button> : group.title}</div>
          {group.rows.map((row, i) => <SearchResult key={row.id} row={row} index={start + i} selected={row.id === active?.id}
            query={query} run={activate} />)}
        </div>;
      })}
    </div>
    {!rows.length && <div className={SEARCH_EMPTY_CLASS}>
      {loading ? <LoadingState variant="panel" label="正在搜索历史会话…" /> : <>
        <Search size={23} /><strong className={SEARCH_EMPTY_TITLE_CLASS}>{empty}</strong>
        {failed && <button type="button" className={SEARCH_EMPTY_BTN_CLASS} onClick={cold.refresh}>重新搜索历史正文</button>}
        {(project || query || scope !== 'all') && <button type="button" className={SEARCH_EMPTY_BTN_CLASS}
          onClick={() => project ? change(scope, '') : query ? reset() : change('all')}>{recover}</button>}
      </>}
    </div>}
    <footer className={SEARCH_HINTS_CLASS}>
      <span className={SEARCH_HINT_SPAN_CLASS}>
        <kbd className={SEARCH_HINT_ICON_KBD_CLASS}><ArrowUp size={12} /></kbd>
        <kbd className={SEARCH_HINT_ICON_KBD_CLASS}><ArrowDown size={12} /></kbd>选择
      </span>
      <button type="button" className={SEARCH_HINT_CLOSE_CLASS} aria-label="关闭搜索" onClick={close}>
        <kbd className={SEARCH_HINT_TEXT_KBD_CLASS}>Esc</kbd>关闭
      </button>
      {active && <button type="button" className={SEARCH_HINT_CONFIRM_CLASS} onClick={() => activate(active)}>
        <span>{verbs[active.kind]}</span><kbd className={SEARCH_CONFIRM_KBD_CLASS}><CornerDownLeft size={13} /></kbd>
      </button>}
    </footer>
    <div className={SEARCH_LIVE_CLASS} role="status">{rows.length ? `${rows.length} 条结果${failed ? '，历史正文搜索不可用' : ''}` : empty}</div>
  </section>;
}
