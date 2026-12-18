/** 模型选择尊重作用层能力；展示引用者与项目优先级后才保存。 */
import { Check, RotateCcw, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import type { AgentSettingsSnapshot } from '@omp-bot/protocol';
import { RoleMark } from './catalog';
import { propertyLabels, roleLabel, roleReferences, resolvedModel } from './catalog-data';
import { EditorActions, EditorTitle } from './definition-editor';
import type { EditorFormProps } from './definition-editor';
import * as E from './editor.styles';
import type { EditorTarget } from './inspector';
import { catalogModelOptions, ModelOptions } from './model-options';
import type { ModelOption } from './model-options';

/** 同一选择器可保存一个角色绑定或一个代理覆盖。 */
export function ModelPicker({ target, data, cwd, form }: {
  /** 必须确认的写入目标。 */ target: Extract<EditorTarget, { kind: 'role' | 'override' }>;
  /** 当前真实可用目录。 */ data: AgentSettingsSnapshot;
  /** 当前项目的受控工作目录，仅显示。 */ cwd: string;
  /** 共享提交状态与反馈。 */ form: EditorFormProps;
}) {
  const binding = target.kind === 'role';
  const before = (binding ? target.role[target.scope] : target.agent.globalOverrides?.[target.property]) ?? '';
  const title = binding ? '绑定模型角色' : `选择${propertyLabels[target.property]}`;
  const project = binding && target.scope === 'project';
  const entries = useMemo(() => {
    const options: ModelOption[] = [{ value: '', title: binding ? '清除此层绑定' : '沿用代理默认值',
      note: binding ? '由 SDK 重新解析' : '清除全局覆盖', mark: <RotateCcw size={17} /> }];
    if (!binding) {
      if (target.property !== 'model') options.push({ value: 'on', title: '开启', mark: <Check size={17} /> },
        { value: 'off', title: '关闭', mark: <X size={17} /> });
      for (const role of data.roles.filter(role => !role.kindOnly)) options.push({ value: `@${role.id}`, title: `@${role.id}`, group: '引用角色',
        note: resolvedModel(role.resolved, data)?.id ?? roleLabel(role.id), mark: <RoleMark role={role.id} size={18} /> });
    }
    return options.concat(catalogModelOptions(data.models, binding ? new Set(target.role.allowedModels) : undefined));
  }, [binding, data, target]);
  const [picked, pick] = useState<{ /** 输入的选择类型。 */ kind: 'option' | 'custom'; /** 精确原生值。 */ value: string }>(() => ({
    kind: !binding && !entries.some(entry => entry.value === before) ? 'custom' : 'option', value: before,
  }));
  const [expression, setExpression] = useState(before);
  const value = picked.kind === 'custom' ? expression.trim() : picked.value;
  const unchanged = value === before;
  const valid = !unchanged && (picked.kind !== 'custom' || value.length > 0);
  const references = binding ? roleReferences(target.role.id, data) : [];

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || form.busy || form.needsRead) return;
    void form.save(binding ? { type: 'role', role: target.role.id, scope: target.scope, value: value || null }
      : { type: 'override', name: target.agent.name, property: target.property, value: value || null });
  }

  const scope = project ? `当前项目 · ${cwd || data.projectAgentsPath}` : '全局 · 所有项目';
  return <form className={E.AGENT_EDITOR_FORM} onSubmit={submit} aria-busy={form.busy || undefined}>
    <EditorTitle heading={title}>{binding ? `@${target.role.id} · ${scope}` : `${target.agent.name} · 全局覆盖`}</EditorTitle>
    <div className={E.AGENT_MODEL_PICKER_BODY}>
      <ModelOptions entries={entries} value={picked.kind === 'option' ? picked.value : undefined}
        choose={value => pick({ kind: 'option', value })} busy={form.busy} name="agent-model-option" />
      {binding ? <div className={E.AGENT_EDITOR_NOTE}>
        {!project && target.role.project && <p>当前项目已单独绑定，仍使用项目设置。</p>}
        <p>{references.length ? `当前直接引用：${references.map(agent => agent.name).join('、')}。` : '当前没有代理直接引用此角色。'}</p>
      </div> : <div className={E.AGENT_MODEL_EXPRESSION}>
        <label className={E.AGENT_MODEL_EXPRESSION_LABEL}><input className={E.AGENT_EDITOR_RADIO} type="radio" name="agent-model-option" checked={picked.kind === 'custom'} disabled={form.busy}
          onChange={() => pick({ kind: 'custom', value: '' })} />输入选择表达式</label>
        <input className={E.AGENT_EDITOR_INPUT} type="text" aria-label="选择表达式" autoComplete="off" spellCheck={false} maxLength={512}
          placeholder="@smol:medium, @slow" readOnly={form.busy} value={expression} onChange={event => {
            pick({ kind: 'custom', value: '' });
            setExpression(event.currentTarget.value);
          }} />
      </div>}
    </div>
    <EditorActions form={form} label="保存更改" disabled={!valid} />
  </form>;
}
