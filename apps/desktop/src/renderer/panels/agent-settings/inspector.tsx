/** 详情展示生效配置及其来源，调用编排层保存，不在界面中估算回退。 */
import { Box, ChevronDown, ChevronRight, Pencil, RotateCcw } from 'lucide-react';
import type { ReactNode } from 'react';
import type { AgentOverrideProperty, AgentSettingsAgent, AgentSettingsRole, AgentSettingsSnapshot, ModelSummary } from '@omp-bot/protocol';
import { AgentAvatar } from '../../subagents/avatar';
import { RoleMark } from './catalog';
import { definitionAvatar, effectiveOverride, effortChoices, effortLabels, effortOverride, propertyLabels, resolvedModel,
  roleLabel, roleReferences, sourceLabels, splitSelector } from './catalog-data';
import type { SettingsWrite } from './settings-session';
import * as S from './styles';

/** 编辑器固定打开时的目标与版本，失败不会悄悄改用新的目标。 */
export type EditorTarget =
  | { /** 开始新增定义。 */ kind: 'create' }
  | { /** 修改或删除当前自定义定义。 */ kind: 'edit' | 'delete'; /** 已确认打开的定义。 */ agent: AgentSettingsAgent }
  | { /** 修改一项代理覆盖。 */ kind: 'override'; /** 代理定义。 */ agent: AgentSettingsAgent;
      /** 允许修改的覆盖项。 */ property: AgentOverrideProperty }
  | { /** 修改角色绑定。 */ kind: 'role'; /** 当前角色。 */ role: AgentSettingsRole;
      /** 修改的配置层。 */ scope: 'project' | 'global' };

function Hero({ title, caption, icon, children }: {
  /** 主标题。 */ title: string;
  /** 可复制的原生来源或标识。 */ caption: string;
  /** 在目录和详情中一致的标识图。 */ icon: ReactNode;
  /** 与标题平齐的操作。 */ children?: ReactNode;
}) {
  return <header className={S.AGENT_HERO}>{icon}
    <div><h2 className={S.AGENT_HERO_TITLE} tabIndex={-1} data-agent-heading>{title}</h2><small className={S.AGENT_HERO_CAPTION} title={caption}>{caption}</small></div>{children}
  </header>;
}

function Property({ name, note, children }: {
  /** 设置项名称。 */ name: string;
  /** 写入层或生效来源。 */ note?: string;
  /** 设置值或编辑入口。 */ children: ReactNode;
}) {
  return <div className={S.AGENT_PROPERTY}><div><b>{name}</b>{note && <small>{note}</small>}</div><div>{children}</div></div>;
}

function Tags({ values }: { /** 简短的模型、档位或工具标识。 */ values: readonly string[] }) {
  return <div className={S.AGENT_TAGS}>{values.map(value => <code className={S.AGENT_TAG_CODE} key={value}>{value}</code>)}</div>;
}

/** 模型目录项的上下文、思考能力及当前所解析的角色。 */
export function ModelInspector({ model, data, go }: {
  /** 所选注册表模型。 */ model: ModelSummary;
  /** 当前配置。 */ data: AgentSettingsSnapshot;
  /** 打开相应角色。 */ go(id: string): void;
}) {
  const bound = data.roles.filter(role => resolvedModel(role.resolved, data) === model);
  const efforts = effortChoices(model);
  return <>
    <Hero title={model.id} caption={model.provider} icon={<Box size={44} className={S.AGENT_MODEL_MARK} />} />
    <p className={S.AGENT_PURPOSE}>离线目录显示的模型能力，未发起供应商请求。</p>
    <section className={S.AGENT_PROPERTIES}>
      <Property name="上下文窗口">{model.contextWindow ? `${model.contextWindow.toLocaleString('zh-CN')} 词元` : '未知'}</Property>
      <Property name="思考等级">{efforts.length ? <Tags values={efforts.map(level => effortLabels[level] ?? level)} /> : '不支持调档'}</Property>
      <Property name="当前角色">{bound.length ? <Tags values={bound.map(role => `@${role.id}`)} /> : '未绑定'}</Property>
    </section>
    <h3 className={S.AGENT_CAPTION}>管理角色</h3>
    {data.roles.map(role => <button type="button" className={S.AGENT_REFERENCE_BTN} key={role.id} onClick={() => go(`@${role.id}`)}>
      <RoleMark role={role.id} size={20} /><span>@{role.id}</span><small>{roleLabel(role.id)}</small><ChevronRight size={15} />
    </button>)}
  </>;
}

