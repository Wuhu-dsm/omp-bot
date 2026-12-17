/** 草稿与原生定义分离；只有经过复核的确认操作才写入配置。 */
import { Folder, UserRound } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { AgentDefinitionScope, AgentSettingsAgent, AgentSettingsDraft, AgentSettingsSnapshot } from '@omp-bot/protocol';
import { definitionDestination, sourceLabels } from './catalog-data';
import * as E from './editor.styles';
import type { SettingsSession, SettingsWrite } from './settings-session';

/** 所有编辑状态复用同一个标题、反馈与表单底栏。 */
export interface EditorFormProps {
  /** 正在执行的操作，写入期间不可关闭编辑器。 */ busy: boolean;
  /** 当前操作的失败原因。 */ error?: string;
  /** 文件已写但重新发现失败，不能再提交。 */ needsRead?: boolean;
  /** 关闭编辑窗。 */ cancel(): void;
  /** 关闭并刷新配置，而不再次提交。 */ reload(): void;
  /** 提交单项已确认的变更。 */ save(change: SettingsWrite): Promise<void>;
}

/** 表单底栏保持在滚动区域外，失败始终可见。 */
export function EditorActions({ form, label, disabled, extra, danger = false }: {
  /** 当前表单编排。 */ form: EditorFormProps;
  /** 确认按钮的操作名称。 */ label: string;
  /** 表单不满足提交条件。 */ disabled?: boolean;
  /** 不写配置的次级操作。 */ extra?: ReactNode;
  /** 删除等不可逆操作使用危险色。 */ danger?: boolean;
}) {
  return <>
    {form.error && <p role="alert" className={E.AGENT_EDITOR_ERROR}>{form.error}</p>}
    <footer className={E.AGENT_EDITOR_ACTIONS}>
      {!form.needsRead && extra}
      <button type="button" className={E.AGENT_EDITOR_BTN} data-agent-cancel disabled={form.busy} onClick={form.cancel}>取消</button>
      {form.needsRead ? <button type="button" className={E.AGENT_EDITOR_BTN_PRIMARY} onClick={form.reload}>关闭并重新读取</button>
        : <button type="submit" className={danger ? E.AGENT_EDITOR_BTN_DANGER : E.AGENT_EDITOR_BTN_PRIMARY}
          disabled={form.busy || disabled}>{form.busy ? '正在处理…' : label}</button>}
    </footer>
  </>;
}

/** 编辑器标题统一用原生对话框的名称。 */
export function EditorTitle({ heading, children }: {
  /** 当前操作名称。 */ heading: string;
  /** 显示目标范围或操作说明。 */ children: ReactNode;
}) {
  return <header className={E.AGENT_EDITOR_HEADING}><h2 className={E.AGENT_EDITOR_TITLE} id="agent-settings-editor-title">{heading}</h2><p className={E.AGENT_EDITOR_SUBTITLE}>{children}</p></header>;
}

type DefinitionFields = Omit<AgentSettingsDraft, 'identifier'>;
const emptyDraft = { identifier: '', whenToUse: '', systemPrompt: '' };

function DefinitionInputs({ values, set, busy, focus }: {
  /** 当前可复核的定义内容。 */ values: DefinitionFields;
  /** 独立更新用途及原始提示词。 */ set(patch: Partial<DefinitionFields>): void;
  /** 写入期间保留文本但不能修改。 */ busy: boolean;
  /** 编辑定义时直接聚焦用途。 */ focus?: boolean;
}) {
  return <>
    <label className={E.AGENT_EDITOR_FIELD_LABEL}>适用场景<textarea className={E.AGENT_EDITOR_TEXTAREA} data-agent-editor-focus={focus || undefined} rows={3} value={values.whenToUse}
      placeholder="说明主代理何时应派发这个任务" required readOnly={busy}
      onChange={event => set({ whenToUse: event.currentTarget.value })} /></label>
    <label className={E.AGENT_EDITOR_FIELD_LABEL}>系统提示词<textarea className={E.AGENT_EDITOR_TEXTAREA} rows={7} value={values.systemPrompt} placeholder="描述职责、工作边界和期望的输出格式…"
      required readOnly={busy} onChange={event => set({ systemPrompt: event.currentTarget.value })} /></label>
  </>;
}

