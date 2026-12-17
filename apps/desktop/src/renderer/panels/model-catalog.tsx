/** 模型目录按实际供应商归组，授权与可用模型不共用同一状态。 */
import type { ProviderApi, ProviderCatalog, ProviderDetail, ProviderScope } from '@omp-bot/protocol';
import { ArrowLeft, RefreshCw, Shield } from 'lucide-react';
import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Ref } from 'react';
import { LoadingState } from '../components/ui';
import { ProviderAvatar } from './provider-avatar';
import { ProviderSearch } from './provider-details';
import { useProviderDetails } from './provider-directory';
import type { ProviderDirectory, ProviderSettingsHandle } from './provider-directory';
import { matchesProviderModel, providerLabel, visibleProvider } from './provider-filters';
import {
  MODEL_CATALOG_FILTERS,
  MODEL_CATALOG_HEADING,
  MODEL_CATALOG_HEADING_TITLE,
  MODEL_CATALOG_SECTION,
  MODEL_CATALOG_SELECT,
  PROVIDER_ACTIONS,
  PROVIDER_BACK_BUTTON,
  PROVIDER_BODY,
  PROVIDER_BUTTON,
  PROVIDER_HEADER,
  PROVIDER_HEADER_TITLE,
  PROVIDER_MODEL_STATUS,
  PROVIDER_NOTE,
  PROVIDER_NOTICES,
  PROVIDER_PAGE_HEADING,
  PROVIDER_PAGE_TITLE,
  PROVIDER_PLUGINS,
  PROVIDER_READ_STATUS,
  PROVIDER_ROW_ITEM,
  PROVIDER_ROW_TEXT,
  PROVIDER_ROWS,
  PROVIDER_SETTINGS,
  PROVIDER_TAG,
} from './provider-settings.styles';

const states: Record<ProviderDetail['state'], string> = {
  ready: '目录已就绪', cached: '缓存目录 · 可刷新', unauthorized: '未授权',
  pending: '待联网发现', failed: '读取失败 · 旧数据可能过期', empty: '没有模型',
};

function catalogProviders(catalog?: ProviderCatalog) {
  const providers = new Map<string, { /** 展示名称。 */ name: string; /** 已解析的本地头像。 */ icon?: string }>();
  for (const { id, name, icon } of catalog?.configured ?? []) {
    if (visibleProvider(id)) providers.set(id, { name: providerLabel(name), icon });
  }
  for (const brand of catalog?.brands ?? []) {
    const groupTarget = brand.entries[0]?.target;
    const sharesTarget = brand.entries.every(entry => entry.target === groupTarget);
    for (const entry of brand.entries) {
      if (visibleProvider(entry.id) && visibleProvider(entry.target) && !providers.has(entry.target)) {
        const name = sharesTarget ? brand.title : entry.name;
        providers.set(entry.target, { name: providerLabel(name), icon: brand.icon });
      }
    }
  }
  return providers;
}

