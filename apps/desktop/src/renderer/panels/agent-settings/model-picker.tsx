/** 模型选择尊重作用层能力；展示引用者与项目优先级后才保存。 */
import { Box, Check, RotateCcw, Search, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { AgentSettingsSnapshot } from '@omp-bot/protocol';
import { RoleMark } from './catalog';
import { catalogFilter, modelKey, propertyLabels, roleLabel, roleReferences, resolvedModel } from './catalog-data';
import { EditorActions, EditorTitle } from './definition-editor';
import type { EditorFormProps } from './definition-editor';
import * as E from './editor.styles';
import type { EditorTarget } from './inspector';
import { AGENT_FINDER, AGENT_FINDER_INPUT } from './styles';

interface Option {
  /** 原生选择值，空项仅清除一层绑定或一个覆盖。 */ value: string;
  /** 可见模型、角色或动作名称。 */ title: string;
  /** 可选的能力或解析说明。 */ note?: string;
  /** 供应商或引用分组。 */ group?: string;
  /** 搜索接受目录展示名。 */ searchName?: string;
  /** 角色、模型或动作图标。 */ mark: ReactNode;
}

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
    const options: Option[] = [{ value: '', title: binding ? '清除此层绑定' : '沿用代理默认值',
      note: binding ? '由 SDK 重新解析' : '清除全局覆盖', mark: <RotateCcw size={17} /> }];
    if (!binding) {
      if (target.property !== 'model') options.push({ value: 'on', title: '开启', mark: <Check size={17} /> },
        { value: 'off', title: '关闭', mark: <X size={17} /> });
      for (const role of data.roles.filter(role => !role.kindOnly)) options.push({ value: `@${role.id}`, title: `@${role.id}`, group: '引用角色',
        note: resolvedModel(role.resolved, data)?.id ?? roleLabel(role.id), mark: <RoleMark role={role.id} size={18} /> });
    }
    const allowed = binding ? new Set(target.role.allowedModels) : undefined;
    const modelMark = <Box size={17} />;
    for (const model of data.models) {
      const value = modelKey(model);
      if (allowed ? !allowed.has(value) : model.roleOnly) continue;
      options.push({ value, title: model.id, group: model.provider, searchName: model.name,
        note: model.contextWindow ? `${Math.round(model.contextWindow / 1000)}K` : undefined, mark: modelMark });
    }
    return options;
  }, [binding, data, target]);
  const [query, setQuery] = useState('');
  const [picked, pick] = useState<{ /** 输入的选择类型。 */ kind: 'option' | 'custom'; /** 精确原生值。 */ value: string }>(() => ({
    kind: !binding && !entries.some(entry => entry.value === before) ? 'custom' : 'option', value: before,
  }));
  const [expression, setExpression] = useState(before);
  const options = useRef<HTMLDivElement>(null);
  const filter = catalogFilter(query);
  const results = new Map<string, Option[]>();
  for (const entry of entries) {
    if (!filter(entry.title, entry.value, entry.searchName, entry.note, entry.group)) continue;
    const group = entry.group ?? '';
    let rows = results.get(group);
    if (!rows) results.set(group, rows = []);
    rows.push(entry);
  }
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
      <label className={AGENT_FINDER}><Search size={16} />
        <input className={AGENT_FINDER_INPUT} type="search" aria-label="搜索可用模型" data-agent-editor-focus autoComplete="off" spellCheck={false}
          placeholder="搜索名称或供应商" value={query} readOnly={form.busy} onChange={event => setQuery(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229 || !['Enter', 'ArrowDown'].includes(event.key)) return;
            event.preventDefault();
            if (form.busy) return;
            const first = options.current?.querySelector<HTMLInputElement>('input');
            first?.click();
            first?.focus();
          }} />
      </label>
      <div className={E.AGENT_MODEL_OPTIONS} ref={options} role="group" aria-label="可选模型">
        {Array.from(results, ([group, rows]) => <div className="agent-model-group" key={group}>
          {group && <small className={E.AGENT_MODEL_GROUP_TITLE}>{group}</small>}
          {rows.map(entry => <label className={E.AGENT_MODEL_OPTION} data-model-option={entry.value} key={entry.value}>
            <input className={E.AGENT_MODEL_OPTION_RADIO} type="radio" name="agent-model-option" checked={picked.kind === 'option' && picked.value === entry.value}
              onChange={() => pick({ kind: 'option', value: entry.value })} disabled={form.busy} />
            {entry.mark}<span>{entry.title}</span>{entry.note && <small>{entry.note}</small>}
            <Check size={15} className={E.AGENT_MODEL_TICK} />
          </label>)}
        </div>)}
        {!results.size && <p className="agent-setting-note">没有匹配的模型。</p>}
      </div>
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
