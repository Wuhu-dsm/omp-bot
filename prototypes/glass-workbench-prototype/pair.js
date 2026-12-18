/** 对页只记最近一次主动点到的来源，不反向滚动正文。 */
import { $, focusAt } from './ui.js';
import { drawerAction, showDrawer } from './drawer.js';
import { layout } from './layout.js';
import { slideMark } from './motion.js';
import { restore } from './reading.js';

function source(drawer) {
  const origin = drawer.tabs.find(t=>t.key===drawer.active)?.origin;
  return origin ? $(`[data-origin="${origin}"]`) : null;
}

/** 不同入口共用文件页，主动定位不等于普通切页。 */
export function reference(chat, button) {
  const drawer = chat.drawer;
  const {file,mode,origin} = button.dataset;
  let tab = drawer.tabs.find(t=>t.file===file);
  if (!tab) {
    tab = {key:file,file};
    drawer.tabs.push(tab);
  }
  tab.mode = mode;
  tab.origin = origin;
  drawer.active = file;
  drawer.tree = false;
}

// 记录来自哪一处，但来源离开阅读视口后只留标签刻线。
const visibleOrigin = new IntersectionObserver(([entry])=>{
  if (entry.target.getAttribute('aria-current')==='true') {
    $('#list [aria-current=true]')?.classList.toggle('paired', entry.isIntersecting);
  }
},{root:$('#reader')});

/** 会话、唯一来源和活动标签共享相同的刻线。 */
export function pair(chat) {
  visibleOrigin.disconnect();
  $('#thread [aria-current=true]')?.removeAttribute('aria-current');
  const ref = chat.drawer.open && source(chat.drawer);
  $('#list [aria-current=true]')?.classList.remove('paired');
  if (ref) {
    ref.setAttribute('aria-current','true');
    visibleOrigin.observe(ref);
  }
}

/** 标签自身维护可见性和两轴位置。 */
export function display(chat, line) {
  showDrawer(chat,line);
  pair(chat);
}

/** 归焦不做 scrollIntoView；来源不在视口时回开关。 */
export function closePage(chat) {
  const d = chat.drawer;
  const ref = source(d);
  d.open = d.expanded = false;
  pair(chat);
  layout(true);
  restore();
  const box = ref?.getBoundingClientRect();
  const reader = $('#reader').getBoundingClientRect();
  focusAt(box && box.bottom>reader.top && box.top<reader.bottom ? ref : null,$('#rightToggle'));
}

/** 同一组内移动刻线；移除标签后把焦点还给相邻项。 */
export function interactPage(chat,button) {
  const {act,mode} = button.dataset;
  const old = $('#drawer [aria-selected=true]');
  const start = old?.getBoundingClientRect().left;
  if (act==='expand') {
    chat.drawer.expanded = !chat.drawer.expanded;
    layout(true);
  } else if (!drawerAction(chat,button)) return;
  display(chat);
  const next = $('#drawer [aria-selected=true]');
  if (old && next && old.dataset.tab!==next.dataset.tab) slideMark(next,start-next.getBoundingClientRect().left,'tick');
  const back = act==='page-mode' ? $(`[data-act=page-mode][data-mode="${mode}"]`) :
    act==='page-tree' ? $('#pageTree') : act==='expand' ? $('#pageExpand') : null;
  focusAt(back,next,$('[data-act=page-file]'),$('#pageDismiss'));
}
