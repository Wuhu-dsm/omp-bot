/** 保存前展示只影响哪一层；取消与写失败都不修改当前快照。 */
import { esc, icon, flower } from './ui.js';
import { modelKey, properties, roles, selection, selectedModel } from './inspector.js';

const dialog = document.getElementById('editor');
const title = (heading, subhead) => `<header><div><h2 id="editor-heading">${esc(heading)}</h2><p>${esc(subhead)}</p></div>
  <button type="button" data-cancel aria-label="关闭编辑">${icon('x', 18)}</button></header>`;
const actions = label => `<div id="problem" role="alert" hidden></div><footer>
  <button type="button" data-cancel>取消</button><button class="primary" type="submit">${label}</button></footer>`;

function newAgent(form, data) {
  form.innerHTML = `${title('新建子代理', '保存为 OMP 代理定义，命令行与桌面共用。')}
    <div class="form-fields">
      <fieldset><legend>保存位置</legend><div class="scopes">
        <label><input type="radio" name="scope" value="project" checked>${icon('folder', 17)}当前项目</label>
        <label><input type="radio" name="scope" value="user">${icon('user', 17)}全局</label>
      </div></fieldset>
      <label>代理标识<input autocomplete="off" spellcheck="false" name="identifier" placeholder="例如：test-reviewer" required maxlength="80" pattern="[a-z0-9]+(-[a-z0-9]+){1,5}" title="用连字符连接 2 至 6 组小写字母或数字"></label>
      <small class="save-path"></small>
      <label>适用场景<textarea rows="2" name="whenToUse" placeholder="说明主代理何时应派发这个任务" required maxlength="2000"></textarea></label>
      <label>系统提示词<textarea rows="5" name="systemPrompt" placeholder="描述职责、工作边界和期望的输出格式…" required maxlength="40000"></textarea></label>
    </div>${actions('创建子代理')}`;
  const { scope, identifier } = form.elements;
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
  return () => ({ type: 'create', ...Object.fromEntries(new FormData(form)) });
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
  const change = action === 'create' ? newAgent(form, data) : picker(form, action, active, scope, data);
  dialog.oncancel = event => { if (form.inert) event.preventDefault(); };
  form.onclick = event => { if (event.target.closest('[data-cancel]')) dialog.close(); };
  form.onsubmit = async event => {
    event.preventDefault();
    if (form.inert) return;
    const problem = form.querySelector('#problem');
    problem.hidden = true;
    form.inert = true;
    try {
      await save(change());
      dialog.close();
    } catch (error) {
      form.inert = false;
      problem.textContent = error.message;
      problem.hidden = false;
      form.querySelector('input:not([type=radio])').focus();
    }
  };
}
