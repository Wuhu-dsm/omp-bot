/** 同一任务在对话、动态及设置中使用稳定的风车标识。 */
const paths = {
  plus: 'M12 5v14M5 12h14', users: 'M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M8.5 10a4 4 0 1 1 0-8 4 4 0 0 1 0 8ZM16 3a4 4 0 0 1 0 7m1 4q5 1 5 6',
  maximize: 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6', minimize: 'M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6',
  refresh: 'M20 5v6h-6M4 19v-6h6M4.3 9a8 8 0 0 1 14.1-2.2L20 10M4 14l1.6 3.2A8 8 0 0 0 19.7 15',
  edit: 'm4 15 12-12 5 5L9 20l-6 1zM14 5l5 5', more: 'M5 12h.1m6.9 0h.1m6.9 0h.1',
  'arrow-left': 'M20 12H4m7-7-7 7 7 7', stop: 'M6 6h12v12H6z', shield: 'M4 5l8-3 8 3v6q0 7-8 11-8-4-8-11ZM9 12l2 2 4-4',
  bot: 'M12 7V3H9m-5 8H2m20 0h-2M4 10q0-3 3-3h10q3 0 3 3v6q0 3-3 3H7q-3 0-3-3ZM9 12v2m6-2v2',
  box: 'm3 7 9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M8 5l9 5',
  user: 'M12 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8ZM4 21a8 7 0 0 1 16 0',
  sliders: 'M4 6h6m4 0h6M4 18h10m4 0h2M4 12h1m4 0h11M10 4v4m4 8v4M8 10v4',
};

/** 共用评审图标，其余笔画按同一尺寸补齐。 */
export function icon(name, size = 16) {
  if (!Object.hasOwn(paths, name)) return window.reviewIcon(name, size);
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${name === 'more' ? 3.4 : 1.7}" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
}

const colors = [ ['#8ce8ff','#319dfe','#2251c9'], ['#95f3bc','#35c384','#108067'], ['#ffdb93','#ff9749','#dc552b'],
  ['#b4c8ff','#687afa','#4841cb'], ['#dabaff','#a077fb','#7c30c7'], ['#f9c0ed','#f478ba','#cb366e'] ];
const ids = ['research-notes','code-audit','release-writer','reviewer','scout','task','sonic','security-reviewer'];
const blades = [
  'M16 16V1Q16 0 17 1L24 8V16Z', 'M16 16Q4 7 15 1Q25 1 16 16Z',
  'M16 16 11 5 16 1 21 6Z', 'M16 16 9 4Q22 -1 23 8Z', 'M16 16 13 6Q16 -2 20 5L21 12Z',
];

/** 颜色和叶片同时变化，选中与状态由文字另行表达。 */
export function flower(seed, size = 18) {
  let index = typeof seed === 'number' ? seed : ids.indexOf(seed);
  if (index < 0) index = Array.from(String(seed)).reduce((hash, ch) => (hash * 31 + ch.codePointAt(0)) >>> 0, 0);
  const n = index % blades.length;
  const count = [4, 5, 8, 4, 6][n];
  return `<svg class="pinwheel" aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 32 32">${Array.from({ length: count }, (_, i) =>
    `<path d="${blades[n]}" transform="rotate(${i * 360 / count} 16 16)" fill="url(#blade-${index % colors.length})"/>`).join('')}</svg>`;
}

/** 渐变只定义一次，同一批任务的各次出现可共用。 */
export function gradients() {
  return `<linearGradient id="prism"><stop stop-color="#f84fcc"/><stop offset=".5" stop-color="#9362f4"/><stop offset="1" stop-color="#00dbe4"/></linearGradient>` +
    colors.map(([light, mid, deep], i) => `<linearGradient id="blade-${i}" x1="80%" y1="0" x2="15%" y2="100%"><stop stop-color="${light}"/><stop offset=".57" stop-color="${mid}"/><stop offset="1" stop-color="${deep}"/></linearGradient>`).join('');
}

/** 用户定义、模型名称及样例输入都按普通文本显示。 */
export function esc(text) {
  return String(text ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}
