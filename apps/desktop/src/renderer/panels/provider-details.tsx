import type { ProviderAccount, ProviderDetail, ProviderLogin } from '@omp-bot/protocol';
import { KeyRound, LogOut, Plus, RefreshCw, Search, X } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import type { ProviderDetailView } from './provider-directory';
import { matchesProviderModel, providerLabel } from './provider-filters';

const states: Record<ProviderDetail['state'], string> = {
  ready: '模型目录已就绪。',
  cached: '正在显示缓存，可能不是完整目录。可刷新获取最新模型。',
  unauthorized: '未授权。以下模型不代表当前账号可用。',
  pending: '等待联网发现模型。请选择刷新。',
  failed: '刷新失败。已有目录可能过期，请重试。',
  empty: '此供应商没有模型。',
};

/** 在当前层过滤，不把筛选词写入设置。 */
export function ProviderSearch({ label, value, change }: {
  /** 查询用途。 */ label: string;
  /** 由所属页面保留的原始输入。 */ value: string;
  /** 更新当前查询。 */ change(value: string): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  function clear() {
    change('');
    input.current?.focus();
  }
  return <div className="provider-search">
    <Search size={16} aria-hidden="true" />
    <input ref={input} type="text" role="searchbox" aria-label={label} placeholder={label} value={value}
      spellCheck={false} autoComplete="off" onChange={event => change(event.currentTarget.value)}
      onKeyDown={event => {
        if (event.key === 'Escape' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
      }} />
    {value && <button type="button" aria-label={`清除${label}`} onClick={clear}><X size={15} /></button>}
  </div>;
}

/** 同一个模型目录适用于已配置目标和接入选项预览。 */
export function ProviderModels({ id, view, failed, query, search, refresh, busy }: {
  /** SDK 实际存储目标。 */ id: string;
  /** 当前读取结果。 */ view?: ProviderDetailView;
  /** 联网刷新异常。 */ failed: boolean;
  /** 当前模型查询。 */ query: string;
  /** 更新模型查询。 */ search(value: string): void;
  /** 仅刷新当前目标。 */ refresh(): void;
  /** 配置操作尚未结算。 */ busy: boolean;
}) {
  const detail = view?.detail;
  const state = failed || view?.failed ? 'failed' : detail?.state;
  const needle = query.trim().toLowerCase();
  const models = needle ? detail?.models.filter(model => matchesProviderModel(model, needle)) : detail?.models;
  return <section className="provider-section" data-provider-models={id}>
    <div className="provider-section-heading">
      <h3>模型目录 <span>{id}</span></h3>
      <button type="button" className="provider-button" onClick={refresh} disabled={busy} data-provider-refresh-target={id}>
        <RefreshCw size={14} />刷新目录
      </button>
    </div>
    <p className="provider-note" role="status" data-provider-state={state ?? 'loading'}>
      {state ? states[state] : '正在读取模型目录…'}
    </p>
    {!!detail?.models.length && <>
      <ProviderSearch label="搜索模型" value={query} change={search} />
      {models?.length ? <ul className="provider-box provider-rows" aria-label="全部模型">
        {models.map(model => <li key={model.id} data-provider-model={model.id}>
          <div className="provider-row-text"><strong>{model.name}</strong><code>{model.id}</code></div>
          <span className="provider-tag">{model.type}</span>
          <span className="provider-model-status" data-stale={state === 'failed' || state === 'cached'}>
            {state === 'failed' || state === 'cached' ? (model.available ? '上次可用' : '上次不可用') : model.available ? '可用' : '不可用'}
          </span>
        </li>)}
      </ul> : <p className="provider-note">没有匹配的模型。</p>}
    </>}
  </section>;
}

function LogoutConfirm({ label, remote, busy, unavailable, confirm, cancel }: {
  label: string;
  remote: boolean;
  busy: boolean;
  unavailable: boolean;
  confirm(remote: boolean): void;
  cancel(): void;
}) {
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { back.current?.focus(); }, []);
  return <div className="provider-logout-confirm" role="group" aria-label="确认退出账号" data-provider-logout-confirm>
    <p>退出「{label}」会移除本地凭据，同一配置下的 OMP TUI 也会受到影响。不会移除其他账号、环境变量或模型配置。</p>
    {remote && <p className="provider-note">远端注销可能影响通过该授权登录的其他设备。</p>}
    <div className="provider-actions">
      <button type="button" ref={back} className="provider-button" onClick={cancel} disabled={busy}>取消</button>
      <button type="button" className="provider-button" data-danger="true" disabled={busy || unavailable}
        onClick={() => confirm(false)}>{remote ? '仅移除本地凭据' : '确认退出'}</button>
      {remote && <button type="button" className="provider-button" data-danger="true" disabled={busy || unavailable}
        onClick={() => confirm(true)}>注销并移除</button>}
    </div>
  </div>;
}

/** 账号操作只接收脱敏身份和可由主进程复核的凭据编号。 */
export function ProviderAccounts({ view, methods, add, busy, pending, select, logout }: {
  /** 当前目录及账号读取结果。 */ view?: ProviderDetailView;
  /** 当前账号对应的原生接入方式。 */ methods: readonly ProviderLogin[];
  /** 进入原生接入方式。 */ add(): void;
  /** 配置操作尚未结算。 */ busy: boolean;
  /** 当前等待确认的凭据编号。 */ pending?: number;
  /** 选择或清除待确认账号。 */ select(credentialId?: number): void;
  /** 按当前账号实际支持的方式退出。 */ logout(account: ProviderAccount, remote: boolean): void;
}) {
  const accounts = view?.detail?.accounts;
  return <section className="provider-section">
    <div className="provider-section-heading"><h3>接入与账号</h3>
      {!!methods.length && <button type="button" className="provider-button" disabled={busy} onClick={add} data-provider-add-account
        data-provider-focus="add-account">
        <Plus size={15} />添加账号
      </button>}
    </div>
    {methods.length ? <p className="provider-note">接入方式：{methods.map(entry => entry.method).join(' · ')}</p>
      : <p className="provider-note">此供应商无桌面登录入口，请通过 OMP 原生配置管理其他认证来源。</p>}
    {!accounts ? <p className="provider-note">{view?.failed ? '未能读取账号。' : '正在读取账号…'}</p>
      : !accounts.length ? <p className="provider-note">没有可在此管理的账号。</p>
        : <ul className="provider-box provider-rows" aria-label="账号">
          {accounts.map(account => <li key={account.credentialId} className="provider-account">
            <div className="provider-account-row">
              <KeyRound size={15} aria-hidden="true" /><span>{account.label}</span>
              {pending !== account.credentialId && <button type="button" className="provider-button" disabled={busy || view?.failed}
                data-provider-logout={account.credentialId} aria-label={`退出账号 ${account.label}`}
                onClick={() => select(account.credentialId)}><LogOut size={14} />退出</button>}
            </div>
            {pending === account.credentialId && <LogoutConfirm label={account.label} remote={account.remote} busy={busy} unavailable={!!view?.failed}
              cancel={() => select()} confirm={remote => logout(account, remote)} />}
          </li>)}
        </ul>}
  </section>;
}

/** 列出实际原生接入方式；仅有一种时就地使用，不再打开选择器。 */
export function ProviderMethods({ entries, start, busy, configured }: {
  /** 原生顺序的入口。 */ entries: readonly ProviderLogin[];
  /** 启动所选入口。 */ start(entry: ProviderLogin): void;
  /** 配置操作尚未结算。 */ busy: boolean;
  /** 当前工作区的已配置供应商。 */ configured: ReadonlySet<string>;
}) {
  return <section className="provider-section">
    <h3>接入方式</h3>
    {entries.length ? <ul className="provider-box provider-rows" aria-label="接入方式">
      {entries.map(entry => <li key={entry.id}>
        <div className="provider-row-text">
          <strong>{providerLabel(entry.name)}</strong><span className="provider-note">{entry.method} · {entry.source}</span>
          {entry.unavailable && <span className="provider-note">{entry.unavailable}</span>}
        </div>
        <button type="button" className="provider-button" data-provider-login={entry.id} data-provider-focus={`login:${entry.id}`}
          data-primary={entries.length === 1}
          aria-label={`${configured.has(entry.target) ? '添加账号' : '接入'} ${providerLabel(entry.name)}`} disabled={busy || !!entry.unavailable}
          onClick={() => start(entry)}>{configured.has(entry.target) ? '添加账号' : '开始接入'}</button>
      </li>)}
    </ul> : <p className="provider-note">该接入方式已不在当前项目中，请返回重新选择。</p>}
  </section>;
}
