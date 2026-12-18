/** 导航层只呈现当前会话的演示进度；运行、授权和已读不由列表决定。 */
import { $, icon, esc } from './ui.js';
import { activeStage, example } from './story.js';
import { slideMark } from './motion.js';
import { setupSymbols, folder, mark } from './symbols.js';
import { setupOptics } from './optics.js';

/** 仅图标按钮同时提供悬停说明与可访问名称。 */
export function key(action, label, glyph, id = '') {
  return `<button ${id ? `id="${id}"` : ''} data-act="${action}" class="icon" title="${label}" aria-label="${label}">${glyph}</button>`;
}

function status(chat) {
  const stage = activeStage(chat);
  if (stage === 'ask') return `<span class="status ask" role="img" aria-label="待确认" title="待确认">${icon('CircleHelp',18)}</span>`;
  if (stage) return `<span class="status" role="img" aria-label="运行中" title="运行中">${icon('AudioLines',17)}</span>`;
  if (chat.unread) return `<span class="status unread" role="img" aria-label="未读" title="未读"></span>`;
  return '';
}

/** 标题和工具组只挂载一次，保留触发焦点。 */
export function setupNav() {
  setupSymbols();
  setupOptics();
  $('#top').innerHTML = `<div class="glass island">${key('left','会话导航 · Ctrl+B',icon('PanelLeft',20),'leftToggle')}</div>
    <div class="crumb"></div>${key('jump','回到底部',icon('ArrowDownToLine',18),'jump')}
    <div class="glass island" role="group" aria-label="工作台工具">${key('search','搜索会话 · Ctrl+K',icon('Search',20),'searchButton')}
    ${key('toggleTheme','切换外观',icon('Moon',19),'themeButton')}
    ${key('right','会话资料',icon('PanelRight',20),'rightToggle')}</div>`;
  $('#sidebar').innerHTML = `<div class="brand">${mark}<b>omp-bot</b>${key('left','收起导航',icon('ChevronsLeft',18))}</div>
    <button id="newChat" data-act="new" class="navBtn">${icon('SquarePen',19)}新会话</button>
    <div id="list"></div><div id="navFoot">
    <button class="navBtn" data-act="resources">${icon('Activity',19)}资源占用<small>样例</small></button>
    <button class="navBtn" data-act="settings" id="settingsButton">${icon('Settings',19)}设置<small>Ctrl + ,</small></button></div>
    <div id="rail">${key('left','展开会话',icon('MessagesSquare',19))}${key('new','新会话',icon('SquarePen',19))}${key('search','搜索会话',icon('Search',19))}<div id="railTask"></div>${key('settings','设置',icon('Settings',19))}</div>`;
  $('#offline').innerHTML = `${icon('ShieldCheck',15)}<span>离线演示 · 固定回复，不会修改真实文件</span>`;
}

function welcome(current,chats) {
  $('#welcome').innerHTML = `<h1><button data-act="project" title="选择项目" aria-haspopup="dialog">${folder}
    <span class="project-info"><span class="project-name">${current.project || '临时会话'}${icon('ChevronsUpDown',19)}</span>
    <span class="branch">${current.project ? `${icon('GitBranch',16)}dev` : `${icon('FolderOpen',17)}选择项目`}</span></span></button></h1>`;
  $('#recent').innerHTML = `<button data-act="sample" id="sample" class="plain" title="填入示例任务">${icon('CornerDownRight',17)}<span>${example}</span>${icon('ArrowUpLeft',16)}</button>
    <h2>最近会话</h2>${chats.slice(0,2).map(c=>`<button class="resume plain" data-act="chat" data-chat="${c.id}">
    <span class="recent-icon">${c.id==='error' ? icon('TextQuote',19) : icon('MessagesSquare',19)}</span><span class="cut">${esc(c.title)}</span>${status(c)}<small>${c.time}</small>${icon('ChevronRight',16)}</button>`).join('')}`;
}

/** 标题、最近会话和导航共享一个选择。 */
export function drawNav(state) {
  const { current, chats } = state;
  const list = $('#list');
  const old = list.querySelector('[aria-current=true]');
  const top = old?.getBoundingClientRect().top;
  const group = old?.parentElement.previousElementSibling?.dataset.value;
  const row = c=>`<button class="session" data-chat="${c.id}" data-act="chat" title="${esc(c.title)}" aria-current="${current===c}">
    ${c.pinned ? icon('Pin',16) : icon('MessageCircle',16)}<span class="cut">${esc(c.title)}</span>${status(c)}</button>`;
  const branch = (project,label,glyph) => {
    const members = chats.filter(c=>!c.pinned && c.project===project);
    if (!members.length) return '';
    const open = !state.folded.has(project);
    return `<button class="project" data-act="group" data-value="${project}" aria-expanded="${open}">${glyph}${label}${open ? icon('ChevronDown',15) : icon('ChevronRight',15)}</button>${open ? `<div class="nested">${members.map(row).join('')}</div>` : ''}`;
  };
  list.innerHTML = `<h2 class="groupTitle">置顶</h2>${chats.filter(c=>c.pinned).map(row).join('')}
    <h2 class="groupTitle">项目</h2>${branch('atlas','atlas',icon('Folder',19))}${branch('','临时会话',icon('Clock3',18))}`;
  const selected = list.querySelector('[aria-current=true]');
  if (selected && old?.dataset.chat !== current.id) {
    if (old && group === selected.parentElement.previousElementSibling?.dataset.value) slideMark(selected,top-selected.getBoundingClientRect().top,'marker');
    else selected.classList.add('appear');
  }
  const waiting = chats.find(c=>activeStage(c)==='ask') ?? chats.find(c=>c.unread || activeStage(c));
  $('#railTask').innerHTML = waiting ? `<button class="icon task" data-act="chat" data-chat="${waiting.id}" title="${esc(waiting.title)}" aria-label="${esc(waiting.title)}">${status(waiting)}</button>` : '';
  $('.crumb').innerHTML = current.id ? `<span class="prefix">${current.project || '临时会话'}</span>${icon('ChevronRight',14)}<strong>${esc(current.title)}</strong>` : '<strong>新会话</strong>';
  if (!current.id) welcome(current,chats);
}
