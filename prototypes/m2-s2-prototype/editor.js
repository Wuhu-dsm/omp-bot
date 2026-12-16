/** 保存前展示只影响哪一层；取消与写失败都不修改当前快照。 */
import { esc, icon, flower } from './ui.js';
import { modelKey, properties, roles, selection, selectedModel } from './inspector.js';

const dialog = document.getElementById('editor');
const title = (heading, subhead) => `<header><div><h2 id="editor-heading">${esc(heading)}</h2><p>${esc(subhead)}</p></div>
  <button type="button" data-cancel aria-label="关闭编辑">${icon('x', 18)}</button></header>`;
const actions = (label, extra = '') => `<div id="problem" role="alert" hidden></div><footer>${extra}
  <button type="button" data-cancel>取消</button><button class="primary" type="submit">${label}</button></footer>`;

const scopes = `<fieldset><legend>保存位置</legend><div class="scopes">
  <label><input type="radio" name="scope" value="project" checked>${icon('folder', 17)}当前项目</label>
  <label><input type="radio" name="scope" value="user">${icon('user', 17)}全局</label>
</div></fieldset>`;

function definitionFields(whenToUse = '', prompt = '') {
  return `<label>适用场景<textarea rows="3" name="whenToUse" placeholder="说明主代理何时应派发这个任务" required>${esc(whenToUse)}</textarea></label>
    <label>系统提示词<textarea rows="7" name="systemPrompt" placeholder="描述职责、工作边界和期望的输出格式…" required>${esc(prompt)}</textarea></label>`;
}

function manageAgent(form, action, agent) {
  const { name, source, definition: { path, revision, fallback } } = agent;
  const request = { type: action, name, scope: source, revision };
  const sourceLabel = source === 'project' ? '当前项目' : '全局';
  if (action === 'delete') {
    const next = fallback ? `删除后将使用同名的${fallback === 'user' ? '全局' : '内置'}定义。` : '删除后将不再注册此代理。';
    form.className = 'remove-definition';
    form.innerHTML = `${title(`删除 ${name} 的定义？`, `仅删除${sourceLabel}中的这个文件，无法撤销。`)}
      <div class="form-fields"><code class="definition-path">${esc(path)}</code>${next}
        <p class="setting-note">不清除历史、启停和模型覆盖，也不会停止正在执行的任务。</p></div>${actions('确认删除')}`;
    form.querySelector('footer [data-cancel]').focus();
    return () => request;
  }
  form.innerHTML = `${title(`编辑定义 · ${name}`, `${sourceLabel} · ${path}`)}
    <div class="form-fields">${definitionFields(agent.description, agent.systemPrompt)}
      <p class="setting-note">仅更新用途和提示词，保留原有工具与派发范围。下次派发起生效。</p></div>${actions('保存更改')}`;
  form.elements.whenToUse.focus();
  return () => ({ ...request, ...Object.fromEntries(new FormData(form)) });
}

/** 描述、草稿和文件分离。切换范围只影响最终保存，不重发生成请求。 */
function describeAgent(form, data) {
  const enabled = data.context.allowGeneration;
  form.innerHTML = `${title('新建子代理', '描述你要委派的工作，再复核并保存代理定义。')}
    <div class="form-fields">${scopes}
      <label>职责描述<textarea name="description" rows="6" placeholder="例如：审查本次代码改动，优先报告可复现的回归，并标注文件和行号。" required maxlength="8000"></textarea></label>
      <p class="setting-note">${enabled ? '生成时会将描述发送给已配置的模型，可能产生费用。按 Ctrl + 回车生成，回车换行。'
        : '当前为离线模式，不会调用模型。可直接手动填写定义。'}</p>
    </div>${actions('生成草稿', '<button type="button" class="secondary" data-manual>手动填写</button>')}`;
  const submit = form.querySelector('[type=submit]');
  const input = form.elements.description;
  const update = () => { submit.disabled = !enabled || !input.value.trim(); };
  input.oninput = update;
  input.onkeydown = event => {
    if (!event.isComposing && (event.ctrlKey || event.metaKey) && ['Enter', 'q'].includes(event.key)) {
      event.preventDefault();
      if (!submit.disabled) form.requestSubmit(submit);
    }
  };
  update();
  input.focus();
  return () => ({ type: 'generate', description: input.value });
}

