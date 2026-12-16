import type { ConfiguredProvider, ProviderBrand, ProviderLogin, ProviderScope, ProviderStep } from '@omp-bot/protocol';
import { ArrowLeft, ChevronRight, Plus, RefreshCw, Shield } from 'lucide-react';
import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Ref } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { providerScope } from '../provider-scope';
import { useWorkbench } from '../store';
import { ProviderAvatar } from './provider-avatar';
import { ProviderAccounts, ProviderMethods, ProviderModels, ProviderSearch } from './provider-details';
import { useProviderDetails, useProviderDirectory } from './provider-directory';
import { matchesProviderBrand, providerLabel } from './provider-filters';
import { ProviderLoginFlow, providerLoginResults, useProviderLogin } from './provider-login';
import './provider-settings.css';

type Route = { page: 'home' | 'configured' | 'add' | 'plugins' }
  | { page: 'detail'; id: string }
  | { page: 'brand'; title: string; target?: string }
  | { page: 'login'; entry: ProviderLogin };
type Frame = { route: Route; scroll: number; focus?: string };
const root: Frame = { route: { page: 'home' }, scroll: 0 };
const noEntries: readonly ProviderLogin[] = [];
const noConfigured: readonly ConfiguredProvider[] = [];
const serviceIcons = new Map([['local', 'server'], ['web', 'globe']]);

function BrandCards({ brands, query, search, configured, choose }: {
  brands: readonly ProviderBrand[];
  query: string;
  search(value: string): void;
  configured: ReadonlySet<string>;
  choose(title: string): void;
}) {
  const needle = query.trim().toLowerCase();
  const visible = needle ? brands.filter(brand => matchesProviderBrand(brand, needle)) : brands;
  return <>
    <ProviderSearch label="搜索供应商" value={query} change={search} />
    {visible.length ? <ul className="provider-brands" aria-label="供应商品牌">
      {visible.map(brand => {
        const online = brand.entries.some(entry => !entry.unavailable);
        const added = brand.entries.some(entry => configured.has(entry.target));
        const name = providerLabel(brand.title);
        return <li key={brand.title}><button type="button" className="provider-brand"
          data-provider-brand={brand.title} data-provider-focus={`brand:${brand.title}`} onClick={() => choose(brand.title)}>
          <ProviderAvatar icon={brand.icon} name={name} />
          <span className="provider-row-text"><strong>{name}</strong>
            <span className="provider-note">{brand.entries.length === 1 ? brand.entries[0]?.method : `${brand.entries.length} 种接入方式`}</span>
            {(!online || added) && <span className="provider-note">{!online ? '接入暂不可用' : '已配置 · 可继续添加'}</span>}
          </span><ChevronRight size={15} aria-hidden="true" />
        </button></li>;
      })}
    </ul> : <p className="provider-note">{needle ? '没有匹配的供应商。' : '当前没有可列出的登录入口。'}</p>}
  </>;
}

export interface ProviderSettingsHandle {
  /** 有上一层时返回，并指示是否处理了按键。 */ back(): boolean;
}

/** 设置独立于聊天会话；每个实际工作区拥有独立的目录、流程和搜索状态。 */
export function ProviderSettings({ ref }: { /** 设置面板的 Esc 返回入口。 */ ref: Ref<ProviderSettingsHandle> }) {
  const scope = useWorkbench(useShallow(providerScope));
  return <ProviderWorkspace key={JSON.stringify([scope.cwd, scope.tabId, scope.sessionPath])} scope={scope} navigation={ref} />;
}