/** 角色详情把生效解析与两层可写绑定分开。 */
export function RoleInspector({ role, data, locked, open, go }: {
  /** 所选模型角色。 */ role: AgentSettingsRole;
  /** 当前配置。 */ data: AgentSettingsSnapshot;
  /** 当前是否有未完成的设置读写。 */ locked: boolean;
  /** 打开指定配置层的模型选择器。 */ open(target: EditorTarget): void;
  /** 查看直接引用者。 */ go(id: string): void;
}) {
  const agents = roleReferences(role.id, data);
  const source = { global: '全局', project: '当前项目', default: '默认' }[role.source];
  return <>
    <Hero title={`@${role.id}`} caption={`模型角色 · ${roleLabel(role.id)}`} icon={<RoleMark role={role.id} size={56} />} />
    <p className={S.AGENT_PURPOSE}>项目设置优先于全局。未绑定时，按 OMP 默认规则选择。</p>
    <section className={S.AGENT_PROPERTIES}>
      <Property name="当前解析" note={source}><strong>{role.resolved || '暂无可用模型'}</strong></Property>
      {(['project', 'global'] as const).map(scope => {
        const name = scope === 'project' ? '当前项目' : '全局';
        return <Property key={scope} name={name} note={scope === 'global' ? '所有项目' : undefined}>
          <button type="button" className={S.AGENT_PICK_BTN} aria-label={`绑定${name}模型`} aria-disabled={locked}
            onClick={() => open({ kind: 'role', role, scope })}>
            <span>{role[scope] || '未指定'}</span><ChevronDown size={15} />
          </button>
        </Property>;
      })}
    </section>
    <h3 className={S.AGENT_CAPTION}>引用此角色的代理 <small>{agents.length}</small></h3>
    {agents.map(agent => <button type="button" className={S.AGENT_REFERENCE_BTN} key={agent.name} onClick={() => go(agent.name)}>
      <AgentAvatar avatar={definitionAvatar(agent.name)} size={24} /><span>{agent.name}</span>
      <small>{sourceLabels[agent.source]}</small><ChevronRight size={15} />
    </button>)}
    {!agents.length && <p className={S.AGENT_NOTE}>当前没有代理直接引用此角色。</p>}
    <p className={S.AGENT_NOTE}>修改角色不会切换主会话，也不会打断已派发的任务。</p>
  </>;
}