function newAgent(form, data, layer, draft, description) {
  const extra = draft ? '<button type="button" class="secondary" data-regenerate>重新生成</button>' : '';
  form.innerHTML = `${title(draft ? '复核子代理草稿' : '手动新建子代理', '确认后保存为 OMP 代理定义，命令行与桌面共用。')}
    <div class="form-fields">${scopes}
      <label>代理标识<input autocomplete="off" spellcheck="false" name="identifier" value="${esc(draft?.identifier)}" placeholder="例如：test-reviewer" required maxlength="80" pattern="[a-z0-9]+(-[a-z0-9]+){1,5}" title="用连字符连接 2 至 6 组小写字母或数字"></label>
      <small class="save-path"></small>
      ${definitionFields(draft?.whenToUse, draft?.systemPrompt ?? description)}
    </div>${actions('创建子代理', extra)}`;
  const { scope, identifier } = form.elements;
  scope.value = layer;
  const update = () => {
    const match = data.agents.find(a => a.name === identifier.value);
    const path = scope.value === 'project' ? `${data.context.project}/.omp/agents` : '全局配置目录/agents';
    const hint = form.querySelector('.save-path');
    hint.textContent = identifier.value ? `${path}/${identifier.value}.md` : '用连字符连接 2 至 6 组小写字母或数字。';
    const duplicate = match?.source === scope.value;
    identifier.setCustomValidity(duplicate ? '该位置已有同名子代理，请更换标识。' : '');
    if (duplicate) hint.textContent = '该位置已有同名子代理，请更换标识。';
    else if (match) hint.textContent += match.source === 'project' ? ' · 当前项目的同名定义仍优先。' : ' · 将优先采用新定义。';
    hint.classList.toggle('invalid', duplicate);
  };
  form.oninput = update;
  update();
  identifier.focus();
  return button => button?.hasAttribute('data-regenerate') ? { type: 'generate', description }
    : { type: 'create', ...Object.fromEntries(new FormData(form)) };
}

