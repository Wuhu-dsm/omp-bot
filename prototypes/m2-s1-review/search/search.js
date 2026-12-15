
/** 全局搜索只管理面板状态。弹窗、文件打开和工作台操作由宿主负责。 */
window.mountSearch = (root, api) => {
  const { icon, escape } = api;
  const { scopes, supportsProject, groups, row } = window.reviewSearchResults;
  const events = new AbortController();
  const on = (node, type, handler) => node.addEventListener(type, handler, { signal: events.signal });
  const sidebarNarrow = matchMedia('(max-width: 850px)');
  const narrow = matchMedia('(max-width: 540px)');
  const projects = [...new Set(api.sessions.map(item => item.project))];
  let scope = 'all';
  let project = '';
  let query = '';
  let composing = false;
  let results = [];
  let selected = -1;
  let trigger;

  root.innerHTML = `<section class="search-panel" aria-label="全局搜索">
    <div class="search-bar">
      <button class="search-scope" aria-haspopup="menu" aria-expanded="false" aria-controls="search-menu">
        <span></span>${icon('chevron-down', 14)}
      </button>
      <input class="search-input" role="combobox" aria-expanded="true" aria-controls="search-results"
        aria-autocomplete="list" aria-label="搜索内容" type="text" autocomplete="off" spellcheck="false">
      <button class="search-clear search-icon" aria-label="清除搜索" title="清除搜索" hidden>${icon('x', 15)}</button>
      <button class="search-project" hidden>${icon('folder', 13)}<span></span>${icon('x', 13)}</button>
      <button class="search-filter search-icon" aria-label="按项目筛选" title="按项目筛选"
        aria-haspopup="menu" aria-expanded="false" aria-controls="search-menu">${icon('filter', 18)}</button>
      <div class="search-menu" id="search-menu" role="menu" hidden></div>
    </div>
    <div class="search-results" id="search-results" role="listbox" aria-label="搜索结果"></div>
    <div class="search-empty" hidden>${icon('search', 23)}<strong>没有匹配的结果</strong><button></button></div>
    <footer class="search-hints">
      <span><kbd>${icon('arrow-up', 12)}</kbd><kbd>${icon('arrow-down', 12)}</kbd>选择</span>
      <button class="search-close" aria-label="关闭搜索"><kbd>Esc</kbd>关闭</button>
      <button class="search-confirm"><span></span><kbd>${icon('enter', 13)}</kbd></button>
    </footer>
    <div class="search-live" role="status"></div>
  </section>`;
  const get = cls => root.querySelector('.search-' + cls);
  const input = get('input');
  const list = get('results');
  const empty = get('empty');
  const clear = get('clear');
  const scopeBtn = get('scope');
  const filterBtn = get('filter');
  const chip = get('project');
  const menu = get('menu');
  const confirm = get('confirm');
  const focus = () => input.focus({ preventScroll: true });

  function select(index, scroll) {
    const item = results[index];
    if (!item || selected === index) return;
    results[selected]?.node.setAttribute('aria-selected', 'false');
    selected = index;
    item.node.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', item.node.id);
    confirm.firstElementChild.textContent = {
      sessions: '打开会话', actions: '执行', projects: '查看会话', files: '预览文件', settings: '打开设置',
    }[item.type];
    if (scroll) item.node.scrollIntoView({ block: 'nearest' });
  }

  function render(resize = false) {
    const prev = selected;
    const offset = list.scrollTop;
    const label = scopes[scope][0];
    scopeBtn.firstElementChild.textContent = label;
    scopeBtn.setAttribute('aria-label', '搜索范围，' + label);
    input.placeholder = project && narrow.matches ? '搜索…'
      : project && scope === 'all' ? '搜索会话或文件…' : scopes[scope][2];
    clear.hidden = !input.value;
    filterBtn.hidden = !supportsProject(scope);
    filterBtn.toggleAttribute('data-active', Boolean(project));
    chip.hidden = !project;
    chip.querySelector('span').textContent = project;
    chip.title = '移除项目筛选 ' + project;
    chip.setAttribute('aria-label', chip.title);
    results = [];
    const sections = groups(api, { scope, project, query });
    list.innerHTML = sections.map(({ id, title, rows, total }) => {
      const more = rows.length < total;
      const heading = more
        ? `<button data-scope="${id}" aria-label="查看全部${scopes[id][0]}">${title}${icon('chevron-right', 12)}</button>`
        : title;
      const html = rows.map(item => {
        const index = results.length;
        results.push({ ...item, type: id });
        return row(api, item, index, id, query, narrow.matches);
      }).join('');
      return `<div class="search-group" role="group" aria-label="${title}" data-kind="${id}">
        <div class="search-heading">${heading}</div>${html}</div>`;
    }).join('');
    list.querySelectorAll('[role=option]').forEach((node, i) => {
      const item = results[i];
      item.node = node;
      node.title = item.path || item.title;
      if (item.language) node.dataset.language = item.language;
    });
    selected = -1;
    input.removeAttribute('aria-activedescendant');
    list.hidden = confirm.hidden = !results.length;
    empty.hidden = !list.hidden;
    empty.querySelector('button').textContent = project ? '取消项目筛选' : query ? '清除关键词' : '搜索全部';
    get('live').textContent = results.length ? `${results.length} 条结果` : '没有匹配的结果';
    list.scrollTop = resize ? offset : 0;
    select(resize && prev >= 0 ? prev : 0, resize);
  }

  function closeMenu(refocus = true) {
    if (!trigger) return;
    trigger.setAttribute('aria-expanded', 'false');
    trigger = null;
    menu.hidden = true;
    if (refocus) focus();
  }
  function change(nextScope, nextProject = project) {
    closeMenu(false);
    scope = nextScope;
    project = supportsProject(scope) ? nextProject : '';
    render();
    focus();
  }
  function activate(index) {
    const result = results[index];
    if (!result || composing) return;
    if (result.type === 'projects') {
      input.value = query = '';
      change('sessions', result.project);
    } else result.run();
  }
  function reset() {
    input.value = query = '';
    change(scope);
  }

  /** 两种菜单共享焦点管理，切换筛选不改变输入框内容或光标位置。 */
  function openMenu(button) {
    if (trigger === button) return closeMenu();
    closeMenu(false);
    trigger = button;
    button.setAttribute('aria-expanded', 'true');
    const isScope = button === scopeBtn;
    const entries = isScope ? Object.keys(scopes) : ['', ...projects];
    menu.dataset.type = isScope ? 'scope' : 'project';
    menu.setAttribute('aria-label', isScope ? '搜索范围' : '按项目筛选');
    menu.innerHTML = entries.map((value, i) => {
      const [name, glyph] = isScope ? scopes[value] : [value || '全部项目', value ? 'folder' : 'layers'];
      const current = (isScope ? scope : project) === value;
      return `<button role="menuitemradio" aria-checked="${current}" tabindex="-1" data-item="${i}">
        ${icon(glyph, 15)}<span>${escape(name)}</span>${icon('check', 15)}</button>`;
    }).join('');
    menu.hidden = false;
    menu.querySelector('[aria-checked=true]').focus();
  }
  on(scopeBtn, 'click', () => openMenu(scopeBtn));
  on(filterBtn, 'click', () => openMenu(filterBtn));
  on(chip, 'click', () => change(scope, ''));
  on(menu, 'click', e => {
    const item = e.target.closest('button');
    if (!item) return;
    const i = Number(item.dataset.item);
    if (trigger === scopeBtn) change(Object.keys(scopes)[i]);
    else change(scope, projects[i - 1] || '');
  });
  on(root, 'pointerdown', e => {
    if (trigger && !menu.contains(e.target) && !trigger.contains(e.target)) closeMenu(false);
  });
  on(root, 'focusin', e => {
    if (trigger && !menu.contains(e.target) && !trigger.contains(e.target)) closeMenu(false);
  });
  on(root, 'keydown', e => {
    if (composing || e.isComposing || e.keyCode === 229) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      closeMenu();
      focus();
      input.select();
    } else if (e.key === 'Escape' && trigger) {
      e.preventDefault();
      closeMenu();
    } else if (e.key === 'ArrowDown' && [scopeBtn, filterBtn].includes(e.target)) {
      e.preventDefault();
      openMenu(e.target);
    } else if (trigger && menu.contains(e.target)) {
      const items = [...menu.children];
      const i = items.indexOf(e.target);
      const next = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: items.length - 1 };
      if (Object.hasOwn(next, e.key)) {
        e.preventDefault();
        items[(next[e.key] + items.length) % items.length].focus();
      }
    }
  });

  function filter() {
    query = input.value.trim().toLowerCase();
    render();
  }
  on(input, 'compositionstart', () => { composing = true; });
  on(input, 'compositionend', () => { composing = false; filter(); });
  on(input, 'input', e => { if (!composing && !e.isComposing) filter(); });
  on(input, 'keydown', e => {
    if (composing || e.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      select(selected + (e.key === 'ArrowDown' ? 1 : -1), true);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      activate(selected);
    } else if (e.key === 'Backspace' && !input.value && project) {
      change(scope, '');
    }
  });
  on(narrow, 'change', () => render(true));
  on(sidebarNarrow, 'change', () => render(true));
  on(confirm, 'click', () => activate(selected));
  on(list, 'pointermove', e => {
    const target = e.target.closest('.search-row');
    if (target && e.pointerType === 'mouse' && (e.movementX || e.movementY)) select(Number(target.dataset.index), false);
  });
  on(list, 'click', e => {
    const heading = e.target.closest('button[data-scope]');
    if (heading) return change(heading.dataset.scope);
    const target = e.target.closest('.search-row');
    if (target) activate(Number(target.dataset.index));
    else focus();
  });
  on(clear, 'click', reset);
  on(empty.querySelector('button'), 'click', () => {
    if (project) change(scope, '');
    else if (query) reset();
    else change('all');
  });
  on(get('close'), 'click', api.close);
  render();
  focus();
  return () => events.abort();
};