/** 代理详情区分定义、全局保存值与生效值；只对全局覆盖显示恢复入口。 */
export function AgentInspector({ agent, data, locked, open, save }: {
  /** SDK 实际采用的定义。 */ agent: AgentSettingsAgent;
  /** 当前配置及模型目录。 */ data: AgentSettingsSnapshot;
  /** 读写期间不可重复提交。 */ locked: boolean;
  /** 打开定义或覆盖项的编辑器。 */ open(target: EditorTarget): void;
  /** 提交单项覆盖或启停操作。 */ save(change: SettingsWrite): void;
}) {
  const { name, source, resolved } = agent;
  const path = agent.definition?.path ?? agent.filePath;
  const original = agent.model?.join(',');
  const selector = splitSelector(agent.overrideModel || original || agent.patterns.join(','), data);
  const current = resolvedModel(resolved, data);
  const projectModelTakesPrecedence = agent.overrideModel !== agent.globalOverrides?.model;
  const choices = current && selector.base && !selector.base.includes(',') && !projectModelTakesPrecedence ? effortChoices(current) : [];
  const appliedLevel = agent.overrideModel ? (selector.effort ?? '') : '';
  const globalToggle = agent.globalDisabled;

  function configureEffort(level: string) {
    if (locked || level === appliedLevel) return;
    save({ type: 'override', name, property: 'model', value: effortOverride(agent, level, data) });
  }

  function modelSetting(property: AgentOverrideProperty) {
    const active = effectiveOverride(agent, property);
    const saved = agent.globalOverrides?.[property];
    const base = property === 'model' ? ((active || original) ? selector.base : '沿用默认') : (agent[property] || '关闭');
    const value = property === 'model' ? base : active || base;
    const display = value === 'on' ? '开启' : value === 'off' ? '关闭' : value;
    const label = propertyLabels[property];
    const origin = active === undefined ? '沿用定义' : saved === active ? '全局覆盖' : '生效覆盖';
    return <Property key={property} name={label} note={origin}>
      <div className={S.AGENT_SETTING_VALUE}><button type="button" className={S.AGENT_PICK_BTN}
        data-role-reference={display.startsWith('@') || undefined} aria-label={property === 'model' ? '选择代理模型' : `选择${label}`}
        aria-disabled={locked} onClick={() => { if (!locked) open({ kind: 'override', agent, property }); }}>
        <span>{display}</span><ChevronDown size={15} />
      </button>
      {saved !== undefined && <button type="button" className={S.AGENT_RESET_BTN}
        aria-label={`恢复${label}默认值`} title={`清除全局${label}覆盖`} aria-disabled={locked}
        onClick={() => { if (!locked) save({ type: 'override', name, property, value: null }); }}><RotateCcw size={15} /></button>}
      </div>
      {saved !== undefined && saved !== active && <small>已保存全局覆盖：{saved}</small>}
      {property === 'model' && <small>{resolved ? `当前解析：${resolved}` : '当前目录未解析出可用模型。'}</small>}
    </Property>;
  }

  return <>
    <Hero title={name} caption={`${agent.inherited ? '项目继承 · ' : `${sourceLabels[source]} · `}${path || 'OMP'}`}
      icon={<AgentAvatar avatar={definitionAvatar(name)} size={56} />}>
      <button type="button" className={S.AGENT_POWER_SWITCH} role="switch" aria-label="启用子代理" aria-checked={!agent.disabled}
        aria-disabled={locked} title={agent.disabled ? '启用子代理' : '停用子代理'}
        onClick={() => { if (!locked) save({ type: 'toggle', name, disabled: !agent.disabled }); }} />
    </Hero>
    <p className={S.AGENT_PURPOSE}>{agent.description}</p>
    {agent.inherited && <p className={S.AGENT_DEF_ORIGIN}>继承自上级目录；原定义在当前项目中只读。</p>}
    {agent.definition && <div className={S.AGENT_DEF_ACTIONS}>
      <button type="button" className={S.AGENT_DEF_EDIT_BTN} aria-disabled={locked} onClick={() => { if (!locked) open({ kind: 'edit', agent }); }}><Pencil size={14} />编辑定义</button>
      <button type="button" className={S.AGENT_DEF_DELETE_BTN} aria-disabled={locked} onClick={() => { if (!locked) open({ kind: 'delete', agent }); }}>删除定义</button>
    </div>}
    <section className={S.AGENT_PROPERTIES}>
      {modelSetting('model')}
      <Property name="思考等级" note={!appliedLevel && agent.thinkingLevel ? `定义：${effortLabels[agent.thinkingLevel] ?? agent.thinkingLevel}` : undefined}>
        {choices.length ? <div className={S.AGENT_LEVELS} role="group" aria-label="思考等级">
          {['', ...choices].map(level => <button type="button" className={S.AGENT_LEVEL_BTN} key={level} aria-pressed={appliedLevel === level}
            aria-disabled={locked} onClick={() => configureEffort(level)}>{level ? effortLabels[level] : '默认'}</button>)}
        </div> : <small>{projectModelTakesPrecedence ? '项目覆盖优先，可在模型选择中编辑全局表达式。'
          : selector.base.includes(',') ? '按选择表达式决定' : current ? '模型不支持调档' : '待模型解析'}</small>}
      </Property>
      {modelSetting('prewalk')}{modelSetting('advisor')}
      <Property name="工具" note="定义声明，不代表授权">
        {agent.tools?.length ? <Tags values={agent.tools} /> : <small>{agent.tools ? '未声明工具' : '沿用原生工具范围'}</small>}
      </Property>
    </section>
    <h3 className={S.AGENT_CAPTION}>系统提示词 <small>{agent.definition ? '来自定义文件' : '只读'}</small></h3>
    <pre className={S.AGENT_PROMPT} tabIndex={0} aria-label="系统提示词">{agent.systemPrompt || '未提供系统提示词。'}</pre>
    {globalToggle !== undefined && globalToggle !== agent.disabled && <p className={S.AGENT_NOTE}>全局启停：{globalToggle ? '停用' : '启用'}。</p>}
    <p className={S.AGENT_NOTE}>启停与覆盖写入全局配置，项目设置优先。更改从下次派发起生效。</p>
  </>;
}
