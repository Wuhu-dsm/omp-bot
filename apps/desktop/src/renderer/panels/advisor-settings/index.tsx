/** 模型角色下的审阅顾问页：总开关单独保存，名册手动保存并应用。 */
import { ChevronLeft, Eye, RotateCw, X } from 'lucide-react';
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Ref } from 'react';
import type { AgentSettingsSnapshot, AdvisorSettingsScope, AdvisorSettingsSnapshot } from '@omp-bot/protocol';
import { LoadingState } from '../../components/ui';
import * as E from '../agent-settings/editor.styles';
import * as A from '../agent-settings/styles';
import { AdvisorDialog } from './dialog';
import { AdvisorEffective, AdvisorFields, AdvisorRoster, scopeLabels } from './roster';
import { advisorDraft, advisorDraftIssue, advisorReloadRequired } from './session';
import type { AdvisorDraftEntry, AdvisorSettingsSession } from './session';
import * as S from './styles';

interface Confirmation {
  /** 对话框标题。 */ title: string;
  /** 要丢弃的草稿或删除项的影响。 */ description: string;
  /** 明确确认后的操作。 */ action(): void;
  /** 删除只发生在草稿中。 */ delete?: boolean;
}

/** 已保存的全局设置与热会话的实际开关不合并为一个状态。 */
export function AdvisorPower({ data, busy, toggle }: {
  /** 由宿主回读的配置；加载时不显示未知开关值。 */ data?: AdvisorSettingsSnapshot;
  /** 串行操作期间不允许切换。 */ busy?: boolean;
  /** 只写用户级开关。 */ toggle(enabled: boolean): void;
}) {
  return <div className={S.SWITCH_ROW}>
    <div>
      <h3 className="font-semibold">全局总开关</h3>
      <small>启用后会产生额外模型用量。与使用同一配置目录的 OMP TUI 共用，不保证其他进程立即刷新。</small>
      {data && <div className={S.SWITCH_STATUS} aria-live="polite">
        <small data-advisor-saved-enabled={data.enabled}>已保存：{data.enabled ? '开启' : '关闭'}</small>
        <small data-advisor-effective-enabled={data.effectiveEnabled ?? 'unknown'}>当前会话：{data.effectiveEnabled === undefined ? '未取得生效状态'
          : data.effectiveEnabled ? '开启' : '关闭'}</small>
      </div>}
    </div>
    {data && <button type="button" className={A.AGENT_POWER_SWITCH} data-advisor-toggle role="switch" aria-label="启用审阅顾问"
      aria-checked={data.enabled} disabled={busy} onClick={() => toggle(!data.enabled)} />}
  </div>;
}

