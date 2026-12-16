/** 设置只通过同源入口读取快照和提交单次修改，原型不把配置复制进浏览器存储。 */
import { esc, icon } from './ui.js';
import { groups, inspect, selection } from './inspector.js';
import { openEditor } from './editor.js';

const $ = id => document.getElementById(id);
const dialog = $('preferences');
const list = $('catalog');
const filter = $('filter');
const body = $('detail');
let data;
let tab;
let allGroups;
let active;
let busy = false;
let noticeTimer;

function say(message, error = false) {
  const notice = $('notice');
  clearTimeout(noticeTimer);
  notice.hidden = false;
  notice.classList.toggle('invalid', error);
  notice.textContent = message;
  noticeTimer = setTimeout(() => notice.hidden = true, error ? 5000 : 2400);
}

async function request(change) {
  const response = await fetch('/settings', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-OMP-Review': 'subagents' }, body: JSON.stringify(change),
  });
  if (response.status === 413) throw new Error('内容过长，请精简后重试。');
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('无法连接配置服务，请检查本地评审进程。');
  const next = await response.json();
  if (!response.ok) throw new Error(next.error || '保存失败，请重新读取。');
  return next;
}

function renderRows() {
  const words = filter.value.trim().toLowerCase().split(/\s+/);
  const collapsed = new Set(Array.from(list.querySelectorAll('details:not([open])'), el => el.dataset.title));
  list.innerHTML = allGroups.map(({ title, mark, rows }) => {
    const matches = rows.filter(row => {
      const fields = [title, row.label, ...row.meta].join(' ').toLowerCase();
      return words.every(word => fields.includes(word));
    });
    if (!matches.length) return '';
    return `<details data-title="${esc(title)}" ${words[0] || !collapsed.has(title) ? 'open' : ''}>
      <summary>${icon('chevron-down', 13)}${icon(mark, 15)}<span>${esc(title)}</span><small>${matches.length}</small></summary>
      ${matches.map(row => `<button data-item="${esc(row.id)}" aria-current="${row.id === active}">${row.symbol}
        <span title="${esc(row.label)}">${esc(row.label)}</span>${row.disabled ? '<small>停用</small>' : row.hint ? `<small>${row.hint}</small>` : ''}</button>`).join('')}</details>`;
  }).join('') || '<p class="setting-note">没有匹配的结果</p><button data-action="clear">清除搜索</button>';
}

function showItem(id, reveal = true) {
  active = id;
  if (reveal) dialog.classList.add('show-detail');
  for (const row of list.querySelectorAll('[data-item]')) {
    row.setAttribute('aria-current', String(row.dataset.item === id));
    if (row.dataset.item === id) row.parentElement.open = true;
  }
  body.innerHTML = id ? inspect(tab, id, data) : '<p>没有可展示的配置。</p>';
  body.scrollTop = 0;
  if (reveal && $('back').offsetWidth) $('back').focus();
}

function choose(next, id, reveal = false) {
  if (next !== tab) list.replaceChildren();
  tab = next;
  for (const button of dialog.querySelectorAll('[data-tab]')) button.setAttribute('aria-pressed', String(button.dataset.tab === tab));
  filter.placeholder = tab === 'agents' ? '搜索子代理' : '搜索模型或角色';
  filter.setAttribute('aria-label', filter.placeholder);
  $('add').hidden = tab !== 'agents';
  allGroups = groups(tab, data);
  renderRows();
  const selected = id && allGroups.some(g => g.rows.some(r => r.id === id)) ? id : allGroups.find(g => g.rows.length)?.rows[0]?.id;
  showItem(selected, reveal);
  list.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
}

