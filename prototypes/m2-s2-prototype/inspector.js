/** 只展示 SDK 返回的有效定义和解析结果，定义、用户覆盖与本次模型分开。 */
import { icon, flower, esc } from './ui.js';
import { avatar, avatarDeck } from './avatars.js';

// 编辑、筛选和重新读取配置不应让同一份定义换头像。
const definitions = new Map();
const draw = avatarDeck();
function portrait(name, size) {
  if (!definitions.has(name)) definitions.set(name, draw());
  return avatar(definitions.get(name), size);
}

export const levelNames = { off: '关闭', auto: '自动', minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最大', persistent: '持续' };
export const roles = { smol: '快速探索', slow: '深入分析', task: '通用任务', advisor: '审阅顾问' };
export const properties = { model: '模型', prewalk: '预研模型', advisor: '顾问模型' };
const sources = { project: '项目', user: '全局', bundled: '内置' };
const sourceIcon = { project: 'folder', user: 'user', bundled: 'box' };
const builtins = {
  scout: '快速搜索代码与资料，定位入口并汇总关键线索。', reviewer: '审查代码改动，识别缺陷和回归风险。',
  'security-reviewer': '只读审查安全风险，以仓库中的证据为依据。', task: '接手需要多个步骤才能完成的通用任务。',
  sonic: '执行范围明确的机械性修改或数据收集。',
};

/** 模型标识可能含冒号或斜杠，只按注册表的精确值匹配。 */
export function modelKey(model) { return `${model.provider}/${model.id}`; }

/** 区分继承、明确指定的档位和不支持调档的模型。 */
export function choices(model) {
  if (!model?.efforts.length) return [];
  return [...(model.supportsOff ? ['off'] : []), 'auto', ...model.efforts];
}

/** 仅剥下标明等级的末段，原生多候选表达式整体保存。 */
export function selection(text, snapshot) {
  if (!text || text.includes(',') || snapshot.models.some(m => modelKey(m) === text)) return { base: text };
  const index = text.lastIndexOf(':');
  const effort = text.slice(index + 1);
  return index > 0 && Object.hasOwn(levelNames, effort) ? { base: text.slice(0, index), effort } : { base: text };
}

/** 解析结果用于显示可选档位，不将它回写为代理的固定模型。 */
export function selectedModel(value, data) {
  const selector = selection(value, data).base;
  const role = data.roles.find(item => `@${item.id}` === selector);
  return data.models.find(model => modelKey(model) === (role ? selection(role.resolved, data).base : selector));
}

function references(role, data) {
  const matches = value => selection(value?.trim(), data).base === `@${role}`;
  return data.agents.filter(agent => {
    const choices = agent.overrideModel ? agent.overrideModel.split(',') : agent.model || [];
    return choices.some(matches) || matches(agent.prewalk) || matches(agent.advisor);
  });
}

/** 候选模型列表与代理的来源列表共用搜索、键盘选择和折叠逻辑。 */
export function groups(tab, data) {
  if (tab === 'agents') return Object.entries(sources).map(([key, title]) => ({ title, mark: sourceIcon[key],
    rows: data.agents.filter(a => a.source === key).map(agent => ({ id: agent.name, label: agent.name,
      meta: [agent.description, agent.overrideModel, agent.resolved, agent.model?.join(' ')], symbol: portrait(agent.name, 24), disabled: agent.disabled })) }));
  const providers = new Map();
  for (const model of data.models) {
    if (!providers.has(model.provider)) providers.set(model.provider, []);
    providers.get(model.provider).push({ id: modelKey(model), label: model.id, meta: [model.name, modelKey(model)], symbol: icon('box', 17) });
  }
  return [{ title: '模型角色', mark: 'layers', rows: data.roles.map((role, i) => ({ id: `@${role.id}`, label: `@${role.id}`,
    hint: roles[role.id], meta: [roles[role.id], role.resolved], symbol: flower(i, 21) })) },
  ...Array.from(providers, ([title, rows]) => ({ title, rows, mark: 'cpu' }))];
}

function head(symbol, title, caption, control = '') {
  return `<header class="entity">${symbol}<div><h1>${esc(title)}</h1><small title="${esc(caption)}">${esc(caption)}</small></div>${control}</header>`;
}
function row(label, value, note = '') {
  return `<div class="property"><div><b>${label}</b>${note ? `<small>${note}</small>` : ''}</div><div>${value}</div></div>`;
}
function pick(prop, value, kind = '', attrs = '') {
  return `<button class="pick-value ${kind}" data-action="${prop}" ${attrs}><span>${esc(value)}</span>${icon('chevron-down', 15)}</button>`;
}
function hint(label) { return `<p class="setting-note">${label}</p>`; }
function reset(prop) {
  return `<button class="clear-value" data-action="reset" data-prop="${prop}" title="恢复${properties[prop]}默认值" aria-label="恢复${properties[prop]}默认值">${icon('replay', 15)}</button>`;
}
function tags(values) { return `<div class="tags">${values.map(t => `<code>${esc(t)}</code>`).join('')}</div>`; }

/** 格式化原始路径时保留真实文件名，完整来源可聚焦查看。 */
function agentView(agent, data) {
  const { name, source, disabled, tools, overrideModel, resolved } = agent;
  const path = agent.filePath?.replaceAll('\\', '/');
  const file = path && source !== 'bundled' ? path.replace(/^.*\/(\.omp\/agents\/|agents\/)/, '$1') : '';
  const preferred = selection(overrideModel || agent.model?.join(','), data);
  const current = selectedModel(resolved, data);
  const model = preferred.base || '沿用默认';
  const effort = preferred.effort ?? agent.thinkingLevel;
  const effortChoices = choices(current);
  const noOptions = !current || !effortChoices.length || model.includes(',');
  const description = source === 'bundled' ? builtins[name] : agent.description;
  const control = `<button class="power" role="switch" aria-label="启用子代理" aria-checked="${!disabled}" data-action="toggle" title="${disabled ? '启用' : '停用'} ${esc(name)}"></button>`;
  const extras = ['prewalk', 'advisor'].map(prop => {
    const saved = agent[`${prop}Override`];
    const label = saved === 'on' ? '开启' : saved === 'off' ? '关闭' : saved || `默认 · ${agent[prop] || '关闭'}`;
    return row(properties[prop], `<div class="value-line">${pick(prop, label, 'wide', `aria-label="选择${properties[prop]}"`)}${saved ? reset(prop) : ''}</div>`);
  }).join('');
  const manage = agent.definition ? `<div class="definition-actions">
    <button data-action="edit">${icon('edit', 14)}编辑定义</button><button data-action="delete">删除定义</button></div>` : '';
  return head(portrait(name, 56), name, `${sources[source]}${file ? ` · ${file}` : ' · OMP'}`, control) +
    `<p class="purpose">${esc(description || agent.description)}</p>${manage}<section class="properties">` +
    row('模型', `<div class="value-line">${pick('model', model, model.startsWith('@') ? 'role-pick' : '', 'aria-label="选择代理模型"')}
      ${current && model.startsWith('@') ? `<span class="resolution" title="${esc(resolved)}">${esc(current.id)}</span>` : ''}
      ${overrideModel ? reset('model') : ''}</div>${!current ? hint('当前目录未解析出可用模型') : ''}`, overrideModel ? '全局覆盖' : '沿用定义') +
    row('思考等级', noOptions ? `<small>${!current ? '待模型解析' : model.includes(',') ? '按选择表达式决定' : '模型不支持调档'}</small>` :
      `<div class="levels" role="group" aria-label="思考等级">${['', ...effortChoices].map(level =>
        `<button data-action="effort" data-level="${level}" aria-pressed="${(preferred.effort || '') === level}">${levelNames[level] || '默认'}</button>`).join('')}</div>`,
    !preferred.effort && levelNames[effort] ? `定义：${levelNames[effort]}` : '') + extras +
    row('工具', tools ? tags(tools) : '<small>沿用原生工具范围</small>', '定义声明') +
    `</section><div class="prompt-caption"><b>系统提示词</b><span>${agent.definition ? '来自定义文件' : '只读'}</span></div><pre class="instructions" tabindex="0">${esc(agent.systemPrompt)}</pre>
    ${hint('启停与覆盖写入全局配置，项目设置优先。更改从下次派发起生效。')}`;
}

function roleView(role, data) {
  const agents = references(role.id, data);
  const title = { global: '全局', project: '当前项目', default: '默认' }[role.source];
  const current = selectedModel(role.resolved, data);
  return head(flower(data.roles.indexOf(role), 56), `@${role.id}`, `模型角色 · ${roles[role.id]}`) +
    `<p class="purpose">项目设置优先于全局。未指定模型时，按 OMP 默认规则选择。</p>` +
    `<section class="properties">${row('当前解析', `<strong>${esc(current ? modelKey(current) : role.resolved || '暂无可用模型')}</strong>`, title)}
    ${['project', 'global'].map(scope => row(scope === 'project' ? '当前项目' : '全局', pick('bind', role[scope] || '未指定', 'wide', `data-scope="${scope}"`),
      scope === 'project' ? esc(data.context.project) : '所有项目')).join('')}</section>
    <div class="prompt-caption"><b>引用此角色的代理</b><span>${agents.length}</span></div>
    ${agents.map(a => `<button class="reference" data-action="agent" data-name="${esc(a.name)}">${portrait(a.name, 24)}${esc(a.name)}<small>${sources[a.source]}</small>${icon('chevron-right', 15)}</button>`).join('') || hint('当前没有代理直接引用此角色。')}
    ${hint('修改角色不会切换主会话，也不会打断已派发的任务。')}`;
}

function modelView(model, data) {
  const bound = data.roles.filter(r => selectedModel(r.resolved, data) === model);
  return head(icon('box', 44), model.id, model.provider) + `<p class="purpose">离线目录显示的模型能力，未发起供应商请求。</p>
    <section class="properties">${row('上下文窗口', model.contextWindow ? model.contextWindow.toLocaleString('zh-CN') : '未知')}
    ${row('思考等级', model.efforts.length ? tags(choices(model).map(key => levelNames[key])) : '不支持调档')}
    ${row('当前角色', bound.length ? tags(bound.map(r => `@${r.id}`)) : '未绑定')}</section>
    <div class="prompt-caption"><b>管理角色</b></div>${data.roles.map((role, i) =>
      `<button class="reference" data-action="role" data-name="@${role.id}">${flower(i, 20)}@${role.id}<small>${roles[role.id]}</small>${icon('chevron-right', 15)}</button>`).join('')}`;
}

/** 选择发生变化时再构建详情，不把完整提示词放进列表。 */
export function inspect(tab, id, data) {
  if (tab === 'agents') return agentView(data.agents.find(a => a.name === id), data);
  const role = data.roles.find(r => `@${r.id}` === id);
  return role ? roleView(role, data) : modelView(data.models.find(m => modelKey(m) === id), data);
}
