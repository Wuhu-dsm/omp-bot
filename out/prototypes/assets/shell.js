/* M2 交互稿共用窗口与输入栏。 */
(function () {
  const ICONS = {
    'sidebar-open': '<path d="M5.7 3.75h12.6q2.7 0 2.7 2.7v11.1q0 2.7-2.7 2.7H5.7q-2.7 0-2.7-2.7V6.45q0-2.7 2.7-2.7M9 4v16M7 4v16M5 5v14"/>',
    'search': '<path d="M17.6 10.8a6.8 6.8 0 1 1-13.6 0 6.8 6.8 0 0 1 13.6 0M16 16l5 5"/>',
    'plus': '<path d="M4 12h16M12 4v16"/>',
    'mic': '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4"/>',
    'wave': '<path d="M3 11v2m4-6v10m5-15v20m5-15v10m4-6v2"/>',
    'brain': '<path d="M12 6a3.5 3.5 0 0 0-7-1 4 4 0 0 0-2 6.8A4 4 0 0 0 5 19a3.6 3.6 0 0 0 7-.8V6a3.5 3.5 0 0 1 7-1 4 4 0 0 1 2 6.8 4 4 0 0 1-2 7.2 3.6 3.6 0 0 1-7-.8M5 5l1 2M3 12l2-1m0 8 1-3M19 5l-1 2m3 5-2-1m0 8-1-3M12 9l-3-1m3 6 3-2"/>',
    'chart': '<path d="M3 3v18h18M6 15l5-6 4 3 6-8"/><circle cx="11" cy="9" r="1"/><circle cx="15" cy="12" r="1"/>',
    'group': '<circle cx="9" cy="7" r="3.5"/><path d="M2 20v-1a6 5 0 0 1 6-5h2a6 5 0 0 1 6 5v1M16 4a3.5 3.5 0 0 1 0 7m2 3a5 5 0 0 1 4 5v1"/>',
    'bolt': '<path d="M14 2 4 14h7l-1 8 10-12h-7z"/>',
    'gauge': '<path d="M6 20a10 10 0 1 1 12 0M12 13l5-5"/><circle cx="12" cy="13" r="1.5"/>',
    'cycle': '<path d="M12 12C9 7 7 6 5.5 6a5.5 5.5 0 0 0 0 11C10 17 14 6 18.5 6a5.5 5.5 0 0 1 0 11c-2.5 0-4-2-6.5-5"/>',
    'flame': '<path d="M11 2c6 5 3 8 5 10 1-1 2-2 2-4 5 7 2 14-6 14-6 0-10-6-6-13 0 3 1 4 2 4 3-3 4-6 3-11Z"/>',
    'tree': '<circle cx="6" cy="5" r="2.5"/><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="5" r="2.5"/><path d="M6 8v8m12-8c0 6-12 2-12 8"/>',
    'folder': '<path d="M3 5Q3 3 5 3h5l3 3h7q2 0 2 2v11q0 2-2 2H5q-2 0-2-2z"/>',
    'folder-plus': '<path d="M3 5Q3 3 5 3h5l3 3h7q2 0 2 2v11q0 2-2 2H5q-2 0-2-2zM12 10v7m-3.5-3.5h7"/>',
    'chevron-down': '<path d="M6 9l6 6 6-6"/>',
    'chevron-up': '<path d="M6 15l6-6 6 6"/>',
    'chevron-right': '<path d="M9 6l6 6-6 6"/>',
    'chevron-left': '<path d="M15 6l-6 6 6 6"/>',
    'layers': '<path d="M2.7 8 12 2.7 21.3 8 12 13.3zM2.7 12l9.3 5.3 9.3-5.3M2.7 16l9.3 5.3 9.3-5.3"/>',
    'agents': '<path d="M12 2.7v4H6.7v2.6H4v8h2.7V20h10.6v-2.7H20v-8h-2.7V6.7H12M1 12v2.7M23 12v2.7M9.3 12v2.7M14.7 12v2.7"/>',
    'overview': '<path d="M6 3h12q2 0 2 2v14q0 2-2 2H6q-2 0-2-2V5q0-2 2-2M8 8h8M8 12h8M8 16h5"/>',
    'drawer': '<path d="M5.7 3.75h12.6q2.7 0 2.7 2.7v11.1q0 2.7-2.7 2.7H5.7q-2.7 0-2.7-2.7V6.45q0-2.7 2.7-2.7M14.25 3.75v16.5"/>',
    'mountain': '<path d="M8 3 2 21h20L16 8l-4 5-4-10z"/>',
    'sun': '<path d="M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0M12 2v2.5M12 19.5V22M2 12h2.5m15 0H22M5 5l1.7 1.7M17.3 17.3 19 19M19 5l-1.7 1.7M6.7 17.3 5 19"/>',
    'moon': '<path d="M19.2 14.85A8.1 8.1 0 0 1 9.15 4.8a8.25 8.25 0 1 0 10.05 10.05Z"/>',
    'minimize': '<path d="M3 12h18"/>',
    'maximize': '<path d="M5 3.6h14q1.4 0 1.4 1.4v14q0 1.4-1.4 1.4H5q-1.4 0-1.4-1.4V5q0-1.4 1.4-1.4"/>',
    'close': '<path d="M4.4 4.4l15.2 15.2m0-15.2L4.4 19.6"/>',
    'settings': '<path d="M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M12 2v2.5M12 19.5V22M2 12h2.5m15 0H22M5 5l1.7 1.7M17.3 17.3 19 19M19 5l-1.7 1.7M6.7 17.3 5 19"/>',
    'memory': '<path d="M3 4h18q1 0 1 1v10h-2v4H4v-4H2V5q0-1 1-1M6 8v3M10 8v3M14 8v3M18 8v3M4 15h16M8 15v4M12 15v4M16 15v4"/>',
    'warning': '<path d="M12 3L2 21h20zM12 9v5m0 3v.3"/>',
    'box': '<path d="M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10"/>',
    'shield-check': '<path d="M12 2Q8 5 4 5v7q0 6 8 10 8-4 8-10V5q-4 0-8-3M8.5 12l2.5 2.5 5-5"/>',
    'arrow-up': '<path d="M12 20V4m-8 8 8-8 8 8"/>',
    'arrow-right': '<path d="M4 12h16m-7-7 7 7-7 7"/>',
    'copy': '<path d="M10 8h10q2 0 2 2v10q0 2-2 2H10q-2 0-2-2V10q0-2 2-2M4 16q-2 0-2-2V4q0-2 2-2h10q2 0 2 2"/>',
    'thumb-up': '<path d="M7 10 11 2q4-1 3 7h5q3 0 2.5 3l-1.4 7q-.4 2-2.6 2H7zM7 10H3v11h4"/>',
    'thumb-down': '<path d="M7 14l4 8q4 1 3-7h5q3 0 2.5-3l-1.4-7q-.4-2-2.6-2H7zM7 14H3V3h4"/>',
    'branch': '<path d="M7 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0M23 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0M15 19a3 3 0 1 1-6 0 3 3 0 0 1 6 0M4 8q0 4 8 4t8-4M12 12v4"/>',
    'pencil': '<path d="M14 5l5 5M4 15L16.5 2.5a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3L9 20l-7 2z"/>',
    'trash': '<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>',
    'file-text': '<path d="M5 2h10l5 5v15H5zM14 2v6h6m-12 3h9m-9 4h9m-9 4h6"/>',
    'paperclip': '<path d="m21 11-9 9a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9.3 9.3a2 2 0 0 1-2.8-2.8L15 6"/>',
    'lock': '<path d="M6 10h12q2 0 2 2v8q0 2-2 2H6q-2 0-2-2v-8q0-2 2-2M7 10V7a5 5 0 0 1 10 0v3M12 15v2"/>',
    'globe': '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    'git-branch': '<path d="M7 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0M23 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0M15 19a3 3 0 1 1-6 0 3 3 0 0 1 6 0M4 8q0 4 8 4t8-4M12 12v4"/>',
    'terminal': '<path d="M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2M7 8l4 4-4 4m6 0h4"/>',
    'clock': '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    'image': '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m21 16-5-5-6 6-2-2-5 5"/>',
    'eye': '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    'refresh': '<path d="M20 6v5h-5M4 18v-5h5M5.5 9A7.5 7.5 0 0 1 18.5 6.8L20 11M18.5 15A7.5 7.5 0 0 1 5.5 17.2L4 13"/>',
    'external': '<path d="M14 4h6v6M20 4l-9 9M10 6H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/>',
    'send': '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z"/>',
    'stop': '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    'spark': '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z"/>',
    'check': '<path d="M4 12l5 5L20 6"/>',
    'cpu': '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4M18 9h4m-4 6h4"/>',
    'chat': '<path d="M4 5h16q2 0 2 2v9q0 2-2 2H9l-5 4v-4H4q-2 0-2-2V7q0-2 2-2Z"/>',
    'link': '<path d="M10 14a4 4 0 0 1 0-5.6l3-3a4 4 0 0 1 5.6 5.6l-1.5 1.5M14 10a4 4 0 0 1 0 5.6l-3 3a4 4 0 0 1-5.6-5.6L7 12.5"/>',
    'host': '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
    'code': '<path d="m8 6-6 6 6 6m8-12 6 6-6 6"/>',
    'home': '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-7h-6v7H4a1 1 0 0 1-1-1Z"/>',
    'expand': '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
  };

  function svg(name, cls = 'svg-ic') {
    const body = ICONS[name] || ICONS['file-text'];
    return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  }

  function piLogo() {
    return `<svg width="18" height="18" viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="ompPiG" x1="0%" y1="0%" x2="100%" y2="100%"><stop stop-color="#ff4fa3"/><stop offset="50%" stop-color="#b25cff"/><stop offset="100%" stop-color="#1ae8f6"/></linearGradient></defs><path fill="url(#ompPiG)" d="M9 13h46v9h-9v33h-9V22h-9v16h-9V22H9zM19 39h9v3h-9zM19 43h9v2.5h-9z"/></svg>`;
  }

  function contextRing(pct = 24) {
    const r = 7;
    const c = 2 * Math.PI * r;
    const off = c * (1 - pct / 100);
    return `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="${r}" fill="none" stroke="var(--groove)" stroke-width="2"/><circle cx="9" cy="9" r="${r}" fill="none" stroke="var(--cyan)" stroke-width="2" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}" transform="rotate(-90 9 9)" stroke-linecap="round"/></svg>`;
  }

  function mountShell(opts) {
    const root = document.documentElement;
    const specBar = document.createElement('div');
    specBar.className = 'spec-bar';

    const variantsHtml = (opts.variants || []).map((v, i) =>
      `<button class="spec-btn" data-variant="${v.id}" aria-pressed="${i === 0}">${v.label}</button>`
    ).join('');
    const statesHtml = (opts.states || []).map((st, i) =>
      `<button class="spec-btn" data-state="${st.id}" aria-pressed="${i === 0}">${st.label}</button>`
    ).join('');

    specBar.innerHTML = `
      <span class="spec-bar-title">
        <a href="../m2/index.html">← 全部</a>
        <span>${opts.slice}</span>
      </span>
      <span class="spec-sep"></span>
      ${variantsHtml ? `<span class="spec-group"><span class="spec-label">视图</span>${variantsHtml}</span><span class="spec-sep"></span>` : ''}
      ${statesHtml ? `<span class="spec-group"><span class="spec-label">状态</span>${statesHtml}</span>` : ''}
      <span class="spec-spacer"></span>
      <span class="spec-group">
        <button class="spec-btn" id="specNarrow" aria-pressed="false">窄窗 500px</button>
        <button class="spec-btn" id="specTheme" aria-pressed="false">浅色</button>
        <button class="spec-btn" id="specMotion" aria-pressed="false">减少动效</button>
      </span>
    `;

    const win = document.createElement('div');
    win.className = 'app-window';
    win.innerHTML = `
      <div class="prism-beam"></div>
      <div class="scenery-bg"></div>
      <div class="scenery-scrim"></div>
      <header class="titlebar">
        <div class="tb-left">
          <button class="tb-icon-btn" title="返回欢迎页">${piLogo()}</button>
          <button class="tb-icon-btn" title="收起左侧栏">${svg('sidebar-open', 'svg-ic')}</button>
          <button class="tb-icon-btn" title="全局搜索">${svg('search', 'svg-ic-sm')}</button>
        </div>
        <div class="tb-crumb">
          <span class="tb-crumb-proj">omp-bot</span>
          <span class="tb-crumb-sep">/</span>
          <span class="tb-crumb-title">${opts.title}</span>
        </div>
        <div class="tb-right">
          <button class="tb-icon-btn tb-tool-extra" title="会话分支">${svg('layers', 'svg-ic')}</button>
          <button class="tb-icon-btn tb-tool-extra" title="代理中心">${svg('agents', 'svg-ic')}</button>
          <button class="tb-icon-btn" title="概览">${svg('overview', 'svg-ic')}</button>
          <button class="tb-icon-btn ${opts.drawerOpen ? 'is-active' : ''}" id="tbDrawerBtn" title="右侧抽屉">${svg('drawer', 'svg-ic')}</button>
          <button class="tb-icon-btn tb-tool-extra" title="背景">${svg('mountain', 'svg-ic')}</button>
          <button class="tb-icon-btn" id="tbThemeBtn" title="切换主题">${svg('sun', 'svg-ic')}</button>
          <button class="tb-win-btn" title="最小化">${svg('minimize', 'svg-ic-sm')}</button>
          <button class="tb-win-btn" title="最大化">${svg('maximize', 'svg-ic-sm')}</button>
          <button class="tb-win-btn close" title="关闭">${svg('close', 'svg-ic-sm')}</button>
        </div>
      </header>
      <div class="app-shell">
        <aside class="sidebar">
          <div class="sb-tools">
            <button class="sb-new">${svg('plus', 'svg-ic-sm')}<span>新建会话</span></button>
          </div>
          <div class="sb-scroll">
            <div class="sb-sec-head"><span>项目</span>${svg('folder-plus', 'svg-ic-sm')}</div>
            <div class="sb-proj">${svg('folder', 'svg-ic-sm')}<span>omp-bot</span></div>
            <div class="sb-row is-active">
              <span class="sb-dot"></span>
              <span class="sb-row-text">${opts.sessionTitle || opts.title}</span>
              <span class="sb-row-time">刚刚</span>
            </div>
            <div class="sb-row">
              <span style="width:6px;flex:none"></span>
              <span class="sb-row-text">收口 M2.1 编辑器与快捷键</span>
              <span class="sb-row-time">18m</span>
            </div>
            <div class="sb-sec-head" style="margin-top:8px"><span>会话</span>${svg('plus', 'svg-ic-sm')}</div>
            <div class="sb-row">
              <span style="width:6px;flex:none"></span>
              <span class="sb-row-text">核对 19.8.6 子模块锁</span>
              <span class="sb-row-time">2h</span>
            </div>
          </div>
          <div class="sb-foot">
            <button class="sb-foot-btn">${svg('folder-plus', 'svg-ic-sm')}<span>添加工作区</span></button>
            <button class="sb-foot-btn">${svg('settings', 'svg-ic-sm')}<span>设置</span></button>
          </div>
        </aside>
        <div class="stage-wrap" id="stageWrap">
          <main class="stage" id="stage">
            <div class="transcript" id="transcript">
              <div class="transcript-inner" id="transcriptInner"></div>
            </div>
            <div class="composer-dock" id="composerDock">
              <div id="dockAbove"></div>
              <div class="cp-edge" id="cpEdge">
                <div class="cp-editor" id="cpEditor">
                  <div id="composerTop"></div>
                  <div class="cp-textarea-wrap" id="composerField">
                    <textarea class="cp-textarea" id="chatInput" rows="1" placeholder="${opts.placeholder || '描述你的任务...'}"></textarea>
                  </div>
                  <div class="cp-bar">
                    <button class="cp-attach" title="添加附件">${svg('plus', 'svg-ic-lg')}</button>
                    <button class="cp-pill permission" title="审批模式">
                      ${svg('shield-check', 'svg-ic-sm')}
                      <span class="cp-perm-label">完全访问</span>
                    </button>
                    <div class="cp-space"></div>
                    <button class="cp-pill model-trigger" title="选择模型" aria-expanded="false">
                      <span class="label-ink">DeepSeek V4 Flash</span>
                      <span class="level-name">高</span>
                    </button>
                    <button class="cp-attach dictate" title="语音输入">${svg('mic', 'svg-ic-lg')}</button>
                    <button class="cp-send" id="sendBtn" title="发送">${svg('arrow-up', 'svg-ic')}</button>
                  </div>
                </div>
              </div>
            </div>
            <div class="toast-msg" id="toastMsg"></div>
          </main>
          <div id="drawerSlot" style="display:contents"></div>
        </div>
      </div>
      <footer class="statusbar" id="statusbar">
        <button class="st-item">${svg('memory', 'svg-ic-sm')}<span>内存</span><strong>38.2%</strong></button>
        <span class="st-div"></span>
        <button class="st-item"><span>使用量</span>${svg('warning', 'svg-ic-sm')}</button>
        <span class="st-div"></span>
        <button class="st-item"><span class="st-dot"></span><span>今日</span><strong>12.4k</strong></button>
        <div id="statusExtras" style="display:contents"></div>
        <button class="cp-ring" title="上下文用量 24%">${contextRing(24)}</button>
      </footer>
    `;

    const note = document.createElement('div');
    note.className = 'spec-note';
    note.innerHTML = `<span>${opts.specRef || ''}</span><span>${opts.hint || ''}</span>`;

    document.body.prepend(note);
    document.body.prepend(win);
    document.body.prepend(specBar);

    let toastTimer = 0;
    function toast(text) {
      const el = document.getElementById('toastMsg');
      el.textContent = text;
      el.classList.add('is-open');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.remove('is-open'), 1800);
    }

    function syncThemeBtn() {
      const light = root.dataset.theme === 'light';
      specBar.querySelector('#specTheme').setAttribute('aria-pressed', String(light));
      specBar.querySelector('#specTheme').textContent = light ? '深色' : '浅色';
      win.querySelector('#tbThemeBtn').innerHTML = svg(light ? 'moon' : 'sun', 'svg-ic');
    }

    function toggleTheme() {
      root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light';
      syncThemeBtn();
    }
    syncThemeBtn();
    specBar.querySelector('#specTheme').addEventListener('click', toggleTheme);
    win.querySelector('#tbThemeBtn').addEventListener('click', toggleTheme);

    specBar.querySelector('#specNarrow').addEventListener('click', (e) => {
      const on = root.dataset.narrow !== 'true';
      root.dataset.narrow = on ? 'true' : '';
      e.currentTarget.setAttribute('aria-pressed', String(on));
      opts.onResize?.(on);
    });
    specBar.querySelector('#specMotion').addEventListener('click', (e) => {
      const on = root.dataset.motion !== 'reduced';
      root.dataset.motion = on ? 'reduced' : '';
      e.currentTarget.setAttribute('aria-pressed', String(on));
    });

    specBar.querySelectorAll('[data-variant]').forEach((btn) => {
      btn.addEventListener('click', () => {
        specBar.querySelectorAll('[data-variant]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
        opts.onVariant?.(btn.dataset.variant);
      });
    });
    specBar.querySelectorAll('[data-state]').forEach((btn) => {
      btn.addEventListener('click', () => {
        specBar.querySelectorAll('[data-state]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
        opts.onState?.(btn.dataset.state);
      });
    });

    const editor = win.querySelector('#chatInput');
    const edge = win.querySelector('#cpEdge');
    const models = mountModels(edge, editor, opts.slice === 'M2.2' ? 'gpt-6.3-astra' : 'deepseek-v4-flash');
    const permission = edge.querySelector('.permission');
    permission.onclick = () => {
      if (editor.disabled) return;
      const label = permission.querySelector('.cp-perm-label');
      const ask = permission.classList.toggle('ask');
      label.textContent = ask ? '请求批准' : '完全访问';
      permission.title = `审批模式 · ${label.textContent}`;
    };
    edge.querySelector('.dictate').onclick = () => {
      if (!editor.disabled) toast('语音输入预览，不会打开麦克风');
    };
    return {
      models,
      svg,
      toast,
      root,
      transcript: document.getElementById('transcript'),
      transcriptInner: document.getElementById('transcriptInner'),
      dockAbove: document.getElementById('dockAbove'),
      composerTop: document.getElementById('composerTop'),
      composerField: document.getElementById('composerField'),
      cpEdge: document.getElementById('cpEdge'),
      cpEditor: document.getElementById('cpEditor'),
      chatInput: document.getElementById('chatInput'),
      sendBtn: document.getElementById('sendBtn'),
      drawerSlot: document.getElementById('drawerSlot'),
      statusbar: document.getElementById('statusbar'),
      statusExtras: document.getElementById('statusExtras'),
      stage: document.getElementById('stage'),
      tbDrawerBtn: document.getElementById('tbDrawerBtn'),
    };
  }

  window.OmpShell = { mount: mountShell, svg, icons: ICONS };
})();