async function update(change) {
  if (busy) return;
  busy = true;
  dialog.setAttribute('aria-busy', 'true');
  try {
    const next = await request(change);
    if (change.type === 'generate') return next.draft;
    const previous = data;
    data = next;
    const created = change.type === 'create';
    if (created || change.type === 'delete') filter.value = '';
    $('location').textContent = data.context.demo ? '隔离样例 · 本机' : `实际配置 · ${data.context.project}`;
    const y = body.scrollTop;
    const focus = document.activeElement;
    choose(tab, created ? change.identifier : active, created);
    if (previous && !created && change.type !== 'delete') body.scrollTop = y;
    if (focus?.dataset.action) {
      const selector = `[data-action="${focus.dataset.action}"]` + (focus.hasAttribute('data-level') ? `[data-level="${focus.dataset.level}"]` : '');
      body.querySelector(selector)?.focus({ preventScroll: true });
    }
    if (next.notice) say(next.notice);
    else if (previous || created) say(created ? `已创建 ${change.identifier}` : change.type === 'read' ? '已重新发现配置' : '已保存，下次派发时生效');
  } finally {
    busy = false;
    dialog.removeAttribute('aria-busy');
  }
}

/** 弹窗沿用工作台快捷键，点进代理后窄窗切换为单列。 */
export function setupSettings(onTab) {
  function selectTab(name, id) {
    filter.value = '';
    dialog.classList.toggle('show-detail', !!id);
    choose(name, id, !!id);
    onTab(name);
  }
  function edit(action, scope) {
    openEditor(action, active, scope, data, update);
  }
  function close() {
    if (!busy) dialog.close();
  }
  dialog.oncancel = event => {
    event.preventDefault();
    if (filter.value) { filter.value = ''; renderRows(); filter.focus(); }
    else if ($('back').offsetWidth) $('back').click();
    else close();
  };
  dialog.onclose = () => {
    data = undefined;
    body.replaceChildren();
    list.replaceChildren();
    onTab(null);
  };
  $('back').onclick = () => {
    dialog.classList.remove('show-detail');
    (list.querySelector('[aria-current=true]') || filter).focus();
  };
  $('dismiss').onclick = close;
  $('add').onclick = () => { if (data && !busy) edit('create'); };
  filter.oninput = () => { if (data) renderRows(); };
  dialog.onkeydown = event => {
    if (event.isComposing || !data) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') { event.preventDefault(); filter.focus(); filter.select(); }
    if (event.target === filter && event.key === 'Enter') list.querySelector('details[open] button')?.click();
    if (event.target !== filter && !event.target.matches('[data-item]')) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const rows = [filter, ...list.querySelectorAll('details[open] button')];
      rows.at((rows.indexOf(event.target) + (event.key === 'ArrowDown' ? 1 : -1)) % rows.length).focus();
    }
  };
  dialog.onclick = async event => {
    if (busy) return;
    if (event.target === dialog) {
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
    }
    const button = event.target.closest('button');
    if (!button) return;
    const { action, item, prop, scope, name, level } = button.dataset;
    try {
      if (action === 'reload') return await update({ type: 'read' });
      if (!data) return;
      if (button.dataset.tab) return selectTab(button.dataset.tab);
      if (item) return showItem(item);
      if (action === 'agent' || action === 'role') return selectTab(action === 'agent' ? 'agents' : 'models', name);
      if (action === 'clear') { filter.value = ''; renderRows(); filter.focus(); return; }
      const agent = data.agents.find(a => a.name === active);
      if (action === 'toggle') return await update({ type: 'toggle', name: active, disabled: !agent.disabled });
      if (action === 'reset') return await update({ type: 'override', name: active, property: prop, value: null });
      if (action === 'effort') {
        if (button.getAttribute('aria-pressed') === 'true') return;
        const original = agent.model?.join(',');
        const { base } = selection(agent.overrideModel || original || agent.resolved, data);
        const value = level ? `${base}:${level}` : base === original ? null : base;
        return await update({ type: 'override', property: 'model', name: active, value });
      }
      if (['model','prewalk','advisor','bind','edit','delete'].includes(action)) edit(action, scope);
    } catch (error) { say(error.message, true); }
  };
  return async name => {
    if (dialog.open) return;
    active = null;
    filter.value = '';
    $('notice').hidden = true;
    tab = name === 'models' ? 'models' : 'agents';
    onTab(tab);
    dialog.classList.remove('show-detail');
    dialog.showModal();
    $('location').textContent = '正在读取配置…';
    try {
      await update({ type: 'read' });
      if (name === 'new') edit('create');
      else filter.focus();
    } catch (error) { $('location').textContent = '读取失败'; say(error.message, true); }
  };
}
