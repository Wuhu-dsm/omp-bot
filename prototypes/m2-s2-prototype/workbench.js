/** 评审控制与产品交互分离。深链保留场景和主题，不携带配置或消息正文。 */
import { mountChat } from './chat.js';
import { icon, gradients } from './ui.js';
import { avatarSymbols } from './avatars.js';
import { setupSettings } from './settings.js';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const scene = $('scene');
document.querySelector('.swatches defs').innerHTML = gradients() + avatarSymbols();
for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = icon(el.dataset.icon, el.dataset.icon === 'brand' ? 23 : 17);

function update(key, value) {
  if (value) params.set(key, value);
  else params.delete(key);
  history.replaceState(null, '', location.pathname + (params.size ? `?${params}` : ''));
}

function applyTheme() {
  const dark = params.get('theme') === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('theme').innerHTML = $('settings-theme').innerHTML = icon(dark ? 'sun' : 'moon', 17);
}
$('theme').onclick = $('settings-theme').onclick = () => {
  update('theme', params.get('theme') === 'dark' ? null : 'dark');
  applyTheme();
};
applyTheme();
if (Array.from(scene.options).some(item => item.value === params.get('scene'))) scene.value = params.get('scene');
scene.onchange = () => {
  update('scene', scene.value);
  window.dispatchEvent(new CustomEvent('scenario', { detail: scene.value }));
};
$('replay').onclick = () => window.dispatchEvent(new Event('replay'));
mountChat($('conversation'));
const open = setupSettings(tab => update('settings', tab));
for (const button of document.querySelectorAll('[data-open]')) button.onclick = () => open(button.dataset.open);
window.addEventListener('settings', event => open(event.detail));
window.addEventListener('keydown', event => {
  if (!event.isComposing && (event.ctrlKey || event.metaKey) && event.key === ',' && !document.querySelector('dialog[open]')) {
    event.preventDefault();
    open('agents');
  }
});
if (['agents','models','new'].includes(params.get('settings'))) open(params.get('settings'));
