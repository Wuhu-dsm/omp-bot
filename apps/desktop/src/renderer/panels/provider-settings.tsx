/** 供应商页只消费 OMP 原生登录菜单和实际存储账号。 */
import type { ProviderApi, ProviderBrand, ProviderLogin, ProviderScope, ProviderStep } from '@omp-bot/protocol';
import { ArrowLeft, ChevronRight, SlidersHorizontal } from 'lucide-react';
import { lazy, Suspense, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, Ref } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { LoadingState } from '../components/ui';
import { providerScope } from '../provider-scope';
import { useWorkbench } from '../store';
import { ModelCatalog } from './model-catalog';
import { ProviderAvatar } from './provider-avatar';
import { ProviderAccounts, ProviderSearch } from './provider-details';
import { useProviderDetails, useProviderDirectory } from './provider-directory';
import type { ProviderDirectory, ProviderSettingsHandle } from './provider-directory';
import { matchesProviderBrand, providerLabel, visibleProvider } from './provider-filters';
import { ProviderLoginFlow, providerLoginResults, useProviderLogin } from './provider-login';
import type { ProviderLoginSession } from './provider-login';
import {
  PROVIDER_ACTIONS,
  PROVIDER_BACK_BUTTON,
  PROVIDER_BODY,
  PROVIDER_BUTTON,
  PROVIDER_HEADER,
  PROVIDER_HEADER_TITLE,
  PROVIDER_MENU,
  PROVIDER_NOTICES,
  PROVIDER_OPTION,
  PROVIDER_OPTION_METHOD,
  PROVIDER_PAGE_HEADING,
  PROVIDER_PAGE_TITLE,
  PROVIDER_READ_STATUS,
  PROVIDER_SETTINGS,
  PROVIDER_SIGNED_IN,
} from './provider-settings.styles';

const CustomProviderSettings = lazy(() => import('./custom-providers').then(m => ({ default: m.CustomProviderSettings })));

type Route = { /** 原生菜单。 */ page: 'list' }
  | { /** 原生接入方式。 */ page: 'methods'; /** 选择器标题。 */ title: string; /** 有序入口标识。 */ ids: readonly string[];
    /** 从账号页重新登录，不再转入账号页。 */ adding?: boolean }
  | { /** 受管账号。 */ page: 'accounts'; /** 实际存储目标。 */ id: string }
  | { /** 原生授权步骤。 */ page: 'login'; /** SDK 入口。 */ entry: ProviderLogin }
  | { /** 自定义供应商配置。 */ page: 'custom' };
type Frame = { /** 页面路由。 */ route: Route; /** 滚动位置。 */ scroll: number; /** 返回时聚焦的控件。 */ focus?: string };
const root: Frame = { route: { page: 'list' }, scroll: 0 };
const noEntries: readonly ProviderLogin[] = [];

function loginMethod(entry: ProviderLogin) {
  return entry.source === '插件' ? '原生接入' : entry.method;
}

function menuKeys(event: KeyboardEvent<HTMLElement>) {
  if (event.nativeEvent.isComposing || event.keyCode === 229 || !(event.target instanceof HTMLElement)) return;
  const { key, target } = event;
  const row = target.closest('[data-provider-option]');
  const search = target.getAttribute('role') === 'searchbox';
  const choices = target.matches('[data-provider-method-heading]');
  if (!(row || search || choices) || (key !== 'ArrowDown' && key !== 'ArrowUp' && !((search || choices) && key === 'Enter'))) return;
  event.preventDefault();
  const rows = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-provider-option]:not([aria-disabled=true])'));
  const current = row ? rows.indexOf(row as HTMLButtonElement) : -1;
  const next = key === 'ArrowUp' ? (current < 0 ? rows.length - 1 : current - 1) : current + 1;
  if (key === 'Enter') rows[0]?.click();
  else rows[next]?.focus();
}

/** 供应商与模型页共用当前工作区的离线目录和独立的配置管道。 */
export function ProviderSettings({ page, ref }: {
  /** 当前设置分类。 */ page: 'providers' | 'modelCatalog';
  /** 设置面板的 Esc 返回入口。 */ ref: Ref<ProviderSettingsHandle>;
}) {
  const scope = useWorkbench(useShallow(providerScope));
  const api = useWorkbench(state => state.client.providers);
  return <ProviderWorkspace key={JSON.stringify([scope.cwd, scope.tabId, scope.sessionPath])} {...{ page, scope, api }} navigation={ref} />;
}