function ProviderWorkspace({ scope, navigation }: { scope: ProviderScope; navigation: Ref<ProviderSettingsHandle> }) {
  const api = useWorkbench(state => state.client.providers);
  const directory = useProviderDirectory(api, scope);
  const login = useProviderLogin(api, scope);
  const { catalog, notice } = directory;
  const [stack, setStack] = useState<Frame[]>([root]);
  const frame = stack[stack.length - 1]!;
  const { route } = frame;
  const [selected, setSelected] = useState<string>();
  const [query, setQuery] = useState('');
  const [queries, setQueries] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [account, setAccount] = useState<number>();
  const element = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const configuredList = useRef<HTMLElement>(null);
  const configured = catalog?.configured ?? noConfigured;
  const ids = useMemo(() => new Set(configured.map(item => item.id)), [configured]);
  const firstConfigured = configured.find(item => item.id !== 'local' && item.id !== 'web');
  const page = route.page === 'home' ? !catalog ? 'loading' : firstConfigured ? 'configured' : 'add' : route.page;
  const shownId = selected && ids.has(selected) ? selected : firstConfigured?.id ?? configured[0]?.id;
  const detailId = route.page === 'detail' ? route.id : page === 'configured' ? shownId : undefined;
  const detail = configured.find(item => item.id === detailId);
  const { entries, title } = useMemo(() => {
    if (route.page === 'brand') {
      if (route.target) return { title: route.title, entries: catalog?.brands.flatMap(brand =>
        brand.entries.filter(entry => entry.target === route.target)) ?? noEntries };
      const brand = catalog?.brands.find(brand => brand.title === route.title);
      return { title: route.title, entries: brand?.entries ?? noEntries };
    }
    return { entries: noEntries, title: undefined };
  }, [catalog, route]);
  const targets = useMemo(() => detailId ? [detailId] : [...new Set(entries.map(entry => entry.target))], [detailId, entries]);
  const busy = directory.busy || directory.reading || login.cancelling;
  const views = useProviderDetails(api, scope, targets, directory.revision, busy);
  const detailEntries = useMemo(() => detailId ? catalog?.brands.flatMap(brand =>
    brand.entries.filter(entry => entry.target === detailId)) ?? noEntries : noEntries, [catalog, detailId]);
  const inLogin = route.page === 'login';

  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = frame.scroll;
    const focus = frame.focus ? element.current?.querySelector<HTMLElement>(`[data-provider-focus="${CSS.escape(frame.focus)}"]`) : undefined;
    if (focus?.checkVisibility()) focus.focus({ preventScroll: true });
    else if (frame !== root) {
      const target = heading.current?.checkVisibility() ? heading.current : configuredList.current;
      target?.focus({ preventScroll: true });
    }
  }, [frame]);

  function currentFrame(): Frame {
    return { route: route.page === 'home' && page === 'add' ? { page: 'add' } : route,
      scroll: body.current?.scrollTop ?? 0, focus: (document.activeElement as HTMLElement | null)?.dataset.providerFocus };
  }

  function enter(next: Route) {
    setAccount(undefined);
    const previous = currentFrame();
    setStack(current => [...current.slice(0, -1), previous, { route: next, scroll: 0 }]);
  }

  function select(id: string, saved = false) {
    if (!saved && route.page === 'detail' && route.id === id) return;
    setAccount(undefined);
    setSelected(id);
    const previous = page === 'configured' ? currentFrame() : { ...root, route: { page: 'configured' } as const };
    const detailPage: Frame = { route: { page: 'detail', id }, scroll: 0 };
    setStack(current => [
      ...(page === 'configured' ? current.slice(0, -1) : []),
      { ...previous, focus: `configured:${id}` }, detailPage,
    ]);
  }

  function chooseAccount(id?: number) {
    setAccount(id);
    if (id === undefined && account !== undefined) {
      requestAnimationFrame(() => element.current?.querySelector<HTMLButtonElement>(`[data-provider-logout="${account}"]`)
        ?.focus({ preventScroll: true }));
    }
  }

  function back() {
    if (account !== undefined) {
      if (!busy) chooseAccount();
      return true;
    }
    if (stack.length < 2) return false;
    if (inLogin) void login.cancel(() => { void directory.read(); });
    setStack(current => current.slice(0, -1));
    return true;
  }
  useImperativeHandle(navigation, () => ({ back }));

  function start(entry: ProviderLogin) {
    directory.setNotice(undefined);
    void login.start(entry.id, (step: ProviderStep) => {
      void directory.read();
      if (!step.result) return;
      if (step.result === 'saved' || step.result === 'refreshFailed' || step.result === 'accessOff') {
        const target = step.target ?? entry.target;
        directory.setNotice({ ...providerLoginResults[step.result], text: step.message || providerLoginResults[step.result].text });
        directory.recordRefreshFailure(target, step.result === 'refreshFailed');
        select(target, true);
      } else if (step.result === 'cancelled') {
        setStack(current => current.length > 1 ? current.slice(0, -1) : current);
      }
    });
  }

  function models(id: string) {
    return <ProviderModels key={id} id={id} view={views.get(id)} query={queries.get(id) ?? ''} busy={busy}
      failed={directory.failedRefresh?.has(id) ?? false}
      search={value => setQueries(current => new Map(current).set(id, value))}
      refresh={() => { void directory.refresh(id); }} />;
  }

  const subtitle = page === 'add' ? '添加供应商' : route.page === 'brand' ? title : route.page === 'login' ? route.entry.name
    : page === 'plugins' ? '扩展插件' : detail?.name ?? detailId ?? '已配置供应商';
  const frameBack = stack.length > 1;

  return <section className="provider-settings" ref={element} data-provider-settings data-provider-page={page}>
    <header className="provider-header">
      <div className="provider-header-info">
        <h2>模型设置</h2>
        <p>与 OMP 共用供应商、账号和模型目录。</p>
        {catalog && <p className="provider-location">配置位置 <code>{catalog.agentDir}</code></p>}
      </div>
      <div className="provider-actions">
        {!!catalog?.plugins.length && <button type="button" className="provider-button" data-provider-focus="plugins"
          disabled={busy || inLogin || page === 'plugins'} onClick={() => enter({ page: 'plugins' })}>
          <Shield size={15} />扩展插件
        </button>}
        <button type="button" className="provider-button" data-provider-refresh disabled={busy || inLogin || (!catalog && directory.reading)}
          onClick={() => { void directory.refresh(); }}><RefreshCw size={15} />刷新</button>
        <button type="button" className="provider-button" data-primary="true" data-provider-add data-provider-focus="add"
          disabled={!catalog || busy || inLogin || page === 'add'} onClick={() => enter({ page: 'add' })}>
          <Plus size={16} />添加供应商
        </button>
      </div>
    </header>
    {(catalog?.warning || directory.readFailed || notice) && <div className="provider-notices" aria-live="polite">
      {catalog?.warning && <p>{catalog.warning}</p>}
      {directory.readFailed && <p>未能读取供应商配置。请选择刷新重试。</p>}
      {notice && <p data-error={!!notice.error}>{notice.text}</p>}
    </div>}
    <div className="provider-split">
      <nav className="provider-configured" ref={configuredList} aria-label="已配置供应商" tabIndex={-1}>
        <div className="provider-section-heading">
          <h3>已配置供应商</h3>
          {page === 'configured' && frameBack && <button type="button" className="provider-button provider-list-link"
            data-provider-back onClick={back}><ArrowLeft size={16} />返回</button>}
        </div>
        {configured.length ? <ul>
          {configured.map(item => <li key={item.id}><button type="button" className="provider-configured-row"
            data-provider-configured={item.id} data-provider-focus={`configured:${item.id}`}
            aria-current={detailId === item.id ? 'true' : undefined} disabled={busy || inLogin}
            onClick={() => select(item.id)}>
            <ProviderAvatar icon={item.icon ?? serviceIcons.get(item.id)} name={providerLabel(item.name)} />
            <span className="provider-row-text"><strong>{providerLabel(item.name)}</strong>
              <span className="provider-note">{item.sources.join(' · ')}</span>
            </span>
            <span className="provider-tag">{item.available ? '模型可用' : '暂无可用'}</span>
          </button></li>)}
        </ul> : <p className="provider-note">{catalog ? '还没有配置供应商。' : directory.readFailed ? '未能读取目录。' : '正在读取…'}</p>}
      </nav>
      <div className="provider-body" ref={body}>
        {page === 'loading' ? <p className="provider-note" role="status">{directory.reading ? '正在读取供应商配置…' : '刷新后重试读取供应商。'}</p> : <>
          <div className="provider-section-heading provider-page-heading">
            {frameBack && <button type="button" className="provider-button provider-back" data-provider-back onClick={back}>
              <ArrowLeft size={16} />{inLogin && !login.step?.result ? '取消登录' : '返回'}
            </button>}
            <h3 ref={heading} tabIndex={-1}>{subtitle && providerLabel(subtitle)}</h3>
            {page === 'add' && !frameBack && !!configured.length && <button type="button" className="provider-button provider-list-link"
              data-provider-focus="configured-list" onClick={() => enter({ page: 'configured' })}>已配置供应商</button>}
          </div>
          {page === 'add' && catalog && <BrandCards brands={catalog.brands} query={query} search={setQuery} configured={ids}
            choose={title => enter({ page: 'brand', title })} />}
          {route.page === 'brand' && <>
            <ProviderMethods entries={entries} configured={ids} busy={busy}
              start={entry => { enter({ page: 'login', entry }); start(entry); }} />
            {targets.map(models)}
          </>}
          {route.page === 'login' && <ProviderLoginFlow key={login.step?.operation ?? route.entry.id} api={api} step={login.step}
            retry={busy ? undefined : () => start(route.entry)} />}
          {detailId && <>
            {detail?.sources.length ? <p className="provider-note">当前来源：{detail.sources.join(' · ')}</p> : null}
            <ProviderAccounts view={views.get(detailId)} methods={detailEntries}
              add={() => enter({ page: 'brand', title: detail?.name ?? detailId, target: detailId })}
              busy={busy} pending={account} select={chooseAccount} logout={({ credentialId }, remote) => {
                void directory.logout(detailId, credentialId, remote).then(ok => { if (ok) chooseAccount(); });
              }} />
            {models(detailId)}
          </>}
          {page === 'plugins' && <section className="provider-section">
            <p className="provider-note">插件可在本机执行代码。只为信任的文件授权，仅对当前工作区和本次启动有效。</p>
            <ul className="provider-box provider-rows" aria-label="候选插件">
              {catalog?.plugins.map(plugin => <li key={plugin.path}>
                <div className="provider-row-text"><code>{plugin.path}</code><span className="provider-note">{plugin.trusted ? '本次已授权' : '未授权'}</span></div>
                <button type="button" className="provider-button" data-provider-trust={plugin.path} disabled={busy}
                  onClick={() => { void directory.trust(plugin.path, !plugin.trusted); }}>{plugin.trusted ? '撤销授权' : '授权插件'}</button>
              </li>)}
            </ul>
          </section>}
        </>}
      </div>
    </div>
  </section>;
}