/** 接入工作台原生遮罩、键盘导航与已认证项目作用域。 */
export function AdvisorSettingsPanel({ session, models, modelLoadFailed, back, close, search, settings, closeRequest }: {
  /** 按当前项目或会话构造的 IPC 调用。 */ session: AdvisorSettingsSession;
  /** 已加载的同作用域模型目录。 */ models?: AgentSettingsSnapshot;
  /** 模型目录读取失败，而非没有已配置模型。 */ modelLoadFailed: boolean;
  /** 回到模型角色目录。 */ back(): void;
  /** 用户请求关闭设置。 */ close(): void;
  /** 用户键盘请求转到全局搜索。 */ search(): void;
  /** 用户键盘请求转到常规设置。 */ settings(): void;
  /** Esc 或点击遮罩从原生根对话框委托关闭。 */ closeRequest: Ref<() => void>;
}) {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const { data, scope, draft, busy, error, notice, failures } = state;
  const layer = data?.layers[scope];
  const original = useMemo(() => layer && advisorDraft(layer.document), [layer]);
  const document = draft?.document ?? original;
  const [selection, setSelection] = useState<number | null>(0);
  const count = document?.advisors.length ?? 0;
  const selected = selection === null || !count ? null : Math.min(selection, count - 1);
  const entry = selected === null ? undefined : document?.advisors[selected];
  const [confirm, setConfirm] = useState<Confirmation>();
  const root = useRef<HTMLElement>(null);
  const details = useRef<HTMLElement>(null);
  const focusName = useRef(false);
  const focusScope = useRef(false);
  const needsRead = advisorReloadRequired(state);
  const locked = !layer || !!busy || !!layer.blocked || needsRead;
  const writing = !!busy && busy !== 'advisor_read';
  const issue = draft && advisorDraftIssue(draft.document);

  useEffect(() => { void session.read(); }, [session]);
  useLayoutEffect(() => { root.current?.querySelector<HTMLElement>('[data-advisor-back]')?.focus(); }, []);
  useLayoutEffect(() => {
    if (!focusScope.current) return;
    focusScope.current = false;
    root.current?.querySelector<HTMLElement>(`[data-advisor-scope="${scope}"]`)?.focus();
  }, [scope]);
  useLayoutEffect(() => {
    if (details.current) details.current.scrollTop = 0;
  }, [scope, selected]);
  useLayoutEffect(() => {
    if (!focusName.current || !entry) return;
    focusName.current = false;
    root.current?.querySelector<HTMLElement>('[data-advisor-name]')?.focus();
  }, [entry]);

  function leave(action: () => void) {
    if (writing) return;
    if (draft) setConfirm({ title: '放弃未保存的名册修改？', description: `尚未保存${scopeLabels[scope]}名册的修改。已保存的总开关不会改变。`, action });
    else action();
  }

  useImperativeHandle(closeRequest, () => () => { if (!confirm) leave(close); });

  function selectScope(next: AdvisorSettingsScope) {
    if (busy || next === scope) return;
    leave(() => { focusScope.current = true; session.selectScope(next); setSelection(0); });
  }

  function reload() {
    if (!busy) leave(() => { void session.read(); });
  }

  function add() {
    if (locked || !document) return;
    focusName.current = true;
    setSelection(document.advisors.length);
    session.edit(previous => ({ ...previous, advisors: [...previous.advisors, { name: '' }] }));
  }

  function change(patch: Partial<AdvisorDraftEntry>) {
    session.edit(previous => ({ ...previous, advisors: previous.advisors.map((item, index) => index === selected ? { ...item, ...patch } : item) }));
  }

  function remove() {
    if (locked || !entry || selected === null || !document) return;
    const last = document.advisors.length === 1;
    setConfirm({ title: `删除「${entry.name.trim() || '未命名顾问'}」？`,
      description: last ? '保存后本层没有显式顾问，将回到继承或原生默认行为。总开关不变。' : '只从当前层的名册移除，保存后生效。',
      delete: true, action() {
        session.edit(previous => ({ ...previous, advisors: previous.advisors.filter((_, index) => index !== selected) }));
        setSelection(last ? null : Math.min(selected, document.advisors.length - 2));
      } });
  }

  return <section className={S.ROOT} ref={root} data-advisor-settings data-settings-write-pending={writing || undefined}
    aria-label="审阅顾问设置" onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        if (event.key === 'Escape') event.preventDefault();
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      switch (event.key.toLowerCase()) {
        case 'f': {
          event.preventDefault();
          const finder = root.current?.querySelector<HTMLInputElement>('input[type=search]');
          finder?.focus();
          finder?.select();
          break;
        }
        case ',': event.preventDefault(); if (!event.repeat) leave(settings); break;
        case 'k': event.preventDefault(); if (!event.repeat) leave(search); break;
      }
    }}>
    <header className={S.HEADER}>
      <div className={S.HEADER_TITLE}>
        <button type="button" className={A.AGENT_ICON_BTN} data-advisor-back disabled={writing} aria-label="返回模型角色" title="返回模型角色"
          onClick={() => leave(back)}><ChevronLeft size={20} /></button>
        <Eye size={20} className={A.AGENT_MODEL_MARK} aria-hidden="true" /><h2>审阅顾问</h2>
      </div>
      <AdvisorPower data={data} busy={!!busy} toggle={enabled => { void session.toggle(enabled); }} />
      <button type="button" className={A.AGENT_CLOSE_BTN} aria-label="关闭设置" title="关闭设置" disabled={writing} onClick={() => leave(close)}><X size={21} /></button>
    </header>
    <div className={S.BODY} aria-busy={!!busy || undefined}>
      <AdvisorRoster key={scope} document={document} scope={scope} selected={selected} locked={locked} busy={!!busy}
        selectScope={selectScope} select={setSelection} add={add} />
      <main ref={details} className={S.DETAILS} aria-label="编辑顾问名册">
        {layer?.blocked && <p role="alert" className={E.AGENT_EDITOR_ERROR}>{layer.blocked}</p>}
        {!data && !error && <LoadingState variant="panel" label="正在读取顾问设置…" />}
        {document && <fieldset className={S.FORM_FIELDS} disabled={locked}>
          {entry ? <>
            {modelLoadFailed && <p className={A.AGENT_NOTE}>模型目录读取失败。可以保留原模型，或输入原生模型选择表达式。</p>}
            <AdvisorFields key={selected} entry={entry} data={models} tools={data?.tools} change={change} remove={remove} />
          </> : <>
            <div><h3 className="text-base font-semibold">{scopeLabels[scope]}共享指令</h3>
              <small>此处只编辑本层。{scope === 'project' ? '不会复制全局的顾问或共享指令。' : '项目的共享指令由 SDK 另行合并。'}</small></div>
            <textarea className={E.AGENT_EDITOR_TEXTAREA} rows={6} aria-label="共享指令" value={document.instructions ?? ''}
              placeholder="为本层的顾问补充共同的审阅要求" onChange={event => {
                const instructions = event.currentTarget.value || undefined;
                session.edit(previous => ({ ...previous, instructions }));
              }} />
          </>}
        </fieldset>}
        {data && <AdvisorEffective key={scope} data={data} />}
      </main>
    </div>
    <footer className={S.FOOTER}>
      <div className={S.FEEDBACK}>
        {error && <p role="alert">{error}</p>}
        {needsRead && <p role="status">名册可能已变化，请重新读取后再保存。</p>}
        {draft && !needsRead && <p role="status">{issue || `${scopeLabels[scope]}名册有未保存的修改。`}</p>}
        {notice && <p role="status">{notice}</p>}
        {busy === 'advisor_toggle' && <p role="status">正在保存总开关…</p>}
        {busy === 'advisor_apply' && <p role="status">正在重新应用到热会话…</p>}
        {(['toggle', 'user', 'project'] as const).map(target => {
          const failure = failures[target];
          if (!failure) return null;
          const label = target === 'toggle' ? '总开关' : `${scopeLabels[target]}名册`;
          return <div key={target} className="flex flex-wrap items-center gap-x-1">
            <p role="alert">{label}已保存，{failure.failed} 个热会话应用失败。</p>
            <button type="button" className={A.AGENT_NOTICE_BTN} disabled={!!busy} data-advisor-retry={target}
              aria-label={`重新应用${label}`} onClick={() => { void session.retry(target); }}>重试应用</button>
          </div>;
        })}
      </div>
      <div className="ml-auto flex flex-wrap justify-end gap-2">
        <button type="button" className={A.AGENT_ICON_BTN} aria-label="重新读取顾问设置" title="重新读取顾问设置" disabled={!!busy}
          onClick={reload}><RotateCw size={16} /></button>
        <button type="button" className={E.AGENT_EDITOR_BTN} disabled={writing}
          onClick={() => leave(back)}>取消</button>
        <button type="button" className={E.AGENT_EDITOR_BTN_PRIMARY} disabled={locked || !draft || !!issue} data-advisor-save
          onClick={() => { void session.save(); }}>{busy === 'advisor_save' ? '正在保存…' : '保存并应用'}</button>
      </div>
    </footer>
    {confirm && <AdvisorDialog title={confirm.title} description={confirm.description} close={() => setConfirm(undefined)}>
      <div className={E.AGENT_EDITOR_ACTIONS}>
        <button type="button" className={E.AGENT_EDITOR_BTN} data-agent-cancel data-advisor-autofocus onClick={() => setConfirm(undefined)}>继续编辑</button>
        <button type="button" className={confirm.delete ? E.AGENT_EDITOR_BTN_DANGER : E.AGENT_EDITOR_BTN_PRIMARY} onClick={() => {
          setConfirm(undefined);
          confirm.action();
        }}>{confirm.delete ? '删除顾问' : '放弃修改'}</button>
      </div>
    </AdvisorDialog>}
  </section>;
}
