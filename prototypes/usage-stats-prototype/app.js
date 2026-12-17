/** 方案 B 定稿主控：对齐最新 dev 壳层（侧栏不增按钮、底栏常驻「今日 Token」直达「设置 → 用量统计」）。 */
(() => {
  const $ = id => document.getElementById(id);
  const icon = window.protoIcon;
  const dataApi = window.usageSampleData;

  const SETTINGS_PAGES = [
    ['general', '常规', 'sliders'],
    ['appearance', '外观', 'palette'],
    ['shortcuts', '快捷键', 'keyboard'],
    ['providers', '供应商', 'key'],
    ['modelCatalog', '模型', 'boxes'],
    ['computer', '电脑操作', 'monitor'],
    ['usage', '用量统计', 'chart'],
  ];

  let theme = 'dark';
  let mode = 'settings'; // settings | wrapped | workbench | empty
  let activeStats = null;
  const dialog = $('modal');

  function applyTheme(next) {
    theme = next;
    document.documentElement.dataset.theme = theme;
    $('themeBtn').innerHTML = icon(theme === 'dark' ? 'sun' : 'moon', 16);
    $('themeBtn').title = theme === 'dark' ? '切换浅色主题' : '切换深色主题';
  }

  function updateSwitcher() {
    document.querySelectorAll('[data-proto-mode]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.protoMode === mode));
    });
    $('sidebarSettingsBtn').setAttribute('aria-current', mode !== 'workbench' ? 'page' : 'false');
  }

  function unmountModal() {
    activeStats?.dispose();
    activeStats = null;
    if (dialog.open) dialog.close();
    dialog.replaceChildren();
  }

  function renderSettingsOther(container, title) {
    container.innerHTML = `<div class="us-root">
      <header class="us-head">
        <div class="us-title-wrap">
          <h2>${title}</h2>
          <p class="us-sub">既有设置分类示意 · 左侧点击「用量统计」或点击下方按钮进入统计视图</p>
        </div>
      </header>
      <div class="us-scroll"><div class="us-stack">
        <section class="us-card">
          <div class="us-card-head"><h3>外观主题</h3><span class="us-card-meta">深浅主题即时同步</span></div>
          <div class="us-seg">
            <button type="button" data-pick-theme="light" aria-pressed="${theme === 'light'}">浅色</button>
            <button type="button" data-pick-theme="dark" aria-pressed="${theme === 'dark'}">深色</button>
          </div>
        </section>
        <section class="us-card">
          <div class="us-card-head"><h3>前往用量统计</h3><span class="us-card-meta">查看近期 Token 趋势、53 周热力图与年度回顾</span></div>
          <button type="button" class="us-btn" id="jumpUsageBtn">${icon('chart', 14)}<span>打开用量统计</span></button>
        </section>
      </div></div>
    </div>`;
    container.querySelectorAll('[data-pick-theme]').forEach(btn => {
      btn.onclick = () => {
        applyTheme(btn.dataset.pickTheme);
        renderSettingsOther(container, title);
      };
    });
    container.querySelector('#jumpUsageBtn').onclick = () => openSettings('usage');
  }

  function openSettings(tab = 'usage', opts = {}) {
    unmountModal();
    mode = opts.viewState === 'empty' ? 'empty' : opts.initialSubview === 'wrapped' ? 'wrapped' : 'settings';
    dialog.setAttribute('aria-label', '设置');
    dialog.innerHTML = `<div class="set-shell" id="settingsShell" tabindex="-1" style="outline:none">
      <aside class="set-rail">
        <div class="set-search">${icon('search', 15)}<span>搜索设置</span></div>
        <nav class="set-nav" aria-label="设置分类">
          <div class="set-nav-title">设置</div>
          ${SETTINGS_PAGES.map(([id, label, glyph]) =>
            `<button type="button" data-stab="${id}" aria-current="${tab === id ? 'page' : 'false'}">${icon(glyph, 15)}<span>${label}</span></button>`).join('')}
        </nav>
        <div class="set-brand">${icon('brand', 18)}<span>omp-bot</span></div>
      </aside>
      <div class="set-main">
        <button type="button" class="set-close" id="modalCloseBtn" aria-label="关闭设置" title="关闭 (Esc)">${icon('close', 18)}</button>
        <div id="settingsBody" style="height:100%"></div>
      </div>
    </div>`;
    dialog.showModal();
    $('settingsShell').focus({ preventScroll: true });
    $('modalCloseBtn').onclick = () => closeModal();
    dialog.querySelectorAll('[data-stab]').forEach(btn => {
      btn.onclick = () => openSettings(btn.dataset.stab);
    });
    const body = $('settingsBody');
    if (tab === 'usage') {
      activeStats = window.mountUsageStats(body, opts);
    } else {
      const pageMeta = SETTINGS_PAGES.find(([id]) => id === tab);
      renderSettingsOther(body, pageMeta ? pageMeta[1] : '常规');
    }
    updateSwitcher();
  }

  function closeModal() {
    unmountModal();
    mode = 'workbench';
    updateSwitcher();
  }

  document.querySelectorAll('[data-icon]').forEach(el => {
    const size = Number(el.dataset.size || 16);
    el.innerHTML = icon(el.dataset.icon, size);
  });
  $('sbTodayTokens').textContent = dataApi.formatCompact(dataApi.today.totalTokens);

  $('themeBtn').onclick = () => applyTheme(theme === 'dark' ? 'light' : 'dark');
  $('collapseBtn').onclick = () => { $('sidebar').hidden = !$('sidebar').hidden; };
  $('sbUsageBtn').onclick = () => openSettings('usage');
  $('sbQuotaBtn').onclick = () => openSettings('usage', { initialTab: 'quotas' });
  $('stageOpenStatsBtn').onclick = () => openSettings('usage');
  $('sidebarSettingsBtn').onclick = () => openSettings('usage');

  document.querySelectorAll('[data-proto-mode]').forEach(btn => {
    btn.onclick = () => {
      const target = btn.dataset.protoMode;
      if (target === 'settings') openSettings('usage');
      else if (target === 'wrapped') openSettings('usage', { initialSubview: 'wrapped' });
      else if (target === 'empty') openSettings('usage', { viewState: 'empty' });
      else closeModal();
    };
  });

  dialog.addEventListener('cancel', event => { event.preventDefault(); closeModal(); });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) closeModal();
  });
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key === ',') {
      event.preventDefault();
      openSettings('usage');
    }
  });

  const params = new URLSearchParams(location.search);
  applyTheme(params.get('theme') === 'light' ? 'light' : 'dark');
  const initialMode = params.get('mode') || 'settings';
  const initialTab = params.get('tab') || 'models';
  if (initialMode === 'wrapped') openSettings('usage', { initialSubview: 'wrapped' });
  else if (initialMode === 'empty') openSettings('usage', { viewState: 'empty' });
  else if (initialMode === 'workbench') closeModal();
  else openSettings('usage', { initialTab });

  if (params.get('scroll') === 'bottom') {
    const scroller = dialog.querySelector('.us-scroll');
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }
})();
