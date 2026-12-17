(() => {
  const cwd = '~/worktrees/omp-bot/determine_next_steps';
  let nextLocalId = 3;

  const state = {
    theme: 'dark',
    narrow: false,
    drawerOpen: true,
    overviewOpen: false,
    expanded: false,
    activeTabId: 'local-1',
    ptyStatus: 'running', // 'running' | 'done' | 'aborted'
    ptyChoice: 0,
    serviceStatus: 'running', // 'running' | 'stopped'
    pendingStopService: false,
    tabs: [
      {
        id: 'local-1',
        kind: 'local',
        title: 'zsh',
        lines: [
          { type: 'prompt', cmd: 'ls' },
          { type: 'plain', text: 'AGENTS.md          packages' },
          { type: 'plain', text: 'apps               patches' },
          { type: 'plain', text: 'bun.lock           prototypes' },
          { type: 'plain', text: 'docs               scripts' },
          { type: 'plain', text: 'package.json       tsconfig.base.json' },
          { type: 'prompt', cmd: 'git status -sb' },
          { type: 'ok', text: '## determine_next_steps' },
        ],
      },
      {
        id: 'local-2',
        kind: 'local',
        title: 'zsh 2',
        lines: [
          { type: 'prompt', cmd: 'bun run arch:guard' },
          { type: 'ok', text: '✓ arch:guard 通过：481 个文件，0 违规' },
        ],
      },
      {
        id: 'pty-1',
        kind: 'pty',
        title: 'gh auth login',
        cmd: 'gh auth login --web',
      },
      {
        id: 'svc-1',
        kind: 'service',
        title: '本地开发服务 (5173)',
        cmd: 'bun run dev --port 5173 --host 127.0.0.1',
        logs: [
          'VITE v8.4.4  ready in 312 ms',
          '➜  Local:   http://127.0.0.1:5173/',
          '➜  Network: use --host to expose',
          '[01:16:08] hmr update /src/renderer/overview/index.tsx',
          '[01:16:14] ready · 监听文件变更中…',
        ],
      },
    ],
  };

  const el = {
    workspace: document.getElementById('workspace'),
    mainPane: document.getElementById('mainPane'),
    overviewCol: document.getElementById('overviewCol'),
    overviewToggleBtn: document.getElementById('overviewToggleBtn'),
    termDrawer: document.getElementById('termDrawer'),
    termTabs: document.getElementById('termTabs'),
    termSubbar: document.getElementById('termSubbar'),
    svcCmdbar: document.getElementById('svcCmdbar'),
    termScreen: document.getElementById('termScreen'),
    termSimbar: document.getElementById('termSimbar'),
    ovTermCount: document.getElementById('ovTermCount'),
    ovSvcCount: document.getElementById('ovSvcCount'),
    ovServiceList: document.getElementById('ovServiceList'),
    statusSummary: document.getElementById('statusSummary'),
    statusToast: document.getElementById('statusToast'),
    ptyRowStatus: document.getElementById('ptyRowStatus'),
    svcRowStatus: document.getElementById('svcRowStatus'),
    stopModal: document.getElementById('stopModal'),
    themeBtn: document.getElementById('themeBtn'),
    narrowBtn: document.getElementById('narrowBtn'),
  };

  function toast(text) {
    el.statusToast.textContent = text;
  }

  function localTabs() {
    return state.tabs.filter(t => t.kind === 'local');
  }

  function createLocalTab(sourceLabel) {
    const id = `local-${nextLocalId}`;
    const title = `zsh ${nextLocalId}`;
    nextLocalId += 1;
    state.tabs.push({
      id,
      kind: 'local',
      title,
      lines: [
        { type: 'dim', text: `# 已在 ${cwd} 启动新本机终端（0 Worker · 关闭标签即清理）` },
      ],
    });
    state.activeTabId = id;
    state.drawerOpen = true;
    state.overviewOpen = false;
    toast(`${sourceLabel}：已新建「${title}」（当前共 ${localTabs().length} 个本机终端）`);
    render();
  }

  function openServiceTab() {
    let tab = state.tabs.find(t => t.id === 'svc-1');
    if (!tab) {
      tab = {
        id: 'svc-1',
        kind: 'service',
        title: '本地开发服务 (5173)',
        cmd: 'bun run dev --port 5173 --host 127.0.0.1',
        logs: [
          'VITE v8.4.4  ready in 312 ms',
          '➜  Local:   http://127.0.0.1:5173/',
          '[01:16:14] ready · 监听文件变更中…',
        ],
      };
      state.tabs.push(tab);
    }
    state.activeTabId = tab.id;
    state.drawerOpen = true;
    state.overviewOpen = false;
    render();
  }

  function closeTab(id) {
    const idx = state.tabs.findIndex(t => t.id === id);
    if (idx < 0) return;
    const removed = state.tabs[idx];
    if (removed.kind === 'pty' && state.ptyStatus === 'running') return;
    state.tabs.splice(idx, 1);
    if (removed.kind === 'local') {
      toast(`已关闭「${removed.title}」并清理对应本机 Shell 进程树`);
    } else if (removed.kind === 'service') {
      toast('已关闭服务日志视图，后台服务仍在运行');
    }
    if (!state.tabs.length) {
      state.drawerOpen = false;
      state.overviewOpen = true;
    } else if (state.activeTabId === id) {
      state.activeTabId = state.tabs[Math.max(0, idx - 1)].id;
    }
    render();
  }

  function renderOverview() {
    el.ovTermCount.textContent = String(localTabs().length);
    el.ovSvcCount.textContent = state.serviceStatus === 'running' ? '1' : '0';
    el.ovServiceList.innerHTML = '';
    if (state.serviceStatus === 'stopped') {
      const empty = document.createElement('div');
      empty.style.cssText = 'padding:6px 6px;font-size:12px;color:var(--ink-muted)';
      empty.textContent = '当前没有运行中的后台服务';
      el.ovServiceList.appendChild(empty);
      return;
    }
    const row = document.createElement('div');
    row.className = 'ov-service-row';
    row.innerHTML = `
      <button type="button" class="ov-service-open" title="查看只读实时输出">
        <span style="font-family:var(--font-mono);color:var(--ink-secondary)">&gt;_</span>
        <span>本地开发服务 (5173)</span>
      </button>
      <button type="button" class="ov-stop-btn" title="停止此后台服务" aria-label="停止后台服务">
        <svg viewBox="0 0 18 18" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.45">
          <circle cx="9" cy="9" r="6.5" />
          <rect x="6.6" y="6.6" width="4.8" height="4.8" rx="0.8" fill="currentColor" stroke="none" />
        </svg>
      </button>`;
    row.querySelector('.ov-service-open').addEventListener('click', openServiceTab);
    row.querySelector('.ov-stop-btn').addEventListener('click', () => {
      state.pendingStopService = true;
      render();
    });
    el.ovServiceList.appendChild(row);
  }

  function renderTabs() {
    el.termTabs.innerHTML = '';
    for (const tab of state.tabs) {
      const active = tab.id === state.activeTabId;
      const node = document.createElement('div');
      node.className = `term-tab${active ? ' is-active' : ''}`;
      node.setAttribute('role', 'tab');
      node.setAttribute('aria-selected', String(active));
      node.tabIndex = 0;

      const kindBadge = tab.kind === 'pty'
        ? '<span class="term-tab-kind">代理</span>'
        : tab.kind === 'service'
          ? '<span class="term-tab-kind is-service">只读</span>'
          : '';
      const closable = tab.kind !== 'pty' || state.ptyStatus !== 'running';
      node.innerHTML = `
        <span style="font-family:var(--font-mono);font-size:11px;opacity:.78">&gt;_</span>
        <span class="term-tab-label">${tab.title}</span>
        ${kindBadge}
        ${closable ? '<button type="button" class="term-tab-close" aria-label="关闭标签">×</button>' : ''}`;
      node.addEventListener('click', (e) => {
        if (e.target.closest('.term-tab-close')) {
          closeTab(tab.id);
          return;
        }
        state.activeTabId = tab.id;
        render();
      });
      el.termTabs.appendChild(node);
      if (active) node.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    }
  }

  function renderActiveTab() {
    const tab = state.tabs.find(t => t.id === state.activeTabId) ?? state.tabs[0];
    if (!tab) return;
    state.activeTabId = tab.id;

    if (tab.kind === 'local') {
      el.termSubbar.innerHTML = `
        <div class="term-sub-left">
          <span class="term-sub-title">${tab.title}</span>
          <span class="term-sub-path">${cwd}</span>
        </div>
        <span class="term-ro-badge">本机交互 · 关标签即清理</span>`;
      el.svcCmdbar.hidden = true;

      const linesHtml = tab.lines.map((line) => {
        if (line.type === 'prompt') {
          return `<div class="term-line"><span class="t-user">mac@omp-bot</span> <span class="t-path">determine_next_steps</span> % ${line.cmd}</div>`;
        }
        const cls = line.type === 'ok' ? 't-ok' : line.type === 'dim' ? 't-dim' : '';
        return `<div class="term-line ${cls}">${line.text}</div>`;
      }).join('');
      el.termScreen.innerHTML = `${linesHtml}<div class="term-line"><span class="t-user">mac@omp-bot</span> <span class="t-path">determine_next_steps</span> % <span class="t-cursor"></span></div>`;

      el.termSimbar.innerHTML = `
        <input type="text" class="term-sim-input" id="localCmdInput" placeholder="输入模拟命令回车（如 git branch / pwd / clear）…" />
        <button type="button" class="key-chip" id="localRunBtn">运行</button>`;
      const input = document.getElementById('localCmdInput');
      const run = () => {
        const val = input.value.trim();
        if (!val) return;
        if (val === 'clear') {
          tab.lines = [];
        } else {
          tab.lines.push({ type: 'prompt', cmd: val });
          if (val === 'pwd') tab.lines.push({ type: 'plain', text: `/Users/mac/worktrees/omp-bot/determine_next_steps` });
          else if (val.startsWith('git')) tab.lines.push({ type: 'ok', text: '* determine_next_steps' });
          else tab.lines.push({ type: 'dim', text: `[模拟输出] 已执行：${val}` });
        }
        render();
      };
      document.getElementById('localRunBtn').addEventListener('click', run);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
      return;
    }

    if (tab.kind === 'pty') {
      const running = state.ptyStatus === 'running';
      const badge = state.ptyStatus === 'running' ? '等待键盘交互' : state.ptyStatus === 'done' ? '已完成 · 结果已回传模型' : '已中止 · 未打断本轮';
      el.termSubbar.innerHTML = `
        <div class="term-sub-left">
          <span class="term-sub-title">代理交互终端</span>
          <span class="term-ro-badge">${badge}</span>
        </div>
        ${running ? '<button type="button" class="term-danger-btn" id="killPtyBtn">■ 终止命令</button>' : ''}`;
      el.svcCmdbar.hidden = false;
      el.svcCmdbar.innerHTML = `<code>gh auth login <span class="tok-flag">--web</span></code><span class="t-dim" style="font-family:var(--font-sans);font-size:11.5px">收起抽屉仅后台保活</span>`;

      const choices = ['GitHub.com', 'GitHub Enterprise Server'];
      const listHtml = choices.map((c, idx) =>
        `<div class="term-line">${idx === state.ptyChoice ? '<span class="t-path">❯ ' + c + '</span>' : '  ' + c}</div>`
      ).join('');
      const body = state.ptyStatus === 'running'
        ? `<div class="term-line"><span class="t-ok">?</span> What account do you want to log into? <span class="t-dim">[Use arrows to move, type to filter]</span></div>${listHtml}<div class="term-line" style="margin-top:8px"><span class="t-dim">等待按键输入…</span> <span class="t-cursor"></span></div>`
        : state.ptyStatus === 'done'
          ? `<div class="term-line"><span class="t-ok">✓</span> Logged in as <strong>Wuhu-dsm</strong> (${choices[state.ptyChoice]})</div><div class="term-line t-dim">[进程退出码 0 · 脱敏结果已回传 Agent 继续本轮任务]</div>`
          : `<div class="term-line t-err">^C [aborted] 用户在终端抽屉终止了当前交互命令</div><div class="term-line t-dim">[已仅向模型返回该工具中止错误，整轮对话保持继续]</div>`;
      el.termScreen.innerHTML = body;

      el.termSimbar.innerHTML = running
        ? `<span class="t-dim">模拟终端按键：</span>
           <button type="button" class="key-chip" id="kToggle">↑ / ↓ 切换</button>
           <button type="button" class="key-chip" id="kEnter">Enter 确认</button>
           <button type="button" class="key-chip" id="kCtrlC">Ctrl+C</button>`
        : `<button type="button" class="key-chip" id="kReplay">重置交互演示</button>`;

      document.getElementById('killPtyBtn')?.addEventListener('click', () => {
        state.ptyStatus = 'aborted';
        toast('已仅终止该交互命令并回传工具错误，整轮对话不受影响');
        render();
      });
      document.getElementById('kToggle')?.addEventListener('click', () => {
        state.ptyChoice = state.ptyChoice === 0 ? 1 : 0;
        render();
      });
      document.getElementById('kEnter')?.addEventListener('click', () => {
        state.ptyStatus = 'done';
        toast('交互命令完成，脱敏结果已回传模型');
        render();
      });
      document.getElementById('kCtrlC')?.addEventListener('click', () => {
        state.ptyStatus = 'aborted';
        render();
      });
      document.getElementById('kReplay')?.addEventListener('click', () => {
        state.ptyStatus = 'running';
        render();
      });
      return;
    }

    // service read-only tab
    const running = state.serviceStatus === 'running';
    el.termSubbar.innerHTML = `
      <div class="term-sub-left">
        <span class="term-sub-title">后台服务输出</span>
        <span class="term-ro-badge">${running ? '只读 · 退出应用时自动停止' : '已停止'}</span>
      </div>
      ${running ? '<button type="button" class="term-danger-btn" id="stopSvcFromTab">■ 停止服务</button>' : ''}`;
    el.svcCmdbar.hidden = false;
    el.svcCmdbar.innerHTML = `<code>bun run dev <span class="tok-flag">--port</span> <span class="tok-num">5173</span> <span class="tok-flag">--host</span> <span class="tok-num">127.0.0.1</span></code><button type="button" class="copy-btn" id="copySvcCmd">复制命令</button>`;

    const logs = [...tab.logs];
    if (!running) logs.push('[进程已停止 · 退出码 0]');
    el.termScreen.innerHTML = logs.map((line, i) =>
      `<div class="svc-log-row"><span class="svc-ln">${i + 1}</span><span class="term-line ${line.includes('Local:') ? 't-ok' : line.includes('已停止') ? 't-dim' : ''}">${line}</span></div>`
    ).join('');

    el.termSimbar.innerHTML = `<span class="t-dim">只读模式：不可键入输入；关闭此标签仅关闭查看，不停止后台服务。</span>`;
    document.getElementById('stopSvcFromTab')?.addEventListener('click', () => {
      state.pendingStopService = true;
      render();
    });
    document.getElementById('copySvcCmd')?.addEventListener('click', () => {
      toast('已复制脱敏启动命令');
    });
  }

  function render() {
    document.documentElement.dataset.theme = state.theme;
    el.themeBtn.textContent = state.theme === 'dark' ? '浅色' : '深色';
    el.narrowBtn.classList.toggle('is-active', state.narrow);
    el.workspace.classList.toggle('is-narrow', state.narrow);

    const showOverview = state.overviewOpen && !state.drawerOpen;
    el.overviewCol.hidden = !showOverview;
    el.mainPane.classList.toggle('with-overview', showOverview);
    el.overviewToggleBtn.classList.toggle('is-active', showOverview);

    el.termDrawer.hidden = !state.drawerOpen;
    el.termDrawer.classList.toggle('is-expanded', state.expanded);
    el.stopModal.hidden = !state.pendingStopService;

    // 同步对话流工具行状态
    el.ptyRowStatus.textContent = state.ptyStatus === 'running' ? '交互终端运行中' : state.ptyStatus === 'done' ? '交互已完成' : '已中止命令';
    el.ptyRowStatus.className = `tool-pill${state.ptyStatus === 'done' ? ' is-ok' : state.ptyStatus === 'aborted' ? ' is-aborted' : ''}`;
    el.svcRowStatus.textContent = state.serviceStatus === 'running' ? '服务运行中' : '服务已停止';
    el.svcRowStatus.className = `tool-pill${state.serviceStatus === 'running' ? ' is-ok' : ' is-aborted'}`;

    const runningPty = state.ptyStatus === 'running' ? 1 : 0;
    const runningSvc = state.serviceStatus === 'running' ? 1 : 0;
    el.statusSummary.textContent = `本机终端 ${localTabs().length} 个 · 代理 PTY ${runningPty} 个 · 后台服务 ${runningSvc} 个（退出应用时自动清理）`;

    renderOverview();
    if (state.drawerOpen) {
      renderTabs();
      renderActiveTab();
    }
  }

  function applyScene(scene) {
    document.querySelectorAll('.demo-btn').forEach(btn => btn.classList.toggle('is-active', btn.dataset.scene === scene));
    state.expanded = false;
    state.pendingStopService = false;
    if (scene === 'overview') {
      state.drawerOpen = false;
      state.overviewOpen = true;
      toast('概览常驻「终端」入口（点击一次即新建一个终端标签）与轻量「后台服务」只读/停止');
    } else if (scene === 'local') {
      state.drawerOpen = true;
      state.overviewOpen = false;
      state.activeTabId = 'local-1';
      toast('统一多标签顶栏：可点「＋」或「概览 → 终端」连开多个本机 Shell，关标签即清理');
    } else if (scene === 'pty') {
      state.ptyStatus = 'running';
      state.drawerOpen = true;
      state.overviewOpen = false;
      state.activeTabId = 'pty-1';
      toast('Agent 发起交互式 bash(pty:true) 时一律自动展开终端并切换至该标签');
    } else if (scene === 'service') {
      state.serviceStatus = 'running';
      openServiceTab();
      toast('后台服务极简交互：只读实时输出 + 一键停止（桌面退出即停，不做收编/持久化切换）');
      return;
    }
    render();
  }

  document.querySelectorAll('.demo-btn').forEach((btn) => {
    btn.addEventListener('click', () => applyScene(btn.dataset.scene));
  });
  document.getElementById('ovTerminalBtn').addEventListener('click', () => createLocalTab('概览 → 终端'));
  document.getElementById('addTermBtn').addEventListener('click', () => createLocalTab('顶栏 ＋'));
  document.getElementById('openSvcFromStream').addEventListener('click', openServiceTab);
  document.getElementById('focusPtyBtn').addEventListener('click', () => applyScene('pty'));
  document.getElementById('expandTermBtn').addEventListener('click', () => {
    state.expanded = !state.expanded;
    render();
  });
  document.getElementById('closeTermBtn').addEventListener('click', () => {
    state.drawerOpen = false;
    state.expanded = false;
    state.overviewOpen = true;
    toast('已收起终端抽屉，本机终端与运行中的代理 PTY 保持后台活跃');
    render();
  });
  el.overviewToggleBtn.addEventListener('click', () => {
    if (state.drawerOpen) {
      state.drawerOpen = false;
      state.overviewOpen = true;
    } else {
      state.overviewOpen = !state.overviewOpen;
    }
    render();
  });
  el.themeBtn.addEventListener('click', () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    render();
  });
  el.narrowBtn.addEventListener('click', () => {
    state.narrow = !state.narrow;
    render();
  });
  document.getElementById('cancelStopBtn').addEventListener('click', () => {
    state.pendingStopService = false;
    render();
  });
  document.getElementById('confirmStopBtn').addEventListener('click', () => {
    state.pendingStopService = false;
    state.serviceStatus = 'stopped';
    toast('已停止「本地开发服务 (5173)」');
    render();
  });
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === '`') {
      e.preventDefault();
      state.drawerOpen = !state.drawerOpen;
      if (state.drawerOpen && !state.tabs.length) createLocalTab('快捷键');
      else render();
    }
  });

  // 支持 URL 查询参数 ?scene=...&theme=...&narrow=1 便于无头截图自动化
  const params = new URLSearchParams(location.search);
  if (params.get('theme') === 'light') state.theme = 'light';
  if (params.get('narrow') === '1') state.narrow = true;
  applyScene(params.get('scene') || 'overview');
})();
