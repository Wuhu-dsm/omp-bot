/** 右侧工作区：从对话和打开页解析目标，同一文件、旁路或子代理只占一个标签。 */
window.createOmpDock = function createOmpDock({ state, review, renderRightDock }) {
  const $ = id => document.getElementById(id);
  const esc = window.OmpChatViews.esc;
  const tabs = $('dockTabs');
  const content = $('dockContent');
  const fields = { editor: 'editorFile', btw: 'activeBtwId', subagent: 'activeSubagentId' };
  const paths = {
    review: 'M5 3h14v18H5z M9 8h6M12 5v6M9 16h6',
    editor: 'M6 3h8l5 5v13H6z M14 3v6h5M9 13h7M9 17h5',
    terminal: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2 M7 9l3 3-3 3m6 0h4',
    btw: 'M8 19l-5 3 1-6a9 9 0 1 1 4 3 M8 11h8M8 14h5',
    plan: 'M5 4h14v17H5z M9 2h6v4H9z M8 11l2 2 5-5 M9 17h6',
    subagent: 'M8 3h8v6H8z M12 9v4M5 16v-3h14v3M2 16h6v5H2z M16 16h6v5h-6z',
    search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
    close: 'M6 6l12 12M6 18 18 6',
  };
  const icon = name => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`;
  const key = (kind, id = '') => `${kind}:${id}`;
  const currentKey = () => key(state.dockTab, state[fields[state.dockTab]]);

  function activate(page) {
    state.dockTab = page?.kind || '';
    if (page && fields[page.kind]) state[fields[page.kind]] = page.id;
    renderRightDock();
  }
  function close(index) {
    const pages = state.dockPages;
    const [removed] = pages.splice(index,1);
    if (removed === currentKey()) activate(targets.get(pages[index] || pages[index-1]));
    else renderTabs();
  }
  function closeCurrent() {
    close(state.dockPages.indexOf(currentKey()));
  }
  function reveal() {
    const item = tabs.querySelector('.active');
    if (!item) return;
    const left = item.offsetLeft, right = left + item.offsetWidth;
    if (left < tabs.scrollLeft) tabs.scrollLeft = left;
    else if (right > tabs.scrollLeft+tabs.clientWidth) tabs.scrollLeft = right-tabs.clientWidth;
  }
  // 面板展开有宽度过渡，只移动标签轨道，不滚动正文、外层窗口或激活线。
  new ResizeObserver(reveal).observe(tabs);
  tabs.addEventListener('wheel', e => {
    if (tabs.scrollWidth <= tabs.clientWidth || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
    tabs.scrollLeft += e.deltaY;
    e.preventDefault();
  }, { passive:false });
  tabs.onclick = e => {
    const tab = e.target.closest('[data-page-index]');
    if (!tab) return;
    const i = Number(tab.dataset.pageIndex);
    if (e.target.closest('[data-close-tab]')) close(i);
    else activate(targets.get(state.dockPages[i]));
  };
  tabs.onkeydown = e => {
    const i = Number(e.target.closest('[data-page-index]')?.dataset.pageIndex);
    const pages = state.dockPages;
    if (e.key === 'Delete') close(i);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const next = (i+pages.length+(e.key==='ArrowLeft' ? -1 : 1))%pages.length;
      activate(targets.get(pages[next]));
    } else return;
    e.preventDefault();
    (tabs.querySelector('[aria-current=page]') || $('dockSearch'))?.focus({preventScroll:true});
  };
  $('dockAddBtn').onclick = () => {
    activate(null);
    $('dockSearch').focus();
  };

  const targets = new Map();
  function collect(rt) {
    targets.clear();
    function add(kind, title, id, detail = '') {
      targets.set(key(kind,id), {kind,title,id,detail});
    }
    add('review','变更审查');
    add('terminal','终端');
    if (rt.blocks.some(b => b.kind === 'plan_doc')) add('plan','计划');
    for (const file of review.files()) {
      const at = file.path.lastIndexOf('/')+1;
      add('editor',file.path.slice(at),file.path,file.path.slice(0,at));
    }
    for (const q of state.sideQuestions) add('btw',q.title,q.id,'旁路快问');
    for (const sub of rt.subagents) add('subagent',sub.name,sub.id,'子代理');
  }
  let lastTabs;
  function renderTabs() {
    const selected = currentKey();
    const signature = JSON.stringify([state.activeSessionId,selected,state.dockPages]);
    if (signature === lastTabs) return;
    lastTabs = signature;
    tabs.innerHTML = state.dockPages.map((id,i) => {
      const {kind,title,detail} = targets.get(id);
      const name = esc(title).replaceAll('"','&quot;');
      const active = id === selected;
      return `<div data-page-index="${i}" class="dock-page${active ? ' active' : ''}">
        <button class="dock-tab" data-dock-tab="${kind}" title="${esc(detail)}${name}" ${active ? 'aria-current="page"' : ''}>${icon(kind)}<span>${name}</span></button>
        <button data-close-tab aria-label="关闭标签：${name}" title="关闭标签">${icon('close')}</button>
      </div>`;
    }).join('');
    reveal();
  }
  function launcher() {
    content.innerHTML = `<div class="dock-home"><div class="dock-start">
      <label class="dock-find">${icon('search')}<input type="search" id="dockSearch" aria-label="搜索文件或工具" placeholder="搜索文件或工具" autocomplete="off"></label>
      <div id="dockResults"></div></div></div>`;
    const input = $('dockSearch');
    const list = $('dockResults');
    function filter() {
      const q = input.value.trim().toLowerCase();
      const pages = [...targets.values()].filter(p => `${p.detail}${p.title}`.toLowerCase().includes(q));
      const tools = pages.filter(p => !p.id);
      const files = pages.filter(p => p.id);
      const button = p => `<button data-open-page="${p.kind}">${icon(p.kind)}<span>${esc(p.title)}</span>${p.detail ? `<small>${esc(p.detail)}</small>` : ''}</button>`;
      list.innerHTML = `${tools.length ? `<h3>打开</h3><div class="dock-tiles">${tools.map(button).join('')}</div>` : ''}
        ${files.length ? `<h3>文件与会话</h3><div class="dock-items">${files.map(button).join('')}</div>` : ''}
        ${pages.length ? '' : '<p class="dim">没有匹配的文件或工具</p>'}`;
      const results = [...tools,...files];
      list.querySelectorAll('button').forEach((b,i) => b.onclick = () => activate(results[i]));
    }
    input.oninput = filter;
    input.onkeydown = e => {
      if (e.isComposing) return;
      if (e.key === 'Enter') list.querySelector('button')?.click();
      if (e.key === 'ArrowDown') { e.preventDefault(); list.querySelector('button')?.focus(); }
    };
    filter();
  }
  /** 统一承接概览、搜索、审查等外部入口，并清除重播或丢弃后失效的标签。 */
  function render(rt) {
    collect(rt);
    const pages = state.dockPages;
    for (let i=pages.length-1; i>=0; i--) if (!targets.has(pages[i])) pages.splice(i,1);
    if (state.dockTab === 'editor' && !state.editorFile) state.editorFile = review.files()[0]?.path;
    const id = currentKey();
    if (!targets.has(id)) state.dockTab = '';
    else if (!pages.includes(id)) pages.push(id);
    renderTabs();
    if (state.dockTab) return true;
    launcher();
    return false;
  }
  return {render, closeCurrent};
};
