/** 模型角色与子代理设置的正式入口，通过受限桌面 IPC 使用真实配置。 */
import { ArrowLeft, ChevronLeft, ChevronRight, Eye, Plus, RotateCw, Search, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { KeyboardEvent, Ref } from 'react';
import { LoadingState } from '../../components/ui';
import { withViewTransition } from '../../lib/view-transition';
import { useWorkbench } from '../../store';
import { AdvisorSettingsPanel } from '../advisor-settings';
import { createAdvisorSettingsSession } from '../advisor-settings/session';
import { Catalog } from './catalog';
import { modelKey } from './catalog-data';
import type { SettingsTab } from './catalog-data';
import { SettingsEditor } from './editor';
import { AgentInspector, ModelInspector, RoleInspector } from './inspector';
import type { EditorTarget } from './inspector';
import { createSettingsSession } from './settings-session';
import type { SettingsWrite } from './settings-session';
import * as S from './styles';

/** 每次打开都读取当前会话或欢迎页作用域，不启动交互 Worker。 */
export function AgentSettingsPanel({ setting, initialAdvisor, advisorClose }: {
  /** 入口指定的初始目录。 */ setting: SettingsTab;
  /** 概览快捷入口直接打开同一顾问页面。 */ initialAdvisor?: boolean;
  /** 原生遮罩或 Esc 请求关闭顾问页。 */ advisorClose: Ref<() => void>;
}) {
  const show = useWorkbench(state => state.show);
  const [{ cwd, session, openAdvisor }] = useState(() => {
    const { client, active, chats, project } = useWorkbench.getState();
    const chat = chats.find(item => item.id === active);
    const cwd = chat?.cwd ?? project.cwd;
    // 已登记会话由宿主核对实际工作区，空项目也不能退回应用启动目录。
    const scope = chat && (chat.tab || chat.path) ? { tabId: chat.tab?.tabId, sessionPath: chat.path } : undefined;
    return { cwd, session: createSettingsSession(change => client.workspace.agentSettings(cwd, change, scope)),
      openAdvisor: () => createAdvisorSettingsSession(change => client.workspace.advisorSettings({ cwd, ...scope }, change)) };
  });
  const { data, busy, error, notice, needsRead, reveal } = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [tab, setTab] = useState(setting);
  const [selected, setSelected] = useState<string>();
  const [detail, setDetail] = useState(false);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [editor, setEditor] = useState<EditorTarget>();
  const [advisor, setAdvisor] = useState(() => initialAdvisor ? openAdvisor() : undefined);
  const advisorEntry = useRef<HTMLButtonElement>(null);
  const returnToAdvisorEntry = useRef(false);
  const catalog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const inspector = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const focus = useRef<'find' | 'list' | 'detail'>(undefined);
  const writing = !!busy && busy !== 'read' && busy !== 'generate';
  const locked = !!busy || !!needsRead;

  const agent = tab === 'agents' && data ? data.agents.find(item => item.name === selected)
    ?? data.agents.find(item => item.source === 'project') ?? data.agents.find(item => item.source === 'user') ?? data.agents[0] : undefined;
  const selectedModel = tab === 'models' && data && selected && !selected.startsWith('@')
    ? data.models.find(model => modelKey(model) === selected) : undefined;
  const role = tab === 'models' && data && !selectedModel ? data.roles.find(item => `@${item.id}` === selected) ?? data.roles[0] : undefined;
  const model = tab === 'models' && !role ? selectedModel ?? data?.models[0] : undefined;
  const current = agent?.name ?? (role ? `@${role.id}` : model ? modelKey(model) : undefined);
  const searchLabel = tab === 'agents' ? '搜索子代理' : '搜索模型或供应商';

  useEffect(() => {
    input.current?.focus();
    void session.read();
  }, [session]);

  useLayoutEffect(() => {
    if (reveal && !editor) {
      setTab('agents');
      setSelected(reveal);
      setQuery('');
      setSearch('');
      setDetail(true);
      focus.current = 'detail';
    }
  }, [reveal, editor]);

  useLayoutEffect(() => {
    if (inspector.current) inspector.current.scrollTop = 0;
  }, [current, tab]);

  useLayoutEffect(() => {
    if (!advisor && returnToAdvisorEntry.current) {
      returnToAdvisorEntry.current = false;
      advisorEntry.current?.focus();
    }
  }, [advisor]);

  useLayoutEffect(() => {
    if (editor || !focus.current) return;
    if (focus.current === 'detail' && reveal && current !== reveal) return;
    const row = catalog.current?.querySelector<HTMLButtonElement>('[aria-current=true]');
    if (row) row.closest('details')!.open = true;
    let target: HTMLElement | null | undefined;
    if (focus.current === 'detail') {
      target = back.current?.checkVisibility() ? back.current : inspector.current?.querySelector('[data-agent-heading]');
      row?.scrollIntoView({ block: 'nearest' });
    } else target = focus.current === 'list' ? row ?? input.current : input.current;
    target?.focus();
    if (focus.current === 'find') input.current?.select();
    focus.current = undefined;
  });

  function navigate(next: SettingsTab, id?: string) {
    session.clearFeedback();
    setTab(next);
    setSelected(id);
    setDetail(!!id);
    setSearch('');
    setQuery('');
    if (id) focus.current = 'detail';
  }

  function select(id: string) {
    setSelected(id);
    setDetail(true);
    if (back.current?.checkVisibility()) back.current.focus();
    else {
      focus.current = 'detail';
      // 已选中项不触发状态更新时，也能从目录将焦点带到详情。
      requestAnimationFrame(() => {
        if (focus.current !== 'detail') return;
        (back.current?.checkVisibility() ? back.current : inspector.current?.querySelector<HTMLElement>('[data-agent-heading]'))?.focus();
        focus.current = undefined;
      });
    }
  }

  function clear() {
    setSearch('');
    setQuery('');
    input.current?.focus();
  }

  function goBack() {
    focus.current = 'list';
    setDetail(false);
  }

  function open(target: EditorTarget) {
    if (locked) return;
    session.clearFeedback();
    setEditor(target);
  }

  function save(change: SettingsWrite) {
    if (!locked) void session.save(change);
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) {
      if (event.key === 'Escape') event.preventDefault();
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      if (event.key.toLowerCase() === 'f') {
        event.preventDefault();
        if (back.current?.checkVisibility()) {
          focus.current = 'find';
          setDetail(false);
        } else input.current?.focus();
        input.current?.select();
      } else if (writing && (event.key === ',' || event.key.toLowerCase() === 'k')) event.preventDefault();
      return;
    }
    if (event.key === 'Escape') {
      if (back.current?.checkVisibility()) { event.preventDefault(); goBack(); }
      else if (search) { event.preventDefault(); clear(); }
      return;
    }
    const target = event.target as HTMLElement;
    const fromSearch = target === input.current;
    if (!fromSearch && !target.hasAttribute('data-settings-entry')) return;
    if (fromSearch && event.key === 'Enter') {
      event.preventDefault();
      catalog.current?.querySelector<HTMLButtonElement>('details[open] button')?.click();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const rows = [input.current, ...(catalog.current?.querySelectorAll<HTMLButtonElement>('details[open] button') ?? [])];
      const index = rows.indexOf(target as HTMLButtonElement);
      rows.at((index + (event.key === 'ArrowDown' ? 1 : -1)) % rows.length)?.focus();
    }
  }

  if (advisor) return <AdvisorSettingsPanel session={advisor} models={data} modelLoadFailed={!!error && !data}
    closeRequest={advisorClose} back={() => { returnToAdvisorEntry.current = true; setDetail(false); setAdvisor(undefined); }}
    close={() => withViewTransition(() => show())} search={() => show('search')} settings={() => show('general')} />;

  return <section className={S.AGENT_SETTINGS_ROOT} data-agent-settings data-detail={detail && !!current || undefined}
    data-settings-write-pending={writing || undefined} onKeyDown={onKeyDown}>
    <aside className={S.AGENT_LIBRARY} aria-label="配置目录">
      <div className={S.AGENT_LIBRARY_TOP}>
        <button type="button" className={S.AGENT_ICON_BTN} aria-label="返回工作台设置" title="返回工作台设置"
          disabled={writing} onClick={() => show('general')}><ChevronLeft size={20} /></button>
        <nav aria-label="协作设置" className={S.AGENT_TABS}>
          <button type="button" className={S.AGENT_TAB_BTN} aria-pressed={tab === 'models'} onClick={() => navigate('models')}>模型角色</button>
          <button type="button" className={S.AGENT_TAB_BTN} aria-pressed={tab === 'agents'} onClick={() => navigate('agents')}>子代理</button>
        </nav>
      </div>
      {tab === 'models' && <div className={S.AGENT_SUBPAGE}>
        <button type="button" className={S.AGENT_SUBPAGE_BTN} ref={advisorEntry} data-open-advisor-settings
          onClick={() => setAdvisor(openAdvisor())}>
          <Eye size={16} aria-hidden="true" /><span>审阅顾问</span><ChevronRight size={15} aria-hidden="true" />
        </button>
      </div>}
      <div className={S.AGENT_LIBRARY_TOOLS}>
        <div className={S.AGENT_FINDER}><Search size={16} />
          <input className={S.AGENT_FINDER_INPUT} type="search" ref={input} aria-label={searchLabel} placeholder={searchLabel} value={search} autoComplete="off" spellCheck={false}
            onCompositionStart={() => { composing.current = true; }} onCompositionEnd={event => {
              composing.current = false;
              setSearch(event.currentTarget.value);
              setQuery(event.currentTarget.value);
              if (catalog.current) for (const section of catalog.current.querySelectorAll('details')) section.open = true;
            }} onChange={event => {
              setSearch(event.currentTarget.value);
              if (!composing.current && !(event.nativeEvent as InputEvent).isComposing) {
                setQuery(event.currentTarget.value);
                if (catalog.current) for (const section of catalog.current.querySelectorAll('details')) section.open = true;
              }
            }} />
          {search && <button type="button" className={S.AGENT_FINDER_CLEAR} aria-label="清除搜索" onClick={clear}><X size={14} /></button>}
        </div>
        {tab === 'agents' && <button type="button" className={S.AGENT_ADD_BTN} aria-label="新建子代理" title="新建子代理"
          disabled={locked || !data} onClick={() => open({ kind: 'create' })}><Plus size={17} /><span>新建</span></button>}
      </div>
      <div className={S.AGENT_CATALOG} ref={catalog} aria-busy={busy === 'read' || undefined}>
        {data ? <Catalog key={tab} tab={tab} data={data} query={query} selected={current} select={select} clear={clear} />
          : !error && <LoadingState variant="panel" className={S.AGENT_NOTE} label="正在读取原生配置…" />}
      </div>
      <footer className={S.AGENT_LOCATION}>
        <span title={cwd || data?.projectAgentsPath}>{cwd || (data ? '临时工作区' : <LoadingState variant="compact" label="正在读取项目配置…" />)}</span>
        <button type="button" className={S.AGENT_ICON_BTN} aria-label="重新读取配置" title="重新读取配置"
          aria-disabled={!!busy} onClick={() => { if (!busy) void session.read(); }}><RotateCw size={16} /></button>
      </footer>
    </aside>
    <div className={S.AGENT_MAIN}>
      <button type="button" className={S.AGENT_BACK_BTN} ref={back}
        title="返回目录" aria-label="返回目录" onClick={goBack}><ArrowLeft size={18} /></button>
      <div className={S.AGENT_INSPECTOR} ref={inspector}>
        {data && agent ? <AgentInspector key={current} agent={agent} data={data} locked={locked} open={open} save={save} />
          : data && role ? <RoleInspector key={current} role={role} data={data} locked={locked} open={open} go={id => navigate('agents', id)} />
            : data && model ? <ModelInspector key={current} model={model} data={data} go={id => navigate('models', id)} />
              : error || data
                ? <p className={S.AGENT_NOTE}>{error ? '配置暂不可用。' : '没有可展示的配置。'}</p>
                : <LoadingState variant="panel" className={S.AGENT_NOTE} label="正在读取配置…" />}
      </div>
    </div>
    <button type="button" className={S.AGENT_CLOSE_BTN} aria-label="关闭设置" title="关闭设置"
      disabled={writing} onClick={() => withViewTransition(() => show())}><X size={21} /></button>
    {!editor && (error || notice || writing) && <div className={S.AGENT_NOTICE} role={error ? 'alert' : writing ? undefined : 'status'}>
      {error || notice ? <span>{error || notice}</span> : <LoadingState variant="inline" label="正在保存并重新读取配置…" />}
      {error && <button type="button" className={S.AGENT_NOTICE_BTN} onClick={() => void session.read()}>重新读取</button>}
      {!error && !writing && <button type="button" className={S.AGENT_NOTICE_CLOSE_BTN} aria-label="关闭提示" onClick={session.clearFeedback}><X size={15} /></button>}
    </div>}
    {data && editor && <SettingsEditor target={editor} data={data} cwd={cwd} session={session} close={() => setEditor(undefined)} />}
  </section>;
}
