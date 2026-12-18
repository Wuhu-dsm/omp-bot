/** 菜单和对话框各占一个顶层，关闭时不改变业务状态。 */
import { $, root, focusAt, icon, esc } from './ui.js';
import { key } from './navigation.js';
import { theme } from './review.js';
import { activeStage } from './story.js';

const choices = {
  project:['选择项目','atlas','临时会话'], model:['样例模型','Atlas Pro','Atlas Mini'],
  permission:['编辑权限','逐次确认','只读'], mode:['回复模式','执行','分析'],
  attach:['选择样例附件','请求记录.log','复现步骤.md','cache.test.ts']
};
const titles = {settings:'设置',search:'搜索会话',resources:'资源占用'};
let open, trigger, choice;

/** 返回当前顶层，让输入法和焦点循环先于工作台快捷键。 */
export function popup() { return open; }

/** 关闭时优先回到原触发控件。 */
export function dismiss(restore = true) {
  if (!open) return;
  open.hidden = true;
  $('#shade').hidden = true;
  $('#app').inert = false;
  trigger?.setAttribute('aria-expanded','false');
  if (restore) focusAt(trigger, $('#leftToggle'), $('#prompt'));
  open = trigger = choice = null;
}

function results(state) {
  const q = $('#filter').value.trim().toLowerCase();
  const matches = state.chats.filter(c => [c.title,c.project,...c.turns.map(t=>t.text)].some(s=>s.toLowerCase().includes(q)));
  $('#results').innerHTML = matches.map(c=>`<button class="option" data-act="chat" data-chat="${c.id}">${icon('MessageSquare')}<span class="cut">${esc(c.title)}</span><small>${c.project || '临时会话'}</small></button>`).join('') || '<p role="status">没有匹配的会话，换个关键词试试。</p>';
}

/** 对话框内的主题和发送键即时生效。 */
export function dialog(state, name, source) {
  dismiss(false);
  trigger = source;
  open = $(`#${name}`);
  $('#app').inert = true;
  $('#shade').hidden = open.hidden = false;
  const header = `<h2>${titles[name]}${key('dismiss','关闭',icon('X'))}</h2>`;
  const setting = (title, act, options, current) => {
    const appearance = act==='theme';
    const preview = appearance ? '<span class="miniature" aria-hidden="true"><i></i></span>' : '';
    return `<div class="setting${appearance ? ' appearance' : ''}"><b>${title}</b>
      <div class="seg" role="group" aria-label="${title}">${options.map(([val,text])=>
        `<button data-act="${act}" data-value="${val}" aria-pressed="${current===val}">${preview}<span>${text}</span></button>`).join('')}</div></div>`;
  };
  if (name === 'search') {
    open.innerHTML = `${header}<label class="find-field">${icon('Search',19)}<input id="filter" type="search" aria-label="搜索会话" placeholder="输入会话标题或项目名" autocomplete="off"></label><div id="results"></div>`;
    $('#filter').oninput = () => results(state);
    results(state);
    focusAt($('#filter'));
  } else {
    const running = state.chats.filter(c=>activeStage(c)).length;
    open.innerHTML = header + (name === 'settings'
      ? setting('外观','theme',[['light','浅色'],['dark','深色']], root.dataset.theme) +
        setting('发送键','sendKey',[['Enter','Enter'],['Ctrl','Ctrl / ⌘ + Enter']],state.sendKey) + '<p>按 Shift + Enter 换行。设置只在本次试用中生效。</p>'
      : `<div class="setting">演示会话<b>${state.chats.length}</b></div><div class="setting">运行或待确认<b>${running}</b></div><div class="setting">内存占用（样例）<b>128 MB</b></div><p>只展示离线样例，不读取系统进程。</p>`);
    focusAt(open.querySelector('button'));
  }
}

function picker(chat, name, source) {
  const [label,...options] = choices[name];
  choice = name;
  trigger = source;
  open = $('#menu');
  open.setAttribute('aria-label',label);
  open.hidden = false;
  source.setAttribute('aria-expanded','true');
  open.innerHTML = `<h2>${label}</h2>` + options.map(value=>{
    const chosen = name==='attach' ? chat.draft.files.includes(value) : (chat[name] || '临时会话')===value;
    return `<button class="option" data-act="choose" data-value="${value}" aria-pressed="${chosen}">${value}${chosen ? icon('Check'):''}</button>`;
  }).join('');
  const box = source.getBoundingClientRect();
  const up = box.top > innerHeight - box.bottom;
  open.style.setProperty('--from', up ? '6px' : '-6px');
  open.style.left = `${Math.max(10, Math.min(box.left, innerWidth-open.offsetWidth-10))}px`;
  open.style.top = `${Math.max(10, Math.min(up ? box.top-open.offsetHeight-6 : box.bottom+6,innerHeight-open.offsetHeight-10))}px`;
  focusAt(open.querySelector('[aria-pressed=true]'),open.querySelector('button'));
}

/** 处理局部动作，调用者只在草稿或选项变化后更新输入器。 */
export function surfaceAction(state, button, redraw) {
  const {act,value} = button.dataset;
  if (open && button===trigger) return dismiss();
  if (Object.hasOwn(choices,act)) return picker(state.current,act,button);
  if (Object.hasOwn(titles,act)) return dialog(state,act,button);
  switch (act) {
    case 'choose': {
      const c = state.current;
      if (choice === 'attach') {
        const files = c.draft.files;
        if (files.includes(value)) files.splice(files.indexOf(value),1);
        else files.push(value);
      } else c[choice] = value === '临时会话' ? '' : value;
      const project = choice === 'project';
      dismiss();
      redraw(project);
      if (project) focusAt($('#welcome button'));
      break;
    }
    case 'dismiss': dismiss(); break;
    case 'toggleTheme': theme(); break;
    case 'theme': theme(value); break;
    case 'sendKey':
      state.sendKey = value;
      for (const item of open.querySelectorAll('[data-act=sendKey]')) item.setAttribute('aria-pressed',item===button);
      break;
  }
}

/** 浮层内循环焦点，选择器支持方向键；不劫持编辑器内的光标。 */
export function cycle(e, layer) {
  if (!layer) return;
  const focusables = [...layer.querySelectorAll('button:not(:disabled),input,[tabindex="0"]')].filter(el=>el.getClientRects().length);
  const index = focusables.indexOf(document.activeElement);
  if (e.key === 'Tab') {
    const next = index + (e.shiftKey ? -1 : 1);
    if (next >= 0 && next < focusables.length && index >= 0) return;
    e.preventDefault();
    focusAt(e.shiftKey ? focusables.at(-1) : focusables[0]);
  } else if (layer.id === 'menu' && ['ArrowUp','ArrowDown'].includes(e.key)) {
    e.preventDefault();
    focusAt(focusables[(index + (e.key==='ArrowUp' ? -1 : 1) + focusables.length) % focusables.length]);
  } else if (layer.id==='search' && e.target.id==='filter' && e.key==='Enter') {
    e.preventDefault();
    $('#results button')?.click();
  }
}

/** 外部按下仅关闭临时层；再次按触发器不在释放时重开。 */
export function bindSurfaces() {
  $('#shade').onclick = () => dismiss();
  document.addEventListener('pointerdown',e=>{
    if (open?.id!=='menu' || open.contains(e.target)) return;
    if (!trigger.contains(e.target)) dismiss(false);
  });
  window.addEventListener('resize',()=>{ if (open?.id==='menu') dismiss(); });
}