function ScopeInput({ scope, select, disabled }: {
  /** 当前选择的保存范围。 */ scope: AgentDefinitionScope;
  /** 生成与保存可共用该选择，不发出 IPC。 */ select(scope: AgentDefinitionScope): void;
  /** 写入期间锁定保存范围。 */ disabled: boolean;
}) {
  return <fieldset className={E.AGENT_EDITOR_SCOPE} disabled={disabled}><legend className={E.AGENT_EDITOR_SCOPE_LEGEND}>保存位置</legend>
    <label className={E.AGENT_EDITOR_SCOPE_OPTION}><input className={E.AGENT_EDITOR_RADIO} type="radio" name="agent-save-scope" checked={scope === 'project'} onChange={() => select('project')} /><Folder size={16} />当前项目</label>
    <label className={E.AGENT_EDITOR_SCOPE_OPTION}><input className={E.AGENT_EDITOR_RADIO} type="radio" name="agent-save-scope" checked={scope === 'user'} onChange={() => select('user')} /><UserRound size={16} />全局</label>
  </fieldset>;
}

/** 新建先确认职责和保存层级，再生成或手填能编辑的独立草稿。 */
export function CreateEditor({ data, form, session, generating }: {
  /** 当前真实定义及其保存位置。 */ data: AgentSettingsSnapshot;
  /** 公共编辑器状态。 */ form: EditorFormProps;
  /** 显式生成草稿；不使用当前会话或定义信息。 */ session: SettingsSession;
  /** 正在生成草稿，仍允许取消等待。 */ generating: boolean;
}) {
  const [scope, selectScope] = useState<AgentDefinitionScope>('project');
  const [description, setDescription] = useState('');
  const [stage, setStage] = useState<'describe' | 'manual' | 'generated'>('describe');
  const [draft, setDraft] = useState<AgentSettingsDraft>(emptyDraft);
  const [notice, setNotice] = useState('');
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (stage !== 'describe') body.current?.querySelector<HTMLElement>('[data-agent-editor-focus]')?.focus();
  }, [stage]);
  const id = draft.identifier.trim();
  const destination = stage !== 'describe' ? definitionDestination(data, scope, id) : undefined;
  const ready = !!destination?.valid && !!draft.whenToUse.trim() && !!draft.systemPrompt.trim();

  async function generate() {
    if (generating || !description.trim()) return;
    const result = await session.generate(description.trim());
    if (!result) return;
    if (stage === 'generated') setNotice('已更新草稿，请复核后再创建。');
    setStage('generated');
    setDraft(result);
  }

  function manual() {
    session.clearFeedback();
    setDraft({ ...emptyDraft, systemPrompt: description });
    setStage('manual');
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (form.busy || form.needsRead || generating) return;
    if (stage === 'describe') void generate();
    else if (ready) void form.save({ type: 'create', scope, ...draft, identifier: id });
  }

  // 生成可取消等待，写入不可中断；取消不会保存当前草稿。
  const controls = { ...form, busy: form.busy && !generating };
  return <form className={E.AGENT_EDITOR_FORM} onSubmit={submit} aria-busy={form.busy || undefined}>
    <EditorTitle heading={stage === 'describe' ? '新建子代理' : stage === 'manual' ? '手动新建子代理' : '复核子代理草稿'}>
      {stage === 'describe' ? '描述你要委派的工作，再复核并保存代理定义。' : '确认位置与内容后创建定义，命令行和桌面共用。'}
    </EditorTitle>
    <div className={E.AGENT_EDITOR_BODY} key={stage} ref={body}>
      <ScopeInput scope={scope} select={selectScope} disabled={form.busy} />
      {stage === 'describe' ? <>
        <label className={E.AGENT_EDITOR_FIELD_LABEL}>职责描述<textarea className={E.AGENT_EDITOR_TEXTAREA} data-agent-editor-focus rows={5} placeholder="描述代理的职责、适用场景和预期输出…"
          value={description} maxLength={8000} readOnly={generating} onChange={event => setDescription(event.currentTarget.value)}
          onKeyDown={event => {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (!form.busy) void generate();
            }
          }} /></label>
        <p className={E.AGENT_EDITOR_NOTE}>生成会单独调用配置中的模型，可能产生费用；不会提交定义或派发任务。</p>
      </> : <>
        {notice && <p role="status" className={E.AGENT_EDITOR_NOTE}>{notice}</p>}
        <label className={E.AGENT_EDITOR_FIELD_LABEL}>代理标识<input className={E.AGENT_EDITOR_INPUT} type="text" data-agent-editor-focus autoComplete="off" spellCheck={false} maxLength={80}
          value={draft.identifier} required readOnly={form.busy} placeholder="例如：test-reviewer"
          aria-invalid={!!destination?.issue || undefined} aria-describedby="agent-create-destination"
          onChange={event => setDraft({ ...draft, identifier: event.currentTarget.value })} /></label>
        {destination && <div className={E.AGENT_CREATE_LOCATION} id="agent-create-destination">
          <small title={destination.target}>{destination.target}</small>
          {!id && <small>用连字符连接 2 至 6 组小写字母或数字，最长 80 个字符。</small>}
          {destination.issue && <small>{destination.issue}</small>}
          {destination.note && <small>{destination.note}</small>}
        </div>}
        <DefinitionInputs values={draft} set={patch => setDraft({ ...draft, ...patch })} busy={form.busy} />
      </>}
    </div>
    <EditorActions form={controls} label={generating ? '正在生成…' : stage === 'describe' ? '生成草稿' : '创建子代理'}
      disabled={generating || (stage === 'describe' ? !description.trim() : !ready)}
      extra={stage === 'describe' ? <button type="button" className={E.AGENT_EDITOR_BTN} disabled={generating} onClick={manual}>手动填写</button>
        : stage === 'generated' ? <button type="button" className={E.AGENT_EDITOR_BTN} disabled={form.busy || form.needsRead} onClick={() => void generate()}>
          重新生成</button> : undefined} />
  </form>;
}

