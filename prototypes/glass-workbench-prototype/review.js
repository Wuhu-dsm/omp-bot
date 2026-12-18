/** 评审条只改地址中的试用条件。重播会清空会话，切主题和辅助显示不会。 */
import { $, root, icon } from './ui.js';
import { settle } from './motion.js';

const scenes = { welcome:'欢迎', reading:'阅读', approval:'审批', review:'对页', settings:'设置' };
const keys = Object.keys(scenes);
const query = new URLSearchParams(location.search);
const enabled = query.get('review') === '1';
const bar = $('#reviewBar');
const less = matchMedia('(prefers-reduced-motion: reduce)');
const solid = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)');
export const scene = keys.includes(query.get('variant')) ? query.get('variant') : 'welcome';
let reduced = enabled && query.get('motion') === 'less';
let opaque = enabled && query.get('solid') === '1';

function address(variant) {
  const url = new URL(location.href);
  url.search = new URLSearchParams({variant, theme:root.dataset.theme, review:'1'});
  if (reduced) url.searchParams.set('motion','less');
  if (opaque) url.searchParams.set('solid','1');
  return url;
}

function update() {
  root.dataset.reduce = String(reduced || less.matches);
  root.dataset.opaque = String(opaque || solid.matches || !CSS.supports('backdrop-filter:blur(1px)') || root.dataset.quality === 'solid');
  if (root.dataset.reduce === 'true') settle();
  const dark = root.dataset.theme === 'dark';
  $('#themeButton').innerHTML = dark ? icon('Sun',18) : icon('Moon',18);
  $('#themeButton').title = dark ? '切换到浅色' : '切换到深色';
  for (const b of document.querySelectorAll('[data-act=theme]')) b.setAttribute('aria-pressed', b.dataset.value === root.dataset.theme);
  if (!enabled) return;
  $('#lessMotion').setAttribute('aria-pressed', root.dataset.reduce);
  $('#opaque').setAttribute('aria-pressed', root.dataset.opaque);
  $('#reviewTheme').textContent = dark ? '浅色' : '深色';
  history.replaceState(null, '', address(scene));
}

/** 切换时前景与底色同步提交。 */
export function theme(value) {
  root.dataset.theme = value ?? (root.dataset.theme === 'light' ? 'dark' : 'light');
  update();
}

/** 仅评审模式挂载状态切换器，系统降动始终优先。 */
export function setupReview() {
  if (enabled) {
    bar.hidden = false;
    bar.innerHTML = `<button id="collapseBar" aria-expanded="true">评审 ${icon('ChevronsUpDown',15)}</button><div class="choices">
      ${keys.map(k=>`<button data-scene="${k}" aria-current="${scene===k}">${scenes[k]}</button>`).join('')}
      <button id="reviewTheme"></button><button id="lessMotion">减少动态</button><button id="opaque">实色</button><button id="replay">重播</button></div>`;
    bar.onclick = e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.id === 'collapseBar') {
        b.setAttribute('aria-expanded', !bar.classList.toggle('collapsed'));
      } else if (b.dataset.scene) location.href = address(b.dataset.scene);
      else if (b.id === 'replay') location.reload();
      else if (b.id === 'lessMotion') reduced = !reduced;
      else if (b.id === 'opaque') opaque = !opaque;
      else if (b.id === 'reviewTheme') return theme();
      update();
    };
    bar.onkeydown = e => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const next = (keys.indexOf(scene) + (e.key==='ArrowLeft' ? -1 : 1) + keys.length) % keys.length;
      location.href = address(keys[next]);
    };
  }
  less.onchange = solid.onchange = update;
  document.addEventListener('qualitychange',update);
  addEventListener('blur', () => root.dataset.blurred = 'true');
  addEventListener('focus', () => delete root.dataset.blurred);
  update();
}
