/** 位置跟随段落而非旧列宽；只在排版提交时同步校正，不追着用户滚动。 */
import { $, focusAt } from './ui.js';
import { threadHTML } from './thread.js';

const reader = $('#reader');
const thread = $('#thread');
let current;
let lastTop = 0;

function edge() {
  const bottom = reader.scrollHeight - reader.clientHeight - reader.scrollTop <= 5;
  $('#jump').hidden = bottom || !current?.id;
  $('#main').classList.toggle('scrolled', reader.scrollTop > 0 && !!current?.id);
  lastTop = reader.scrollTop;
  return bottom;
}

/** 记录首个可见的语义块和同轮备用锚点。 */
export function remember() {
  if (!current?.id || !reader.clientHeight) return;
  if (edge()) {
    current.place = {bottom:true};
    return;
  }
  const top = reader.getBoundingClientRect().top;
  const place = {scroll:reader.scrollTop};
  for (const item of thread.querySelectorAll('[data-anchor]')) {
    const box = item.getBoundingClientRect();
    if (!box.height || box.bottom <= top) continue;
    const turn = item.closest('[data-turn]');
    place.anchor = item.dataset.anchor;
    place.offset = box.top-top;
    place.turn = turn.dataset.turn;
    place.turnOffset = turn.getBoundingClientRect().top-top;
    break;
  }
  current.place = place;
}

/** 几何变化不重用旧高度，也不将窗口自动夹紧造成的滚动当成用户意图。 */
export function restore() {
  const place = current?.place;
  if (place?.bottom) reader.scrollTop = reader.scrollHeight;
  else if (place?.anchor) {
    let item = thread.querySelector(`[data-anchor="${place.anchor}"]`);
    let offset = place.offset;
    if (!item?.offsetHeight) {
      item = thread.querySelector(`[data-turn="${place.turn}"]`);
      offset = place.turnOffset;
    }
    if (item) reader.scrollTop += item.getBoundingClientRect().top-reader.getBoundingClientRect().top-offset;
    else reader.scrollTop = place.scroll;
  } else reader.scrollTop = place?.scroll ?? 0;
  edge();
}

/** 更新固定回执时保留键盘位置和手动横滚。 */
export function paintThread(chat) {
  const before = document.activeElement.closest('#thread [data-fold],#thread [data-origin]');
  if (current) {
    current.horizontal = new Map();
    for (const el of thread.querySelectorAll('pre,.thread-table')) {
      if (el.scrollLeft) current.horizontal.set(el.closest('[data-anchor]').dataset.anchor, el.scrollLeft);
    }
  }
  current = chat;
  thread.innerHTML = threadHTML(chat);
  for (const [id,left] of chat.horizontal ?? []) {
    const el = $(`[data-anchor="${id}"]`);
    (el.querySelector('pre') ?? el).scrollLeft = left;
  }
  if (before) {
    const {origin,fold} = before.dataset;
    focusAt(origin ? $(`[data-origin="${origin}"]`) : $(`[data-fold="${fold}"]`));
  }
}

/** 上翻只补一次旧历史，避免把首次进入第一页误判成加载意图。 */
export function older() {
  if (current.id!=='cache' || current.older) return;
  remember();
  current.older = true;
  const source = document.createElement('template');
  source.innerHTML = threadHTML(current);
  const load = $('[data-act=older]');
  const focused = document.activeElement===load;
  load.replaceWith(source.content.firstElementChild,source.content.querySelector('[data-turn]'));
  restore();
  if (focused) focusAt(reader);
}

/** 贴底时继续跟随；主动滚动以当前首段为准。 */
export function setupReading() {
  reader.addEventListener('scroll',()=>{
    if (reader.scrollTop === lastTop) return;
    const up = reader.scrollTop < lastTop;
    remember();
    if (up && reader.scrollTop <= 2) older();
  });
  reader.addEventListener('wheel',e=>{if (e.deltaY<0 && reader.scrollTop<=2) older();},{passive:true});
  new ResizeObserver(()=>{ if (current?.id) restore(); }).observe(reader);
}

/** 折叠只改当前工具，不重建其他轮次。 */
export function fold(button) {
  remember();
  const id = button.dataset.fold;
  const show = !current.folds.delete(id);
  if (show) current.folds.add(id);
  button.setAttribute('aria-expanded',show);
  document.getElementById(button.getAttribute('aria-controls')).hidden = !show;
  restore();
}
