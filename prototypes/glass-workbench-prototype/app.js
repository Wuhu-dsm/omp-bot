/** 离线工作台入口。每个动作同步提交，外壳运动不驱动剧情。 */
import { $, copy, focusAt } from './ui.js';
import { setupNav, drawNav } from './navigation.js';
import { scene, setupReview } from './review.js';
import { initialState, begin, submit, finish, activeStage, resume } from './story.js';
import { setupInput, editDraft, inComposition } from './input.js';
import { drawComposer, readDraft } from './composer.js';
import { paintThread, remember, restore, setupReading, older, fold } from './reading.js';
import { bindSurfaces, dialog, dismiss, cycle, popup, surfaceAction } from './surfaces.js';
import { setupLayout, layout, toggleLeft, closeLeft, modalPane, cancelDrag } from './layout.js';
import { pair, display, reference, interactPage, closePage } from './pair.js';
import { moveDock } from './motion.js';
import { saveDrawer } from './drawer.js';

const state = initialState(scene);
const app = $('#app');
const dock = $('#dock');

function viewed(c) {
  return c === state.current && !document.hidden && !modalPane() && !app.inert;
}
function acknowledge() {
  const c = state.current;
  if (c.unread && viewed(c)) {
    c.unread = false;
    drawNav(state);
    pair(c);
  }
}
function draw(c) {
  app.dataset.active = c.id;
  drawNav(state);
  paintThread(c);
  drawComposer(c);
  pair(c);
}
function select(c, first = false) {
  const previous = state.current;
  if (!first) {
    remember();
    saveDrawer(previous);
    dismiss(false);
    closeLeft(false);
  }
  state.current = c;
  state.folded.delete(c.project);
  draw(c);
  layout(!first);
  if (c.drawer.open) display(c,first && scene==='review' ? 42 : undefined);
  restore();
  acknowledge();
  if (modalPane()) focusAt($('#pageDismiss'));
  else if (!first) focusAt($('#prompt'));
}

// 后台只更新该会话的未读和进度，不切回、不抢焦点。
function publish(c, note) {
  if (!viewed(c)) c.unread = true;
  if (c!==state.current) {
    drawNav(state);
    pair(state.current);
    return;
  }
  remember();
  readDraft(c);
  draw(c);
  if (c.drawer.open && c.turns.at(-1)?.stage==='done') {
    saveDrawer(c);
    display(c);
  }
  restore();
  if (viewed(c)) $('#status').textContent = note;
}
function send() {
  const c = state.current;
  readDraft(c);
  if (!c.draft.text.trim()) return;
  const first = !c.id;
  const queued = !!activeStage(c);
  const y = dock.getBoundingClientRect().top;
  if (queued) remember();
  else c.place = {bottom:true};
  begin(state);
  submit(c,publish);
  draw(c);
  restore();
  if (first) moveDock(dock,y);
  focusAt($('#prompt'));
  $('#status').textContent = queued ? '已加入待发送' : '正在播放固定演示';
}
function pageAction(b) {
  remember();
  const c = state.current;
  saveDrawer(c);
  const {act} = b.dataset;
  if (act==='right' && c.drawer.open) return closePage(c);
  if (act==='right' || act==='inspect') {
    if (act==='inspect') reference(c,b);
    c.drawer.open = true;
    layout(true);
    display(c,act==='inspect' ? Number(b.dataset.line) : undefined);
    if (modalPane()) focusAt($('#pageDismiss'));
  } else interactPage(c,b);
  restore();
}
function escape() {
  if (cancelDrag()) return;
  if (popup()) { dismiss(); acknowledge(); return; }
  if (closeLeft(true)) return;
  const c = state.current;
  if (c.drawer.expanded) pageAction($('#pageExpand'));
  else if (c.drawer.open) pageAction($('#pageDismiss'));
  acknowledge();
}

function action(b) {
  const c = state.current;
  const {act,chat,value,text} = b.dataset;
  readDraft(c);
  switch (act) {
    case 'chat': return select(state.chats.find(s=>s.id===chat));
    case 'new': return select(state.welcome);
    case 'group':
      if (!state.folded.delete(value)) state.folded.add(value);
      drawNav(state);
      pair(c);
      return focusAt($(`[data-act=group][data-value="${value}"]`));
    case 'left': return toggleLeft();
    case 'send': case 'queue': return send();
    case 'resume': return resume(c,publish);
    case 'stop': case 'approve': case 'deny':
      finish(c, {stop:'stopped',approve:'done',deny:'denied'}[act],publish);
      return focusAt($('#prompt'));
    case 'sample': case 'withdraw': case 'remove': return editDraft(c,b.dataset);
    case 'older': return older();
    case 'jump': c.place = {bottom:true}; restore(); return focusAt($('#prompt'));
    case 'fold': return fold(b);
    case 'copy': return copy(text);
    case 'right': case 'inspect': case 'expand': return pageAction(b);
    default:
      if (act.startsWith('page-')) return pageAction(b);
      return surfaceAction(state,b,project=>{
        if (project) drawNav(state);
        drawComposer(c);
      });
  }
}

setupNav();
setupInput(state,send);
setupReview();
setupReading();
bindSurfaces();
setupLayout(state,acknowledge);
select(state.current,true);
if (scene==='settings') dialog(state,'settings',$('#settingsButton'));
$('#veil').onclick = escape;
document.addEventListener('visibilitychange',acknowledge);
document.addEventListener('click',e=>{
  const b = e.target.closest('button[data-act]');
  if (b && !b.disabled && !b.closest('[inert]')) action(b);
  acknowledge();
});
document.addEventListener('keydown',e=>{
  if (inComposition(e) || e.defaultPrevented) return;
  if (e.key==='Escape') {
    e.preventDefault();
    escape();
    return;
  }
  if (modalPane()===$('#sidebar') && !popup() && (e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='b') {
    e.preventDefault();
    return toggleLeft();
  }
  if (popup() || modalPane()) return cycle(e,popup() ?? modalPane());
  if ((!e.ctrlKey && !e.metaKey) || e.altKey || e.shiftKey) return;
  const k = e.key.toLowerCase();
  if (!['b','k',','].includes(k)) return;
  e.preventDefault();
  if (k==='b') toggleLeft();
  else dialog(state,k===','?'settings':'search',document.activeElement);
});