function ProviderWorkspace({ page, scope, api, navigation }: {
  /** 当前设置分类。 */ page: 'providers' | 'modelCatalog';
  /** 宿主核验过的设置上下文。 */ scope: ProviderScope;
  /** 受限的供应商设置接口。 */ api: ProviderApi;
  /** 设置面板的 Esc 返回入口。 */ navigation: Ref<ProviderSettingsHandle>;
}) {
  const directory = useProviderDirectory(api, scope);
  const login = useProviderLogin(api, scope);
  const { cancel } = login;
  const { read, setNotice } = directory;
  useLayoutEffect(() => {
    setNotice(undefined);
    if (page === 'modelCatalog') void cancel(() => { void read(); });
  }, [page, cancel, read, setNotice]);
  const busy = directory.busy || directory.reading || login.cancelling || login.running;
  return page === 'providers' ? <ProviderAuth {...{ scope, api, directory, login, navigation, busy }} />
    : <ModelCatalog {...{ scope, api, directory, navigation, busy }} />;
}

function ProviderAuth({ scope, api, directory, login, navigation, busy }: {
  /** 当前工作区。 */ scope: ProviderScope;
  /** 受限的供应商设置接口。 */ api: ProviderApi;
  /** 当前工作区的目录。 */ directory: ProviderDirectory;
  /** 唯一活跃的授权流程。 */ login: ProviderLoginSession;
  /** 设置面板的 Esc 返回入口。 */ navigation: Ref<ProviderSettingsHandle>;
  /** 当前有未完成的认证或配置操作。 */ busy: boolean;
}) {
  const { catalog, notice, readFailed } = directory;
  const [stack, setStack] = useState<Frame[]>([root]);
  const frame = stack[stack.length - 1]!;
  const { route } = frame;
  const [query, setQuery] = useState('');
  const [account, setAccount] = useState<number>();
  const section = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const customBusy = useRef(false);
  const menu = useMemo(() => {
    const brands: ProviderBrand[] = [];
    const entries = new Map<string, ProviderLogin>();
    const targets = new Set<string>();
    for (const brand of catalog?.brands ?? []) {
      const visible = brand.entries.filter(entry => visibleProvider(entry.id) && visibleProvider(entry.target));
      if (!visible.length) continue;
      brands.push(visible.length === brand.entries.length ? brand : { ...brand, entries: visible });
      for (const entry of visible) {
        entries.set(entry.id, entry);
        targets.add(entry.target);
      }
    }
    const configured = new Map<string, NonNullable<typeof catalog>['configured'][number]>();
    for (const item of catalog?.configured ?? []) {
      if (visibleProvider(item.id)) configured.set(item.id, item);
    }
    return { brands, entries, targets, configured };
  }, [catalog]);
  const needle = query.trim().toLowerCase();
  const brands = !needle ? menu.brands : menu.brands.filter(brand => matchesProviderBrand(brand, needle));
  const extra = [...menu.configured.values()].filter(item => item.signedIn && !menu.targets.has(item.id)
    && (!needle || item.id.toLowerCase().includes(needle) || item.name.toLowerCase().includes(needle)));
  const accountId = route.page === 'accounts' ? route.id : undefined;
  const targets = useMemo(() => accountId && (menu.targets.has(accountId) || menu.configured.has(accountId)) ? [accountId] : [], [accountId, menu]);
  const views = useProviderDetails(api, scope, targets, directory.revision, busy);
  const accountMethods = useMemo(() => accountId ? [...menu.entries.values()].filter(entry => entry.target === accountId)
    : noEntries, [accountId, menu]);
  const methodEntries = route.page === 'methods' ? route.ids.flatMap(id => menu.entries.get(id) ?? []) : noEntries;

  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = frame.scroll;
    const target = frame.focus ? section.current?.querySelector<HTMLElement>(`[data-provider-focus="${CSS.escape(frame.focus)}"]`) : null;
    if (target?.checkVisibility()) target.focus({ preventScroll: true });
    else if (frame !== root) heading.current?.focus({ preventScroll: true });
  }, [frame]);

  function enter(next: Route, focus?: string) {
    const previous = { route, scroll: body.current?.scrollTop ?? 0, focus };
    setAccount(undefined);
    directory.setNotice(undefined);
    setStack(current => [...current.slice(0, -1), previous, { route: next, scroll: 0 }]);
  }

  function pickAccount(id?: number) {
    setAccount(id);
    if (id === undefined && account !== undefined) {
      requestAnimationFrame(() => body.current?.querySelector<HTMLButtonElement>(`[data-provider-logout="${account}"]`)
        ?.focus({ preventScroll: true }));
    }
  }

  function back() {
    if (account !== undefined) {
      if (!busy) pickAccount();
      return true;
    }
    if (stack.length === 1) return false;
    if (route.page === 'custom' && customBusy.current) return true;
    if (route.page === 'login') void login.cancel(() => { void directory.read(); });
    directory.setNotice(undefined);
    setStack(current => current.slice(0, -1));
    return true;
  }
  useImperativeHandle(navigation, () => ({ back }));

  function finishCustom(text: string) {
    void directory.read();
    directory.setNotice({ text });
    setStack(current => current.length > 1 ? current.slice(0, -1) : current);
  }

  function start(entry: ProviderLogin) {
    void login.start(entry.id, (step: ProviderStep) => {
      void directory.read();
      const result = step.result;
      if (result === 'saved' || result === 'refreshFailed' || result === 'accessOff') {
        const target = step.target ?? entry.target;
        directory.setNotice({ ...providerLoginResults[result], text: step.message || providerLoginResults[result].text });
        directory.recordRefreshFailure(target, result === 'refreshFailed');
        setStack(current => {
          const previous = current[current.length - 2];
          if (previous?.route.page === 'accounts' && previous.route.id === target) return current.slice(0, -1);
          if (previous?.route.page === 'methods' && previous.route.adding) {
            const accounts = current[current.length - 3];
            if (accounts?.route.page === 'accounts' && accounts.route.id === target) return current.slice(0, -2);
          }
          return [...current.slice(0, -1), { route: { page: 'accounts', id: target }, scroll: 0 }];
        });
      } else if (result === 'cancelled') {
        setStack(current => current.slice(0, -1));
      }
    });
  }

  function chooseMethod(entry: ProviderLogin, focus: string, adding = false) {
    if (busy) return;
    if (!adding && menu.configured.get(entry.target)?.signedIn) enter({ page: 'accounts', id: entry.target }, focus);
    else if (!entry.unavailable) {
      enter({ page: 'login', entry }, focus);
      start(entry);
    }
  }

  function chooseBrand(brand: ProviderBrand, focus: string) {
    if (busy) return;
    const first = brand.entries[0]!;
    if (brand.entries.length === 1) chooseMethod(first, focus);
    else if (menu.configured.get(first.target)?.signedIn && brand.entries.every(entry => entry.target === first.target)) {
      enter({ page: 'accounts', id: first.target }, focus);
    } else enter({ page: 'methods', title: brand.title, ids: brand.entries.map(entry => entry.id) }, focus);
  }

  const title = route.page === 'accounts' ? menu.configured.get(route.id)?.name ?? route.id
    : route.page === 'login' ? route.entry.name
      : route.page === 'methods' ? route.title
        : route.page === 'custom' ? '自定义供应商' : undefined;
  return <section className={PROVIDER_SETTINGS} ref={section} data-provider-settings data-provider-page={route.page} aria-busy={busy}>
    <header className={PROVIDER_HEADER}>
      <h2 className={PROVIDER_HEADER_TITLE}>供应商</h2>
      {route.page === 'list' && <div className={PROVIDER_ACTIONS}>
        <button type="button" className={PROVIDER_BUTTON} data-provider-custom data-provider-focus="custom-providers"
          disabled={directory.busy} onClick={() => enter({ page: 'custom' }, 'custom-providers')}>
          <SlidersHorizontal size={15} />自定义供应商
        </button>
      </div>}
    </header>
    {notice && <div className={PROVIDER_NOTICES} role="status"><p data-error={!!notice.error}>{notice.text}</p></div>}
    <div className={PROVIDER_BODY} ref={body} onKeyDown={menuKeys}>
      {title && <div className={PROVIDER_PAGE_HEADING}>
        <button type="button" className={PROVIDER_BACK_BUTTON} data-provider-back onClick={back}>
          <ArrowLeft size={16} />{route.page === 'login' && !login.step?.result ? '取消登录' : '返回'}
        </button>
        <h3 className={PROVIDER_PAGE_TITLE} ref={heading} tabIndex={-1} title={providerLabel(title)} data-provider-method-heading={route.page === 'methods' ? '' : undefined}>
          {providerLabel(title)}
        </h3>
      </div>}
      {route.page === 'list' && <>
        <ProviderSearch label="搜索供应商" value={query} change={setQuery} />
        {readFailed && <p className={PROVIDER_READ_STATUS} role="status">未能读取登录入口。<button type="button"
          className={PROVIDER_BUTTON} disabled={busy} onClick={() => { void directory.read(); }}>重试</button></p>}
        {catalog ? <ul className={PROVIDER_MENU} aria-label="登录供应商">
          {brands.map(brand => {
            const name = providerLabel(brand.title);
            const first = brand.entries[0]!;
            const signedIn = brand.entries.some(entry => menu.configured.get(entry.target)?.signedIn);
            const single = brand.entries.length === 1;
            const disabled = !signedIn && brand.entries.every(entry => entry.unavailable);
            const method = single ? loginMethod(first) : `${brand.entries.length} 种登录方式`;
            const focus = `brand:${brand.title}`;
            return <li key={focus}><button className={PROVIDER_OPTION} type="button" aria-disabled={disabled || undefined}
              data-provider-option data-provider-brand={brand.title} data-provider-target={single ? first.target : undefined} data-provider-focus={focus}
              onClick={() => { if (!disabled) chooseBrand(brand, focus); }}>
              <ProviderAvatar icon={brand.icon} name={name} /><strong title={name}>{name}</strong>
              <span className={PROVIDER_OPTION_METHOD} title={disabled ? first.unavailable : method}>
                {disabled ? '暂不可登录' : method}</span>
              {signedIn && <span className={PROVIDER_SIGNED_IN}>已登录</span>}
              <ChevronRight size={14} aria-hidden="true" />
            </button></li>;
          })}
          {extra.map(item => {
            const name = providerLabel(item.name);
            const focus = `account:${item.id}`;
            return <li key={focus}><button className={PROVIDER_OPTION} type="button" data-provider-option data-provider-focus={focus}
              onClick={() => { if (!busy) enter({ page: 'accounts', id: item.id }, focus); }}>
              <ProviderAvatar icon={item.icon} name={name} /><strong title={name}>{name}</strong>
              <span className={PROVIDER_SIGNED_IN}>已登录</span><ChevronRight size={14} aria-hidden="true" />
            </button></li>;
          })}
        </ul> : !readFailed && <LoadingState variant="panel" className={PROVIDER_READ_STATUS} label="正在读取登录入口…" />}
        {catalog && !brands.length && !extra.length && <p className={PROVIDER_READ_STATUS} role="status">
          {needle ? '没有匹配的供应商。' : '没有可显示的登录入口。'}</p>}
      </>}
      {route.page === 'methods' && (methodEntries.length ? <ul className={PROVIDER_MENU} aria-label="登录方式">
        {methodEntries.map(entry => {
          const { id } = entry;
          const name = providerLabel(entry.name);
          const signedIn = menu.configured.get(entry.target)?.signedIn;
          const disabled = !!entry.unavailable && (route.adding || !signedIn);
          const focus = `login:${id}`;
          return <li key={id}><button className={PROVIDER_OPTION} type="button" data-provider-option data-provider-login={id}
            aria-disabled={disabled || undefined} data-provider-focus={focus} onClick={() => chooseMethod(entry, focus, route.adding)}>
            <strong title={name}>{name}</strong>
            <span className={PROVIDER_OPTION_METHOD} title={entry.unavailable}>{entry.unavailable ? '暂不可登录' : loginMethod(entry)}</span>
            {signedIn && <span className={PROVIDER_SIGNED_IN}>已登录</span>}
            <ChevronRight size={14} aria-hidden="true" />
          </button></li>;
        })}
      </ul> : <p className={PROVIDER_READ_STATUS} role="status">登录方式已不在当前列表中，请返回重新选择。</p>)}
      {route.page === 'login' && <ProviderLoginFlow key={login.step?.operation ?? route.entry.id} api={api} step={login.step}
        retry={busy ? undefined : () => start(route.entry)} />}
      {route.page === 'custom' && <Suspense fallback={<LoadingState variant="panel" className={PROVIDER_READ_STATUS} label="正在加载供应商配置…" />}>
        <CustomProviderSettings onSaved={finishCustom}
          onChanged={() => { void directory.read(); }}
          onBusyChange={active => { customBusy.current = active; }} />
      </Suspense>}
      {accountId && <ProviderAccounts view={views.get(accountId)} absent={!targets.length && !busy}
        canAdd={accountMethods.some(entry => !entry.unavailable)}
        add={() => {
          if (busy) return;
          if (accountMethods.length === 1) chooseMethod(accountMethods[0]!, 'add-account', true);
          else enter({ page: 'methods', title: '选择登录方式', ids: accountMethods.map(entry => entry.id), adding: true }, 'add-account');
        }} busy={busy} pending={account} select={pickAccount} logout={({ credentialId }, remote) => {
          void directory.logout(accountId, credentialId, remote).then(ok => { if (ok) pickAccount(); });
        }} prefer={(credentialId, label) => {
          void directory.prefer(accountId, credentialId, label);
        }} />}
    </div>
  </section>;
}
