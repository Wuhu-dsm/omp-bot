/** 模型角色、子代理覆盖与顾问共用的真实模型目录选择控件。 */
import { Box, Check, Search } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AgentSettingsSnapshot } from '@omp-bot/protocol';
import { catalogFilter, modelKey } from './catalog-data';
import * as E from './editor.styles';
import { AGENT_FINDER, AGENT_FINDER_INPUT } from './styles';

/** 可搜索的原生选择值及其展示信息。 */
export interface ModelOption {
  /** 原生选择值；空项不表示具体模型。 */ value: string;
  /** 可见模型、角色或动作名称。 */ title: string;
  /** 可选的能力或解析说明。 */ note?: string;
  /** 供应商或引用分组。 */ group?: string;
  /** 用于搜索的目录展示名。 */ searchName?: string;
  /** 角色、模型或动作图标。 */ mark: ReactNode;
}

/** 默认只列出会话模型，角色绑定则只列该角色允许的原生模型。 */
export function catalogModelOptions(models: AgentSettingsSnapshot['models'] | undefined, allowed?: ReadonlySet<string>): ModelOption[] {
  const options: ModelOption[] = [];
  const mark = <Box size={17} />;
  for (const model of models ?? []) {
    const value = modelKey(model);
    if (allowed ? !allowed.has(value) : model.roleOnly) continue;
    options.push({ value, title: model.id, group: model.provider, searchName: model.name,
      note: model.contextWindow ? `${Math.round(model.contextWindow / 1000)}K` : undefined, mark });
  }
  return options;
}

/** 选择控件仅修改调用方草稿，不保存绑定或配置。 */
export function ModelOptions({ entries, value, choose, busy, name: groupName }: {
  /** 按顺序分组的实际选项。 */ entries: readonly ModelOption[];
  /** 当前选中值，自定义表达式可不匹配任何行。 */ value?: string;
  /** 由调用方处理的选择。 */ choose(value: string): void;
  /** 写入期间保留展示。 */ busy?: boolean;
  /** 自定义表达式可复用此单选组。 */ name?: string;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const options = useRef<HTMLDivElement>(null);
  const filter = catalogFilter(query);
  const results = new Map<string, ModelOption[]>();
  for (const entry of entries) {
    if (!filter(entry.title, entry.value, entry.searchName, entry.note, entry.group)) continue;
    const group = entry.group ?? '';
    let rows = results.get(group);
    if (!rows) results.set(group, rows = []);
    rows.push(entry);
  }

  return <>
    <label className={AGENT_FINDER}><Search size={16} />
      <input className={AGENT_FINDER_INPUT} type="search" aria-label="搜索可用模型" data-agent-editor-focus autoComplete="off" spellCheck={false}
        placeholder="搜索名称或供应商" value={query} readOnly={busy} onChange={event => setQuery(event.currentTarget.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229 || !['Enter', 'ArrowDown'].includes(event.key)) return;
          event.preventDefault();
          if (busy) return;
          const first = options.current?.querySelector<HTMLInputElement>('input');
          first?.click();
          first?.focus();
        }} />
    </label>
    <div className={E.AGENT_MODEL_OPTIONS} ref={options} role="group" aria-label="可选模型">
      {Array.from(results, ([group, rows]) => <div className="agent-model-group" key={group}>
        {group && <small className={E.AGENT_MODEL_GROUP_TITLE}>{group}</small>}
        {rows.map(entry => <label className={E.AGENT_MODEL_OPTION} data-model-option={entry.value} key={entry.value}>
          <input className={E.AGENT_MODEL_OPTION_RADIO} type="radio" name={groupName ?? id} checked={value === entry.value}
            onChange={() => choose(entry.value)} disabled={busy} />
          {entry.mark}<span>{entry.title}</span>{entry.note && <small>{entry.note}</small>}
          <Check size={15} className={E.AGENT_MODEL_TICK} />
        </label>)}
      </div>)}
      {!results.size && <p className="agent-setting-note">没有匹配的模型。</p>}
    </div>
  </>;
}
