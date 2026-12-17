/** 两个设置目录共享查询控件，供应商账号只展示脱敏信息。 */
import type { ProviderAccount } from '@omp-bot/protocol';
import { KeyRound, LogOut, Plus, Search, X } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { LoadingState } from '../components/ui';
import type { ProviderDetailView } from './provider-directory';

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

function LogoutConfirm({ label, remote, busy, unavailable, confirm, cancel }: {
  /** 所选账号的脱敏标识。 */ label: string;
  /** 此方式是否支持尝试远端注销。 */ remote: boolean;
  /** 账号操作正进行。 */ busy: boolean;
  /** 读取已失败，不能用旧选择退出。 */ unavailable: boolean;
  /** 当前退出方式。 */ confirm(remote: boolean): void;
  /** 退回账号行。 */ cancel(): void;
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
export function ProviderAccounts({ view, absent, canAdd, add, busy, pending, select, logout }: {
  /** 当前账号的读取结果。 */ view?: ProviderDetailView;
  /** 退出后目标不再出现在实际目录。 */ absent: boolean;
  /** 是否存在可用的原生登录方式。 */ canAdd: boolean;
  /** 进入原生登录方式。 */ add(): void;
  /** 配置操作尚未结算。 */ busy: boolean;
  /** 当前等待确认的凭据编号。 */ pending?: number;
  /** 选择或清除待确认账号。 */ select(credentialId?: number): void;
  /** 按当前账号实际支持的方式退出。 */ logout(account: ProviderAccount, remote: boolean): void;
}) {
  const accounts = absent ? [] : view?.detail?.accounts;
  return <section className="provider-section">
    <div className="provider-section-heading"><h3>登录账号</h3>
      {canAdd && <button type="button" className="provider-button" aria-disabled={busy || undefined} onClick={add}
        data-provider-add-account data-provider-focus="add-account">
        <Plus size={15} />添加账号
      </button>}
    </div>
    {!accounts ? (view?.failed
      ? <p className="provider-note" role="status">未能读取账号。</p>
      : <LoadingState variant="inline" className="provider-note" label="正在读取账号…" />)
      : !accounts.length ? <p className="provider-note" role="status">没有可在此管理的账号。</p>
        : <ul className="provider-box provider-rows" aria-label="账号">
          {accounts.map(account => <li key={account.credentialId} className="provider-account">
            <div className="provider-account-row">
              <KeyRound size={15} aria-hidden="true" /><span title={account.label}>{account.label}</span>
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