/** 以打开编辑器时的定义版本提交，冲突时保留用户输入。 */
export function ManageEditor({ agent, action, form }: {
  /** 打开编辑器时选中的定义。 */ agent: AgentSettingsAgent;
  /** 编辑内容或删除定义。 */ action: 'edit' | 'delete';
  /** 公共编辑器状态。 */ form: EditorFormProps;
}) {
  const [values, setValues] = useState<DefinitionFields>({ whenToUse: agent.description, systemPrompt: agent.systemPrompt ?? '' });
  const removing = action === 'delete';
  const { definition, source, name } = agent;
  if (!definition || source === 'bundled') return null;
  const ready = !!values.whenToUse.trim() && !!values.systemPrompt.trim();
  const changed = values.whenToUse !== agent.description || values.systemPrompt !== (agent.systemPrompt ?? '');
  return <form className={E.AGENT_EDITOR_FORM} aria-busy={form.busy || undefined} onSubmit={event => {
    event.preventDefault();
    if (form.busy || form.needsRead || (!removing && (!ready || !changed))) return;
    const target = { name, scope: source, revision: definition.revision };
    void form.save(removing ? { type: 'delete', ...target } : { type: 'edit', ...target, ...values });
  }}>
    <EditorTitle heading={removing ? '删除子代理定义' : '编辑子代理定义'}>
      {name} · {sourceLabels[source]} · {definition.path}
    </EditorTitle>
    <div className={E.AGENT_EDITOR_BODY}>
      {removing ? <>
        <p>永久删除所选定义，不移除同名覆盖、其他来源的定义或任务历史。</p>
        <p className={E.AGENT_EDITOR_NOTE}>{definition.fallback ? `删除后同名${sourceLabels[definition.fallback]}定义可能生效。`
          : '未发现同名回退定义。删除后此代理将不再注册。'}</p>
      </> : <>
        <DefinitionInputs values={values} set={patch => setValues({ ...values, ...patch })} busy={form.busy} focus />
        <p className={E.AGENT_EDITOR_NOTE}>标识与所属目录不变，原有工具、派发范围及其他声明原样保留。下次派发起生效。</p>
      </>}
    </div>
    <EditorActions form={form} label={removing ? '确认删除' : '保存更改'} danger={removing} disabled={!removing && (!ready || !changed)} />
  </form>;
}