function picker(form, action, active, scope, data) {
  const binding = action === 'bind';
  const agent = data.agents.find(a => a.name === active);
  const role = data.roles.find(r => `@${r.id}` === active);
  const source = scope === 'project' ? `当前项目 · ${data.context.project}` : '全局';
  const property = action === 'model' ? 'overrideModel' : `${action}Override`;
  const before = binding ? role[scope] : agent[property];
  const subtitle = binding ? `${active} · ${source}` : `${active} · 全局覆盖`;
  const entries = [{ key: '', name: binding ? '清除此层绑定' : '沿用代理默认值', symbol: icon('replay'), note: binding ? '由下一层决定' : '清除覆盖' }];
  if (!binding) {
    if (action !== 'model') entries.push({ key: 'on', name: '开启', symbol: icon('check') }, { key: 'off', name: '关闭', symbol: icon('x') });
    data.roles.forEach((item, i) => entries.push({ key: `@${item.id}`, name: `@${item.id}`, group: '引用角色',
      symbol: flower(i, 18), note: selectedModel(item.resolved, data)?.id || roles[item.id] }));
  }
  for (const m of data.models) entries.push({ key: modelKey(m), name: m.id, symbol: icon('box'), group: m.provider,
    note: m.contextWindow ? `${Math.round(m.contextWindow / 1000)}K` : undefined });
  const base = selection(before, data).base;
  const pattern = !binding && !!before && (!entries.some(e => e.key === base) || base !== before);
  const related = binding ? data.agents.filter(a => [...(a.overrideModel?.split(',') || a.model || []), a.prewalk, a.advisor]
    .some(p => selection(p?.trim(), data).base === active)).map(a => a.name) : [];
  form.innerHTML = `${title(binding ? '绑定模型角色' : `选择${properties[action]}`, subtitle)}
    <div class="picker-body">
      <label class="finder">${icon('search')}<input name="query" type="search" autocomplete="off" placeholder="搜索名称或供应商" aria-label="搜索可用模型"></label>
      <div class="pick-list"></div>
      ${binding ? `<p class="setting-note">${scope === 'global' && role.project ? '当前项目已单独绑定，仍使用项目设置。' : ''}
        ${related.length ? `当前直接引用：${esc(related.join('、'))}。` : '当前没有代理直接引用此角色。'}</p>` :
        `<label class="expression"><input name="pick" type="radio" value="custom" ${pattern ? 'checked' : ''}>输入选择表达式</label>
         <input name="expression" type="text" aria-label="选择表达式" spellcheck="false" autocomplete="off" maxlength="512" placeholder="@smol:medium, @slow" value="${esc(before || '')}">`}
    </div>${actions('保存更改')}`;
  const list = form.querySelector('.pick-list');
  let group;
  list.innerHTML = entries.map((item, i) => {
    const divider = group !== item.group ? `<small>${esc(item.group)}</small>` : '';
    group = item.group;
    const checked = !pattern && item.key === (before || '');
    return `${divider}<label><input name="pick" type="radio" value="${i}" ${checked ? 'checked' : ''} required>
      ${item.symbol}<span>${esc(item.name)}</span><small>${esc(item.note)}</small>${icon('check')}</label>`;
  }).join('') + '<p class="setting-note" hidden>没有匹配的模型</p>';
  const { query, expression } = form.elements;
  const applyChoice = () => {
    const picked = form.elements.pick.value;
    if (expression) expression.required = picked === 'custom';
    const value = picked === 'custom' ? expression.value.trim() : entries[picked]?.key;
    form.querySelector('[type=submit]').disabled = !picked || value === (before || '') || (picked === 'custom' && !value);
  };
  if (expression) expression.onfocus = () => { form.elements.pick.value = 'custom'; applyChoice(); };
  form.oninput = applyChoice;
  applyChoice();
  const options = Array.from(list.querySelectorAll('label'));
  query.oninput = () => {
    const key = query.value.trim().toLowerCase();
    for (const [i, option] of options.entries()) {
      const item = entries[i];
      option.hidden = ![item.key, item.name, item.note].join(' ').toLowerCase().includes(key);
    }
    for (const item of list.querySelectorAll(':scope > small')) {
      let row = item.nextElementSibling;
      while (row?.matches('label[hidden]')) row = row.nextElementSibling;
      item.hidden = !row?.matches('label');
    }
    list.querySelector('p').hidden = options.some(row => !row.hidden);
  };
  query.onkeydown = event => {
    if (!event.isComposing && (event.key === 'Enter' || event.key === 'ArrowDown')) {
      event.preventDefault();
      const input = options.find(row => !row.hidden)?.querySelector('input');
      input?.click(); input?.focus();
    }
  };
  query.focus();
  return () => {
    const picked = form.elements.pick.value;
    const value = picked === 'custom' ? expression.value.trim() : entries[picked].key || null;
    return binding ? { type: 'role', role: role.id, scope, value } : { type: 'override', name: active, property: action, value };
  };
}

/** 键盘提交和指针提交共用一次异步保存；表单保留到回读成功。 */
export function openEditor(action, active, scope, data, save) {
  const form = document.createElement('form');
  dialog.replaceChildren(form);
  dialog.showModal();
  let change;
  if (action === 'create') change = describeAgent(form, data);
  else if (action === 'edit' || action === 'delete') change = manageAgent(form, action, data.agents.find(a => a.name === active));
  else change = picker(form, action, active, scope, data);
  dialog.oncancel = event => { if (form.inert) event.preventDefault(); };
  form.onclick = event => {
    if (event.target.closest('[data-cancel]')) dialog.close();
    if (event.target.closest('[data-regenerate]')) submit(event.target);
    if (event.target.closest('[data-manual]')) {
      change = newAgent(form, data, form.elements.scope.value, null, form.elements.description.value);
    }
  };
  form.onsubmit = event => {
    event.preventDefault();
    submit(event.submitter);
  };
  async function submit(button) {
    if (form.inert) return;
    const request = change(button);
    const problem = form.querySelector('#problem');
    const label = button?.textContent;
    problem.hidden = true;
    form.inert = true;
    if (request.type === 'generate' && button) button.textContent = '正在生成…';
    try {
      const draft = await save(request);
      if (request.type === 'generate') {
        form.inert = false;
        change = newAgent(form, data, form.elements.scope.value, draft, request.description);
      } else dialog.close();
    } catch (error) {
      form.inert = false;
      if (button) button.textContent = label;
      problem.textContent = error.message;
      problem.hidden = false;
      form.querySelector('input:not([type=radio]),textarea,footer [data-cancel]')?.focus();
    }
  }
}