/** 列模型、联网刷新和插件授权独立于供应商的登录界面。 */
export function ModelCatalog({ api, scope, directory, navigation, busy }: {
  /** 受限的供应商设置接口。 */ api: ProviderApi;
  /** 当前工作区。 */ scope: ProviderScope;
  /** 当前工作区的目录。 */ directory: ProviderDirectory;
  /** 设置面板的 Esc 返回入口。 */ navigation: Ref<ProviderSettingsHandle>;
  /** 正在结算配置或上一个授权流程。 */ busy: boolean;
}) {
  const { catalog, notice } = directory;
  const [query, setQuery] = useState('');
  const [provider, setProvider] = useState('');
  const [type, setType] = useState('');
  const [pluginPage, setPluginPage] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const plugins = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const returnScroll = useRef<number>(undefined);
  const providers = useMemo(() => catalogProviders(catalog), [catalog]);
  const targets = useMemo(() => [...providers.keys()], [providers]);
  const views = useProviderDetails(api, scope, targets, directory.revision, busy || pluginPage);
  const types = useMemo(() => {
    const result = new Set<string>();
    for (const id of targets) for (const model of views.get(id)?.detail?.models ?? []) result.add(model.type);
    return [...result].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }, [views, targets]);
  const shownProvider = providers.has(provider) ? provider : '';
  const shownType = types.includes(type) ? type : '';
  const needle = query.trim().toLowerCase();
  const matches = useMemo(() => {
    const sections = [];
    let reading = false;
    for (const [id, item] of providers) {
      if (shownProvider && id !== shownProvider) continue;
      const view = views.get(id);
      const state = directory.readFailed || view?.failed || directory.failedRefresh?.has(id) ? 'failed' : view?.detail?.state;
      if (!state) reading = true;
      const providerMatch = item.name.toLowerCase().includes(needle) || id.toLowerCase().includes(needle);
      const rows = view?.detail?.models;
      const models = !shownType && providerMatch ? rows : rows?.filter(model =>
        (!shownType || model.type === shownType) && (providerMatch || matchesProviderModel(model, needle)));
      if (!models?.length && (shownType || !providerMatch) && !shownProvider) continue;
      sections.push({ id, item, state, models, filtered: !!rows?.length && !models?.length });
    }
    return { sections, reading };
  }, [shownProvider, shownType, needle, providers, views, directory.failedRefresh, directory.readFailed]);

  function back() {
    if (!pluginPage) return false;
    directory.setNotice(undefined);
    setPluginPage(false);
    return true;
  }
  useImperativeHandle(navigation, () => ({ back }));
  useLayoutEffect(() => {
    if (pluginPage) {
      if (body.current) body.current.scrollTop = 0;
      title.current?.focus({ preventScroll: true });
    } else if (returnScroll.current !== undefined) {
      if (body.current) body.current.scrollTop = returnScroll.current;
      plugins.current?.focus({ preventScroll: true });
      returnScroll.current = undefined;
    }
  }, [pluginPage]);

  return <section className={PROVIDER_SETTINGS} data-model-catalog data-model-page={pluginPage ? 'plugins' : 'directory'}>
    <header className={PROVIDER_HEADER}>
      <h2 className={PROVIDER_HEADER_TITLE}>模型</h2>
      {!pluginPage && <div className={PROVIDER_ACTIONS}>
        <button type="button" className={PROVIDER_BUTTON} ref={plugins} disabled={busy || !catalog}
          onClick={() => {
            returnScroll.current = body.current?.scrollTop ?? 0;
            directory.setNotice(undefined);
            setPluginPage(true);
          }}><Shield size={15} />扩展插件</button>
        <button type="button" className={PROVIDER_BUTTON} data-provider-refresh disabled={busy}
          onClick={() => { void directory.refresh(shownProvider || undefined); }}><RefreshCw size={15} />刷新目录</button>
      </div>}
    </header>
    {(catalog?.warning || directory.readFailed || notice) && <div className={PROVIDER_NOTICES} role="status">
      {catalog?.warning && <p>{catalog.warning}</p>}
      {directory.readFailed && <p>未能读取模型配置，可刷新重试。</p>}
      {notice && <p data-error={!!notice.error}>{notice.text}</p>}
    </div>}
    <div className={PROVIDER_BODY} ref={body}>
      {pluginPage ? <>
        <div className={PROVIDER_PAGE_HEADING}>
          <button type="button" className={PROVIDER_BACK_BUTTON} onClick={back}><ArrowLeft size={16} />返回</button>
          <h3 className={PROVIDER_PAGE_TITLE} ref={title} tabIndex={-1}>扩展插件</h3>
        </div>
        <p className={PROVIDER_NOTE}>插件可在本机执行代码。只为信任的文件授权，仅对当前工作区和本次启动有效。</p>
        {catalog?.plugins.length ? <ul className={PROVIDER_PLUGINS} aria-label="候选插件">
          {catalog.plugins.map(plugin => <li key={plugin.path} className={PROVIDER_ROW_ITEM}>
            <div className={PROVIDER_ROW_TEXT}><code title={plugin.path}>{plugin.path}</code>
              <span className={PROVIDER_NOTE}>{plugin.trusted ? '本次已授权' : '未授权'}</span></div>
            <button type="button" className={PROVIDER_BUTTON} data-provider-trust={plugin.path} disabled={busy}
              onClick={() => { void directory.trust(plugin.path, !plugin.trusted); }}>{plugin.trusted ? '撤销授权' : '授权插件'}</button>
          </li>)}
        </ul> : <p className={PROVIDER_READ_STATUS}>当前工作区没有候选插件。</p>}
      </> : <>
        <div className={MODEL_CATALOG_FILTERS}>
          <ProviderSearch label="搜索模型" value={query} change={setQuery} />
          <select className={MODEL_CATALOG_SELECT} aria-label="按供应商筛选" value={shownProvider} onChange={event => setProvider(event.currentTarget.value)}>
            <option value="">全部供应商</option>
            {[...providers].map(([id, item]) => <option key={id} value={id}>{item.name === id ? id : `${item.name} · ${id}`}</option>)}
          </select>
          <select className={MODEL_CATALOG_SELECT} aria-label="按类型筛选" value={shownType} onChange={event => setType(event.currentTarget.value)}>
            <option value="">全部类型</option>
            {types.map(item => <option key={item} value={item}>{item}</option>)}
          </select>
        </div>
        {matches.sections.map(({ id, item, state, models, filtered }) => <section className={MODEL_CATALOG_SECTION} key={id} data-provider-models={id}>
          <div className={MODEL_CATALOG_HEADING}>
            <ProviderAvatar icon={item.icon} name={item.name} /><h3 className={MODEL_CATALOG_HEADING_TITLE} title={`${item.name} · ${id}`}>{item.name}</h3>
            <span className={PROVIDER_TAG} data-provider-state={state ?? 'loading'}>
              {state ? states[state] : <LoadingState variant="compact" label="正在读取…" />}
            </span>
          </div>
          {models?.length ? <ul className={PROVIDER_ROWS} aria-label={`${item.name}模型`}>
            {models.map(model => {
              const stale = state === 'failed' || state === 'cached';
              return <li key={model.id} className={PROVIDER_ROW_ITEM} data-provider-model={model.id}>
                <div className={PROVIDER_ROW_TEXT}><strong title={model.name}>{model.name}</strong><code title={model.id}>{model.id}</code></div>
                <span className={PROVIDER_TAG}>{model.type}</span>
                <span className={PROVIDER_MODEL_STATUS} data-stale={stale}>{stale && '上次'}{model.available ? '可用' : '不可用'}</span>
              </li>;
            })}
          </ul> : filtered && <p className={PROVIDER_NOTE}>没有匹配的模型。</p>}
        </section>)}
        {!matches.sections.length && (matches.reading || directory.reading || busy
          ? <LoadingState variant="panel" className={PROVIDER_READ_STATUS} label="正在读取模型目录…" />
          : <p className={PROVIDER_READ_STATUS} role="status">{catalog ? '没有匹配的模型。' : '无法读取模型目录。'}</p>)}
      </>}
    </div>
  </section>;
}
