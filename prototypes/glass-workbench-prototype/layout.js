/** 窗口是栏宽和暂时显隐的唯一所有者。所有宽度包含窗沿留白。 */
import { $, focusAt } from './ui.js';
import { movePanel, settle } from './motion.js';
import { remember, restore } from './reading.js';
const app = $('#app'), sidebar = $('#sidebar'), drawer = $('#drawer');
const defaults = {left:268,right:480};
const prefs = {...defaults};
const clamp = (v,min,max) => Math.max(min,Math.min(max,v));
let state, onVisible, floating = false, hidden = false, geometry, drag, frame;

function sizes(w, pages) {
  const full = Math.min(prefs.left,w-512);
  const auto = w<=850 || hidden ? 0 : pages.open && w<full+852 ? 56 : full;
  const left = floating ? 'overlay' : !auto ? 'hidden' : auto===56 ? 'rail' : 'full';
  const room = w-auto;
  const right = !pages.open ? 'closed' : pages.expanded ? 'expanded' : room>=852 ? 'split' : 'overlay';
  const reserve = right==='split' ? clamp(prefs.right,340,room-512) : 0;
  const nav = floating ? Math.min(w-14,prefs.left) : auto;
  const page = right==='expanded' ? w : right==='overlay' ? Math.min(w,Math.max(340,prefs.right)) : reserve;
  return {w,auto,nav,left,page,right,reserve,
    limits:{left:[216, Math.min(440,w-(pages.open?852:512))],right:[340,room-512]}};
}

/** 只允许最上层浮盖参与焦点链。 */
export function modalPane() {
  if (floating) return sidebar;
  return ['expanded','overlay'].includes(geometry?.right) ? drawer : null;
}

/** 空间重新分配是同步的，自动夹紧不修改手动偏好。 */
export function layout(animate=false) {
  const old = geometry;
  const w = app.clientWidth;
  geometry = sizes(w,state.current.drawer);
  const {auto,left,nav,right,page,reserve,limits} = geometry;
  const modal = modalPane();
  const focus = document.activeElement;
  app.dataset.left = left;
  app.dataset.right = right;
  for (const [k,v] of Object.entries({left:auto,nav:nav || old?.nav || prefs.left,right:page || old?.page || prefs.right,reserve})) {
    app.style.setProperty(`--${k}`,`${v}px`);
  }
  drawer.hidden = !page;
  $('#veil').hidden = !modal;
  $('#main').inert = !!modal;
  drawer.inert = !page || modal===sidebar;
  sidebar.inert = !nav || modal===drawer;
  $('#leftToggle').setAttribute('aria-expanded',left==='full'||floating);
  $('#rightToggle').setAttribute('aria-pressed',!!page);
  for (const side of ['left','right']) {
    const grip = $(`#${side}Grip`);
    grip.hidden = !!modal || (side==='left' ? left!=='full' : right!=='split');
    if (grip.hidden) continue;
    grip.setAttribute('aria-valuemin',limits[side][0]);
    grip.setAttribute('aria-valuemax',limits[side][1]);
    grip.setAttribute('aria-valuenow',side==='left'?nav:page);
  }
  if (!old || old.nav!==nav) movePanel(sidebar,old?.nav??0,nav,animate);
  if (!old || old.page!==page) movePanel(drawer,old?.page??0,page,animate);
  restore();
  if (modal && !modal.contains(focus)) focusAt(modal===drawer ? $('#pageDismiss') : $('#newChat'));
  if (!modal && (focus.closest('[inert]') || (old && !focus.getClientRects().length))) {
    focusAt(drawer.contains(focus)?$('#rightToggle'):$('#leftToggle'));
  }
  if (!modal) onVisible();
}

/** 收的是临时浮层，不写手动偏好。 */
export function closeLeft(reflow) {
  if (!floating) return false;
  floating = false;
  if (reflow) {
    layout(true);
    focusAt($('#leftToggle'));
  }
  return true;
}

/** 轨与窄窗只暂时浮出列表，宽窗记录用户显隐。 */
export function toggleLeft() {
  if (closeLeft(true)) return;
  remember();
  if (geometry.left==='rail' || geometry.w<=850) floating = true;
  else hidden = !hidden;
  layout(true);
  if (floating) focusAt($('#newChat'));
}

function applyWidth(side,v) {
  prefs[side] = v;
  layout();
}
function release(commit) {
  if (!drag) return false;
  cancelAnimationFrame(frame);
  frame = 0;
  const {side,grip,pointer,previous,next} = drag;
  drag = null;
  grip.classList.remove('dragging');
  if (grip.hasPointerCapture(pointer)) grip.releasePointerCapture(pointer);
  applyWidth(side,commit ? next : previous);
  return true;
}
/** 失焦、失捕或 Esc 取消本次拖动。 */
export function cancelDrag() { return release(false); }

function bindGrip(side) {
  const grip = $(`#${side}Grip`);
  const sign = side==='left' ? 1 : -1;
  const now = () => side==='left' ? geometry.nav : geometry.page;
  const resize = v => applyWidth(side,clamp(v,...geometry.limits[side]));
  grip.onkeydown = e => {
    const [min,max] = geometry.limits[side];
    const step = sign*(e.shiftKey?32:8);
    const value = {ArrowLeft:now()-step,ArrowRight:now()+step,Home:min,End:max,Enter:defaults[side]}[e.key];
    if (value===undefined) return;
    e.preventDefault();
    remember();
    if (e.key==='Enter' && side==='right') applyWidth(side,defaults[side]);
    else resize(value);
  };
  grip.ondblclick = () => side==='right' ? applyWidth(side,defaults[side]) : resize(defaults[side]);
  grip.onpointerdown = e => {
    if (e.button!==0 || drag) return;
    settle();
    remember();
    grip.setPointerCapture(e.pointerId);
    grip.classList.add('dragging');
    drag = {side,grip,pointer:e.pointerId,previous:prefs[side],start:e.clientX,width:now(),next:prefs[side]};
  };
  function track(e) {
    if (e.pointerId!==drag?.pointer) return;
    if (drag.start!==e.clientX || drag.next!==drag.previous) drag.next = clamp(drag.width+sign*(e.clientX-drag.start),...geometry.limits[side]);
  }
  grip.onpointermove = e => {
    if (e.pointerId!==drag?.pointer) return;
    track(e);
    if (!frame) frame = requestAnimationFrame(()=>{frame=0;applyWidth(side,drag.next);});
  };
  grip.onpointerup = e => { if (e.pointerId===drag?.pointer) {track(e);release(true);} };
  grip.onlostpointercapture = grip.onpointercancel = e => { if (e.pointerId===drag?.pointer) cancelDrag(); };
  grip.onblur = () => { if (drag?.grip===grip) cancelDrag(); };
}

/** 初始布局由应用在装好各层后提交。 */
export function setupLayout(model,notify) {
  state = model;
  onVisible = notify;
  bindGrip('left');
  bindGrip('right');
  window.addEventListener('blur',cancelDrag);
  window.addEventListener('resize',()=>{
    cancelDrag();
    settle();
    if (geometry.w!==app.clientWidth) floating = false;
    layout();
  });
}
