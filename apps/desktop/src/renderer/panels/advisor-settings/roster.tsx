/** 仅编辑所选层原始名册，另外展示宿主发现的已保存生效事实。 */
import { BookOpenText, Eye, Plus, Search, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import type { AgentSettingsSnapshot, AdvisorSettingsScope, AdvisorSettingsSnapshot } from '@omp-bot/protocol';
import { catalogFilter } from '../agent-settings/catalog-data';
import * as E from '../agent-settings/editor.styles';
import * as A from '../agent-settings/styles';
import { AdvisorModelField } from './model-field';
import { validAdvisorInterval } from './session';
import type { AdvisorDraft, AdvisorDraftEntry } from './session';
import * as S from './styles';

/** 已保存层来源也用于热应用反馈。 */
export const scopeLabels = { user: '全局', project: '当前项目' } as const;

/** 可搜索的原始层目录；共享指令与单项分开编辑。 */
export function AdvisorRoster({ document, scope, selected, locked, busy, selectScope, select, add }: {
  /** 所选层的原始草稿。 */ document?: AdvisorDraft;
  /** 名册所选层。 */ scope: AdvisorSettingsScope;
  /** 条目索引；空值表示共享指令。 */ selected: number | null;
  /** 本层不能写入。 */ locked: boolean;
  /** 请求期间不切换名册范围。 */ busy?: boolean;
  /** 切层前由父面板处理放弃确认。 */ selectScope(scope: AdvisorSettingsScope): void;
  /** 选择要编辑的条目。 */ select(index: number | null): void;
  /** 在该层追加新条目。 */ add(): void;
}) {
  const [query, setQuery] = useState('');
  const matches = catalogFilter(query);
  const advisors = document?.advisors;
  const rows = advisors?.flatMap((entry, index) => {
    const name = entry.name.trim() || '未命名顾问';
    return matches(name, entry.model) ? [<button type="button" className={S.ROSTER_ROW} key={index}
      aria-current={selected === index} data-advisor-entry={entry.name} onClick={() => select(index)}>
      <Eye size={16} className="shrink-0" aria-hidden="true" /><span className={A.AGENT_CATALOG_NAME}>{name}</span>
      <small>{entry.enabled === false ? '停用' : '启用'}</small>
    </button>] : [];
  });
  return <aside className={S.RAIL} aria-label="顾问名册">
    <div className={S.SCOPE_TABS} role="group" aria-label="名册范围">
      {(['user', 'project'] as const).map(id => <button type="button" className={A.AGENT_TAB_BTN} key={id}
        aria-pressed={scope === id} data-advisor-scope={id} disabled={busy} onClick={() => selectScope(id)}>{scopeLabels[id]}</button>)}
    </div>
    <div className={S.DIRECTORY_TOOLS}>
      <label className={A.AGENT_FINDER}><Search size={15} aria-hidden="true" />
        <input className={A.AGENT_FINDER_INPUT} type="search" aria-label="搜索顾问" placeholder="搜索顾问" value={query}
          autoComplete="off" onChange={event => setQuery(event.currentTarget.value)} />
      </label>
      <button type="button" className={A.AGENT_ADD_BTN} disabled={locked} aria-label="添加顾问" onClick={() => { setQuery(''); add(); }}>
        <Plus size={16} aria-hidden="true" />添加
      </button>
    </div>
    <div className={S.ROSTER} data-advisor-roster>
      {rows}
      {advisors && !rows?.length && <p className={A.AGENT_CATALOG_EMPTY}>{query ? '没有匹配的顾问。' : '本层没有单独配置的顾问。'}</p>}
    </div>
    <button type="button" className={S.ROSTER_ROW} disabled={!document} aria-current={selected === null}
      data-advisor-shared onClick={() => select(null)}>
      <BookOpenText size={16} className="shrink-0" aria-hidden="true" />共享指令
    </button>
  </aside>;
}

/** 配置同一层的单项，不把继承折算为显式值。 */
export function AdvisorFields({ entry, data, tools, change, remove }: {
  /** 当前单项原始草稿。 */ entry: AdvisorDraftEntry;
  /** 用于选择模型的同作用域目录。 */ data?: AgentSettingsSnapshot;
  /** 热会话实际可用工具；冷会话未知。 */ tools?: string[];
  /** 仅更新已编辑字段。 */ change(patch: Partial<AdvisorDraftEntry>): void;
  /** 删除前交给父面板确认。 */ remove(): void;
}) {
  const id = useId();
  const enabled = entry.enabled !== false;
  return <>
    <div className={S.SECTION_HEADER}>
      <div><h3 className="text-base font-semibold">顾问配置</h3><small>此开关只控制这位顾问。</small></div>
      <button type="button" className={A.AGENT_POWER_SWITCH} role="switch" aria-checked={enabled}
        aria-label="启用此顾问" onClick={() => change({ enabled: !enabled })} />
    </div>
    <label className={E.AGENT_EDITOR_FIELD_LABEL}>名称
      <input className={E.AGENT_EDITOR_INPUT} type="text" value={entry.name} aria-invalid={!entry.name.trim() || undefined}
        data-advisor-name onChange={event => change({ name: event.currentTarget.value })} />
    </label>
    <AdvisorModelField data={data} value={entry.model} change={model => change({ model })} />
    <div className={S.CONTROL_PAIR}>
      <label className={E.AGENT_EDITOR_FIELD_LABEL}>审阅时机
        <select className={E.AGENT_EDITOR_INPUT} value={entry.reviewMode ?? ''}
          onChange={event => change({ reviewMode: (event.currentTarget.value || undefined) as AdvisorDraftEntry['reviewMode'] })}>
          <option value="">沿用默认时机</option>
          <option value="turn">每轮</option>
          <option value="agent-end">仅最终答复</option>
        </select>
      </label>
      <label className={E.AGENT_EDITOR_FIELD_LABEL}>审阅间隔
        <input className={E.AGENT_EDITOR_INPUT} type="number" min={1} max={Number.MAX_SAFE_INTEGER} step={1} inputMode="numeric"
          value={entry.reviewInterval ?? ''} placeholder="沿用默认间隔" aria-describedby={`${id}-interval`}
          aria-invalid={!validAdvisorInterval(entry.reviewInterval) || undefined}
          onChange={event => change({ reviewInterval: event.currentTarget.validity.badInput ? '-' : event.currentTarget.value || undefined })} />
      </label>
      <p className={S.CONTROL_HINT} id={`${id}-interval`}>每隔指定次数审阅一次符合所选时机的更新。留空用默认间隔。</p>
    </div>
    <label className={E.AGENT_EDITOR_FIELD_LABEL}>等待积压
      <select className={E.AGENT_EDITOR_INPUT} value={entry.syncBacklog ?? ''}
        onChange={event => change({ syncBacklog: (event.currentTarget.value || undefined) as AdvisorDraftEntry['syncBacklog'] })}>
        <option value="">继承全局策略</option>
        <option value="off">关闭</option>
        <option value="1">等待至积压少于 1 条</option>
        <option value="3">等待至积压少于 3 条</option>
        <option value="5">等待至积压少于 5 条</option>
        <option value="strict">严格等待</option>
      </select>
      <small>指定条数时最多等 30 秒；严格等待则等到所有已排队的审阅完成。</small>
    </label>
    <AdvisorTools value={entry.tools} available={tools} change={tools => change({ tools })} />
    <label className={E.AGENT_EDITOR_FIELD_LABEL}>专属指令
      <textarea className={E.AGENT_EDITOR_TEXTAREA} rows={4} value={entry.instructions ?? ''}
        onChange={event => change({ instructions: event.currentTarget.value || undefined })} />
    </label>
    <div><button type="button" className={A.AGENT_DEF_DELETE_BTN} onClick={remove}>
      <Trash2 size={15} aria-hidden="true" />删除顾问
    </button></div>
  </>;
}

/** 未返回热会话工具时，只能保留或移除已配置项，不能猜测目录。 */
export function AdvisorTools({ value, available, change }: {
  /** 明确选择；空数组禁用工具，未设置则继承。 */ value?: string[];
  /** 当前热会话实际工具。 */ available?: string[];
  /** 保留继承与禁用的区别。 */ change(tools?: string[]): void;
}) {
  const names = value && new Set(available);
  if (value && names) for (const tool of value) names.add(tool);
  return <fieldset className={S.TOOL_GROUP}>
    <legend className={E.AGENT_EDITOR_SCOPE_LEGEND}>工具</legend>
    <select className={E.AGENT_EDITOR_INPUT} aria-label="工具配置" value={value ? 'custom' : 'inherit'}
      onChange={event => change(event.currentTarget.value === 'custom' ? [] : undefined)}>
      <option value="inherit">继承原生默认工具</option>
      <option value="custom">指定工具</option>
    </select>
    {value && <>
      {!!names?.size && <div className={S.TOOL_LIST}>
        {Array.from(names, tool => <label className={S.TOOL_OPTION} key={tool}>
          <input type="checkbox" className={E.AGENT_EDITOR_RADIO} checked={value.includes(tool)} onChange={event => {
            change(event.currentTarget.checked ? [...value, tool] : value.filter(item => item !== tool));
          }} />
          <span>{tool}{!available?.includes(tool) && <small> · 已配置{available ? '，当前不可用' : ''}</small>}</span>
        </label>)}
      </div>}
      {value.length ? <div className={S.SECTION_HEADER}>
        <small>取消勾选可移除已配置工具。</small>
        <button type="button" className={A.AGENT_NOTICE_BTN} onClick={() => change([])}>清空所选工具</button>
      </div> : <small>未选择工具，明确不使用任何工具。</small>}
    </>}
    {!available ? <small>未取得热会话的可用工具；不提供新的工具选项。</small>
      : !available.length && <small>当前热会话没有可使用的工具。</small>}
  </fieldset>;
}

/** 生效事实只读，不自动把全局项复制到当前项目。 */
export function AdvisorEffective({ data }: { /** 宿主返回的生效名册。 */ data: AdvisorSettingsSnapshot }) {
  return <details className={S.FACTS} data-advisor-effective-roster open>
    <summary className="cursor-pointer font-medium">已保存的生效名册（{data.effective.length} 位显式顾问）</summary>
    <p className="agent-setting-note">当前项目的同名项优先；共享指令按原生规则合并。</p>
    {data.effective.length ? <ul className="divide-y divide-hairline">
      {data.effective.map(entry => <li className={S.FACT_ROW} key={`${entry.source}:${entry.name}`}>
        <span>{entry.name} · {scopeLabels[entry.source]}</span><small>{entry.model ?? '默认 @advisor'}</small>
      </li>)}
    </ul> : <p className="agent-setting-note">没有显式顾问，启用后由 SDK 按默认规则选择顾问。</p>}
    {data.sharedInstructions && <div><h4 className="font-medium">已保存的合并共享指令</h4>
      <pre className={A.AGENT_PROMPT}>{data.sharedInstructions}</pre></div>}
  </details>;
}
