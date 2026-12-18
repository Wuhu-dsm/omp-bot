/** 仅使用构建期收集的图标，避免将框架运行时带入预览。 */
const glyphs = GLASS_ICONS;
export const $ = selector => document.querySelector(selector);
export const root = document.documentElement;

/** 生成无额外可访问名称的内联 SVG。 */
export function icon(name, size = 17) {
  return glyphs[name].replace('width="17"', `width="${size}"`).replace('height="17"', `height="${size}"`);
}

/** 用户输入仅作文本或属性值。 */
export function esc(value) {
  return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** 不抢焦点的短回执。 */
let timer;
export function toast(text) {
  clearTimeout(timer);
  $('#notice').textContent = text;
  timer = setTimeout(() => { $('#notice').textContent = ''; }, 2300);
}

/** 仅在用户明确按下复制时访问剪贴板。 */
export async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制');
  } catch {
    toast('无法访问剪贴板，请选中文字后复制');
  }
}

/** 限定到可见、未遮挡的来源，归焦不改变阅读位置。 */
export function focusAt(...elements) {
  const el = elements.find(item => item?.isConnected && !item.disabled && !item.closest('[inert]') && item.getClientRects().length);
  el?.focus({ preventScroll: true });
}
