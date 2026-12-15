/** 输入器共用的图标、菜单定位和焦点管理。页面同时只打开一个主菜单。 */
window.OmpPickers = (() => {
  const paths = {
    monitor: 'M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm8 14v3m-4 0h8',
    server: 'M5 3h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm0 10h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2ZM7 7h.1M7 17h.1',
    folder: 'M2.5 6a2 2 0 0 1 2-2h5l2.3 2.6h7.7a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2Z',
    folderPlus: 'M2 6a2 2 0 0 1 2-2h5l2.5 3H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2ZM12 10.5v6m-3-3h6',
    none: 'm2 2 20 20M3 7v11a2 2 0 0 0 2 2h11M8 4h2l2.5 3H20a2 2 0 0 1 2 2v8',
    branch: 'M6 3v12m2.75 3A2.75 2.75 0 1 1 3.25 18a2.75 2.75 0 1 1 5.5 0Zm12-12a2.75 2.75 0 1 1-5.5 0 2.75 2.75 0 0 1 5.5 0ZM18 9c0 7-8 3-10 7',
    tree: 'M7 21V6m-4 4 4-4 4 4m-4 8c0-6 10-3 10-10V3m-4 4 4-4 4 4',
    down: 'm6 9 6 6 6-6', next: 'm9 5 7 7-7 7', back: 'm15 5-7 7 7 7',
    tick: 'm4 12 5 5L20 6', plus: 'M5 12h14M12 5v14', close: 'm6 6 12 12M6 18 18 6',
    search: 'M17 10.5A6.5 6.5 0 1 1 4 10.5a6.5 6.5 0 0 1 13 0ZM15.2 15.2 21 21',
    file: 'M5 3h9l5 5v13H5ZM14 3v6h5m-10 4h6m-6 4h4',
    shield: 'M12 2.5 20 6v5.5q0 6-8 10-8-4-8-10V6Zm-3.3 9.4 2.3 2.3 4.6-4.7',
    lock: 'M5 10h14v11H5Zm3 0V7a4 4 0 0 1 8 0v3m-4 4v3',
    reset: 'M3.5 4.5V10H9M3.8 10a8.5 8.5 0 1 1 .9 6.3',
    arrowUp: 'M12 20V4m-7 7 7-7 7 7', stop: 'M7 5h10q2 0 2 2v10q0 2-2 2H7q-2 0-2-2V7q0-2 2-2Z',
    model: 'm12 2 9 5v10l-9 5-9-5V7Zm0 20V12m-9-5 9 5 9-5',
    star: 'M12 2Q13 11 22 12 13 13 12 22 11 13 2 12 11 11 12 2Z',
    spark: 'M2 12h20M12 2v20M5 5l14 14M5 19 19 5M8 3l8 18M3 16l18-8M3 8l18 8M16 3 8 21',
  };
  const icon = (id) => `<svg class="cp-icon cp-${id}" viewBox="0 0 24 24" aria-hidden="true" fill="none"
    stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[id]}"/></svg>`;
  const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const check = on => on ? icon('tick') : '';
  const label = text => `<span class="cp-label">${esc(text)}</span>`;
  const search = (id, title) => `<label class="cp-filter">${icon('search')}<input id="${id}" type="search"
    placeholder="${title}" aria-label="${title}" autocomplete="off" /></label>`;
  const button = (key, title, html) => `<button type="button" id="${key}" aria-label="${esc(title)}"
    aria-haspopup="dialog" aria-expanded="false" class="cp-control">${html}</button>`;
  const option = (key, text, on, symbol, subtitle = '') => `<button type="button" data-choice="${esc(key)}" aria-pressed="${on}">
    ${symbol ? icon(symbol) : ''}<span class="cp-label">${esc(text)}${subtitle ? `<small>${esc(subtitle)}</small>` : ''}</span>${check(on)}</button>`;

  let current;
  /** 彻底撤销临时预览，不会写入输入器草稿。 */
  function close(restore = false) {
    if (!current) return;
    const { anchor, panel } = current;
    current = null;
    panel.remove();
    anchor.setAttribute('aria-expanded', 'false');
    if (restore) anchor.focus({ preventScroll: true });
  }

  /** 主菜单保持与触发器对齐，空间不足时向下翻转并限制列表高度。 */
  function open(anchor, html, kind, onChoose, alignEnd = false) {
    if (current?.anchor === anchor) return close(true);
    close();
    const panel = document.createElement('div');
    panel.className = `cp-menu cp-menu-${kind}`;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', anchor.getAttribute('aria-label'));
    panel.innerHTML = html;
    document.body.append(panel);
    anchor.setAttribute('aria-expanded', 'true');
    current = { anchor, panel };
    const rect = anchor.getBoundingClientRect();
    const above = rect.top > innerHeight - rect.bottom;
    const offset = above ? innerHeight - rect.top : rect.bottom;
    panel.style[above ? 'bottom' : 'top'] = `${offset + 7}px`;
    panel.style.maxHeight = `${innerHeight - offset - 20}px`;
    const left = alignEnd ? rect.right - panel.offsetWidth : rect.left;
    panel.style.left = `${Math.max(10, Math.min(left, innerWidth - panel.offsetWidth - 10))}px`;

    panel.onclick = e => {
      const row = e.target.closest('[data-choice]');
      if (!row) return;
      close(true);
      onChoose(row.dataset.choice);
    };
    panel.onkeydown = e => {
      if (e.isComposing || e.defaultPrevented) return;
      const keys = ['ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter', 'Tab'];
      if (!keys.includes(e.key)) return;
      if (e.target.matches('input[type=range]') && e.key !== 'Tab') return;
      const input = e.target.matches('input[type=search]');
      if (input && ['Home', 'End'].includes(e.key)) return;
      const items = [...panel.querySelectorAll('input, button')].filter(el =>
        el.offsetWidth && !el.disabled && el.tabIndex >= 0);
      const pos = items.indexOf(e.target);
      if (e.key === 'Enter' && !input) return;
      e.preventDefault();
      if (e.key === 'Enter') return panel.querySelector('.cp-list button')?.click();
      const delta = e.key === 'ArrowUp' || e.shiftKey ? -1 : 1;
      const index = e.key === 'Home' ? 0 : e.key === 'End' || pos === -1 && delta < 0 ? items.length - 1 : (pos + delta + items.length) % items.length;
      items[index]?.focus();
    };
    const focus = panel.querySelector('input,button[aria-pressed="true"]') || panel.querySelector('button') || panel;
    panel.tabIndex = -1;
    focus.focus({ preventScroll: true });
    return panel;
  }

  document.addEventListener('pointerdown', e => {
    if (current && !current.panel.contains(e.target) && !current.anchor.contains(e.target)) close();
  }, true);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && current && !e.isComposing) {
      close(true);
      e.stopImmediatePropagation();
      e.preventDefault();
    }
  });
  window.addEventListener('resize', () => close());
  return { icon, esc, check, label, button, search, option, open, close };
})();
