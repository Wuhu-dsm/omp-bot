/**
 * M2-S1 桌面工作台交互原型（仅包含 M2-S1 真实落地能力，零空壳入口）
 */
(function bootM2S1Prototype() {
  const { isMac, primaryShortcut } = window.reviewShortcuts;
  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const MODEL_GROUPS = [
    {
      provider: "Anthropic",
      models: [
        { id: "claude-opus-4-7", name: "Claude Opus 4.7", defaultLevel: 2 },
        { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", defaultLevel: 1 },
      ],
    },
    {
      provider: "Google",
      models: [
        { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite", defaultLevel: 1 },
        { id: "gemini-3.5-pro", name: "Gemini 3.5 Pro", defaultLevel: 2 },
      ],
    },
    {
      provider: "OpenAI",
      models: [{ id: "gpt-5.4", name: "GPT-5.4", defaultLevel: 1 }],
    },
  ];

  const WORKSPACES = [
    {
      id: "ws-omp",
      name: "omp-bot",
      cwd: "D:\\AI-STUDY\\omp-bot",
      collapsed: false,
      sessions: [
        {
          id: "sess-1",
          title: "排查 Windows 单文件 Worker 租约超时与同步派发",
          updated: "刚刚",
          updatedAt: "18:14",
          pinned: true,
          workerStatus: "ready",
          pid: 29412,
          used: 5102,
          model: "claude-sonnet-4-6",
          thinking: 1,

          snippet: "通过 worker-host.ts 在入口同步前缀挂载 installWorkerInbox 解决租约超时",
        },
        {
          id: "sess-2",
          title: "补齐 ColdReadService 两层目录扫描与中文检索",
          updated: "18m",
          updatedAt: "17:56",
          pinned: false,
          workerStatus: "asleep",
          pid: null,
          model: "gemini-3.5-flash-lite",
          thinking: 1,

          snippet: "严格只扫 sessions/<bucket>/*.jsonl 前 16 KiB 头部缓存，0 Worker 启动",
        },
        {
          id: "sess-4",
          title: "整理桌面端 UI 设计 Token 契约与双主题层次",
          updated: "1h",
          updatedAt: "17:02",
          pinned: false,
          workerStatus: "asleep",
          pid: null,
          model: "claude-sonnet-4-6",
          thinking: 1,

          snippet: "统一表面、文字、描边、状态灯与浮层卡片视觉规范",
        },
      ],
    },
    {
      id: "ws-pay",
      name: "payment-core",
      cwd: "D:\\Projects\\payment-core",
      collapsed: false,
      sessions: [
        {
          id: "sess-3",
          title: "支付风控网关幂等键迁移与压测验证",
          updated: "42m",
          updatedAt: "17:32",
          pinned: false,
          workerStatus: "ready",
          pid: 45832,
          model: "claude-opus-4-7",
          thinking: 2,

          snippet: "等待审批执行迁移校验脚本并输出幂等冲突报告",
        },
      ],
    },
  ];

  const preferences = window.createSettingsPreferences("omp-bot.m2-s1.prototype.v1", patch => {
    if (patch.theme) applyTheme();
    if (patch.sendKey || patch.mode) composer.refreshSendKey();
    renderStatusBar();
  }, showToast);
  const state = {
    get theme() { return preferences.prefs.theme; },
    scene: "welcome", // "welcome" | "chat"
    sidebarCollapsed: matchMedia("(max-width: 850px)").matches,
    hoveredSessionId: null,
    openMenuSessionId: null,
    activeSessionId: "sess-1",
    get sendKey() { return preferences.prefs.sendKey; },
    get runningSendMode() { return preferences.prefs.mode; },
  };

  function findSession(id) {
    for (const ws of WORKSPACES) {
      const s = ws.sessions.find((item) => item.id === id);
      if (s) return { ws, session: s };
    }
    return { ws: WORKSPACES[0], session: WORKSPACES[0].sessions[0] };
  }

  const preview = JSON.parse($("previewData").textContent);
  const catalog = preview.models ?? MODEL_GROUPS.flatMap(({ provider, models }) =>
    models.map(m => ({ ...m, provider, reasoning: true, contextWindow: 200000 })));
  const models = window.createOmpModels(catalog);
  const targets = window.createOmpTargets(WORKSPACES, preview, showToast, () => {
    renderHeader();
    const current = document.querySelector(".cp-targets");
    if (current) {
      current.outerHTML = targets.markup();
      targets.bind($("stageBody"));
      $("welcomeInput").focus();
    }
  });
  const composer = window.createOmpComposer({ state, models, targets, submit, stop });
  const conversations = window.createOmpConversations(state, WORKSPACES, window.ompDockSamples, findSession);
  const dock = window.createOmpDock({ composer, conversations, showToast, indicators, renderAll });
  const overlays = window.OmpPickers;
  const narrow = matchMedia("(max-width: 850px)");
  narrow.onchange = () => {
    state.sidebarCollapsed = narrow.matches;
    renderHeader();
  };

  function stop() {
    conversations.stop();
    dock.refresh();
    $("chatInput").focus({ preventScroll: true });
  }

  function submit(message) {
    const created = conversations.submit(message, targets);
    if (created === false) return false;
    if (created) {
      composer.inherit(created);
      renderAll();
    } else dock.refresh();
    $("chatInput").focus({ preventScroll: true });
  }

  function showToast(msg) {
    const el = document.createElement("div");
    el.className = "toast-item";
    el.textContent = msg;
    $("toastStack").appendChild(el);
    setTimeout(() => el.remove(), 2400);
  }

  const ICON_SIDEBAR_OPEN =
    '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.35"><rect x="2" y="2.5" width="12" height="11" rx="1.8"/><path d="M3.8 2.5H6.5V13.5H3.8A1.8 1.8 0 0 1 2 11.7V4.3A1.8 1.8 0 0 1 3.8 2.5Z" fill="currentColor" stroke="none"/></svg>';
  const ICON_SIDEBAR_CLOSED =
    '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.35"><rect x="2" y="2.5" width="12" height="11" rx="1.8"/><line x1="6.5" y1="2.5" x2="6.5" y2="13.5"/></svg>';
  const ICON_SUN = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"><circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1"/></svg>';
  const ICON_MOON = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M12.8 9.9A5.4 5.4 0 0 1 6.1 3.2a5.5 5.5 0 1 0 6.7 6.7Z"/></svg>';

  function applyTheme() {
    document.documentElement.dataset.theme = state.theme;
    $("themeIcon").innerHTML = state.theme === "dark" ? ICON_SUN : ICON_MOON;
    window.OmpParticles?.setMode(state.scene === "welcome" ? "hero" : "ambient");
    window.OmpParticles?.redraw?.();
  }

  function renderHeader() {
    $("sidebar").inert = state.sidebarCollapsed;
    $("m2Shell").classList.toggle("sidebar-collapsed", state.sidebarCollapsed);
    $("sidebarToggleIcon").innerHTML = state.sidebarCollapsed ? ICON_SIDEBAR_CLOSED : ICON_SIDEBAR_OPEN;
    $("sidebarToggleBtn").title = `${state.sidebarCollapsed ? "展开" : "收起"}左侧栏 (${primaryShortcut("B")})`;
    updateToggle();
    if (state.scene === "welcome") {
      const ws = targets.project;
      $("headerBreadcrumb").title = ws.cwd;
      $("headerBreadcrumb").innerHTML = `<span>${esc(ws.name)}</span><span class="m2-crumb-sep">/</span><span class="m2-crumb-title">新建会话</span>`;
    } else {
      const { ws, session } = findSession(state.activeSessionId);
      const target = session.target;
      $("headerBreadcrumb").title = target
        ? [target.host, ws.cwd, target.tree || target.branch, target.isolated && "新工作树"].filter(Boolean).join(" · ")
        : ws.cwd;
      $("headerBreadcrumb").innerHTML = `<span>${esc(ws.name)}</span><span class="m2-crumb-sep">/</span><span class="m2-crumb-title">${esc(session.title)}</span>`;
    }
  }

  const ICON_FOLDER =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M2 4.5a1.5 1.5 0 0 1 1.5-1.5h3l1.3 1.4h4.7A1.5 1.5 0 0 1 14 5.9v5.6a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z"/></svg>';
  const ICON_CLOCK =
    '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><circle cx="8" cy="8" r="5.6"/><path d="M8 4.8V8l2.2 1.4"/></svg>';
  const ICON_MORE =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor"><circle cx="8" cy="3.5" r="1.15"/><circle cx="8" cy="8" r="1.15"/><circle cx="8" cy="12.5" r="1.15"/></svg>';
  const ICON_PENCIL =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M11.2 2.4a1.4 1.4 0 0 1 2 2L5.6 12l-2.8.8.8-2.8 7.6-7.6Z"/></svg>';
  const ICON_PIN =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 2.5h5l-.8 3.6 2.1 2.2H4.2l2.1-2.2-.8-3.6ZM8 8.3v5.2"/></svg>';
  const ICON_COPY =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><rect x="5.5" y="5.5" width="7.5" height="8" rx="1.5"/><path d="M3.5 10.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h5.5a1 1 0 0 1 1 1v.5"/></svg>';
  const ICON_SLEEP =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M12.4 9.7A5 5 0 0 1 6.3 3.6a5.1 5.1 0 1 0 6.1 6.1Z"/></svg>';
  const ICON_HIDE =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.2h10M6 4.2V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.2M4.3 4.2l.6 8.3a1.2 1.2 0 0 0 1.2 1.1h3.8a1.2 1.2 0 0 0 1.2-1.1l.6-8.3"/></svg>';

  function lampKind(s) {
    if (conversations.waiting(s.id)) return { cls: "attention", label: "等待处理" };
    if (s.workerStatus === "ready") return { cls: "active", label: "运行中（独立进程）" };
    return { cls: "idle", label: "冷态休眠（0 进程）" };
  }

  function renderSessionRow(s, isPinnedRow = false) {
    const isActive = state.scene === "chat" && state.activeSessionId === s.id;
    const isHovered = state.hoveredSessionId === s.id;
    const isMenuOpen = state.openMenuSessionId === s.id;
    const lamp = lampKind(s);
    return `
      <div class="m2-session-row ${isPinnedRow ? "is-pinned" : ""} ${isActive ? "active" : ""} ${isHovered ? "is-hovered" : ""} ${isMenuOpen ? "menu-open" : ""}" data-session-row="${s.id}" role="button" tabindex="0">
        <span class="status-lamp ${lamp.cls}" title="${lamp.label}"></span>
        <span class="m2-session-title">${esc(s.title)}</span>
        <span class="m2-session-time">${esc(s.updated)}</span>
        <button type="button" class="m2-session-more" data-session-more="${s.id}" aria-label="会话操作">${ICON_MORE}</button>
      </div>`;
  }

  function renderOverlays() {
    const hoverLayer = $("hoverCardLayer");
    const menuLayer = $("actionMenuLayer");
    hoverLayer.innerHTML = "";
    menuLayer.innerHTML = "";

    if (state.openMenuSessionId) {
      const row = document.querySelector(`[data-session-row="${state.openMenuSessionId}"]`);
      const { ws, session } = findSession(state.openMenuSessionId);
      if (row && session) {
        const rect = row.getBoundingClientRect();
        const isActive = session.workerStatus === "ready" && !conversations.busy(session.id);
        menuLayer.innerHTML = `
          <div class="m2-action-menu" style="left:${Math.min(rect.right - 22, 252)}px;top:${Math.min(rect.bottom + 4, window.innerHeight - 230)}px">
            <button type="button" class="m2-menu-item" data-act="rename">${ICON_PENCIL}<span>重命名</span></button>
            <button type="button" class="m2-menu-item" data-act="pin">${ICON_PIN}<span>${session.pinned ? "取消置顶" : "置顶此会话"}</span><span class="m2-menu-kbd">${isMac ? "⌥⇧P" : "Alt+Shift+P"}</span></button>
            <div class="m2-menu-sep"></div>
            <button type="button" class="m2-menu-item" data-act="copy">${ICON_COPY}<span>复制会话路径</span></button>
            ${isActive ? `<button type="button" class="m2-menu-item" data-act="sleep">${ICON_SLEEP}<span>休眠内核释放内存</span></button>` : ""}
            <div class="m2-menu-sep"></div>
            <button type="button" class="m2-menu-item danger" data-act="hide">${ICON_HIDE}<span>从列表隐藏</span></button>
          </div>`;
        menuLayer.querySelectorAll("[data-act]").forEach((btn) => {
          btn.onclick = (e) => {
            e.stopPropagation();
            const act = btn.dataset.act;
            if (act === "pin") session.pinned = !session.pinned;
            else if (act === "sleep" && !conversations.busy(session.id)) {
              session.workerStatus = "asleep";
              session.pid = null;
              showToast(`已休眠「${ws.name}」会话内核`);
            } else if (act === "copy") showToast(`已复制 ${ws.cwd} 会话路径`);
            else if (act === "rename") showToast("正式版将进入行内标题编辑");
            else if (act === "hide") showToast("已从列表隐藏（不删除本地 JSONL 文件）");
            state.openMenuSessionId = null;
            renderSidebar();
          };
        });
      }
      return;
    }

    if (state.hoveredSessionId) {
      const row = document.querySelector(`[data-session-row="${state.hoveredSessionId}"]`);
      const { ws, session } = findSession(state.hoveredSessionId);
      if (row && session) {
        const rect = row.getBoundingClientRect();
        const lamp = lampKind(session);
        hoverLayer.innerHTML = `
          <div class="m2-hover-bubble" style="left:${rect.right + 12}px;top:${Math.max(44, rect.top - 10)}px">
            <div class="m2-hover-title">${esc(session.title)}</div>
            <div class="m2-hover-meta">${ICON_FOLDER}<span>${esc(ws.name)}</span></div>
            <div class="m2-hover-meta">${ICON_CLOCK}<span>更新于 ${esc(session.updatedAt)}</span><span style="margin-left:auto;display:inline-flex;align-items:center;gap:5px"><span class="status-lamp ${lamp.cls}"></span><span>${lamp.label.split("（")[0]}</span></span></div>
          </div>`;
      }
    }
  }

  // 状态栏只传递只读展示所需的会话字段。
  const resources = window.mountResourcePanel($("workerPoolBtn"), () => window.resourceSample(
    WORKSPACES.flatMap(ws => ws.sessions.map(s => ({
      title: s.title, project: ws.name, pid: s.pid,
      status: s.workerStatus === "asleep" ? "asleep" : conversations.waiting(s.id) ? "pending"
        : conversations.busy(s.id) ? "running" : "ready",
    }))),
  ));

  function renderStatusBar() {
    resources.refresh();
    const keyTxt = state.sendKey === "ctrl_enter" ? primaryShortcut("Enter") : "Enter";
    $("sbSendModeText").textContent = `${keyTxt} 发送 · ${state.runningSendMode === "steer" ? "插话模式" : "排队模式"}`;
  }

  function updateToggle() {
    const attention = state.sidebarCollapsed && WORKSPACES.some(ws => ws.sessions.some(s => conversations.background(s.id)));
    const toggle = $("sidebarToggleBtn");
    toggle.toggleAttribute("data-pending", attention);
    toggle.setAttribute("aria-label", attention ? "展开左侧栏，有后台请求待处理" : "收起或展开左侧栏");
  }

  // 后台状态只修改现有灯点和资源快照，不替换当前会话、侧栏节点或选区。
  function indicators() {
    updateToggle();
    for (const row of $("sidebarTree").querySelectorAll("[data-session-row]")) {
      const lamp = lampKind(findSession(row.dataset.sessionRow).session);
      const node = row.querySelector(".status-lamp");
      node.className = "status-lamp " + lamp.cls;
      node.title = lamp.label;
      node.setAttribute("aria-label", lamp.label);
    }
    for (const ws of WORKSPACES) {
      const button = $("sidebarTree").querySelector(`[data-toggle-ws="${ws.id}"]`);
      const pending = ws.collapsed && ws.sessions.some(s => !s.pinned && conversations.waiting(s.id));
      button?.toggleAttribute("data-pending", pending);
      button?.setAttribute("aria-label", ws.name + (pending ? "，有请求待处理" : ""));
    }
    resources.refresh();
  }

  function renderSidebar() {
    renderStatusBar();
    const pinned = WORKSPACES.flatMap((w) => w.sessions.filter((s) => s.pinned));
    const pinnedHtml = pinned.length
      ? `<div class="m2-sec-label">置顶</div>${pinned.map((s) => renderSessionRow(s, true)).join("")}`
      : "";

    const projHtml = `<div class="m2-sec-label">项目</div>${WORKSPACES.map((ws) => {
      const unpinned = ws.sessions.filter((s) => !s.pinned);
      const rows = ws.collapsed
        ? ""
        : unpinned.map((s) => renderSessionRow(s, false)).join("");
      return `
        <div class="m2-proj-group">
          <button class="m2-proj-head" data-toggle-ws="${ws.id}">
            ${ICON_FOLDER}
            <span>${esc(ws.name)}</span>
          </button>
          ${rows}
        </div>`;
    }).join("")}`;

    $("sidebarTree").innerHTML = `${pinnedHtml}${projHtml}`;

    indicators();
    $("sidebarTree").querySelectorAll("[data-toggle-ws]").forEach((btn) => {
      btn.onclick = () => {
        const ws = WORKSPACES.find((w) => w.id === btn.dataset.toggleWs);
        if (ws) {
          ws.collapsed = !ws.collapsed;
          renderSidebar();
        }
      };
    });
    $("sidebarTree").querySelectorAll("[data-session-row]").forEach((row) => {
      const id = row.dataset.sessionRow;
      row.onclick = () => {
        state.openMenuSessionId = null;
        state.hoveredSessionId = null;
        state.scene = "chat";
        state.activeSessionId = id;
        if (narrow.matches) state.sidebarCollapsed = true;
        renderAll();
      };
      row.onkeydown = e => {
        if (e.target === row && ["Enter", " "].includes(e.key)) {
          e.preventDefault();
          row.click();
          $("chatInput").focus({ preventScroll: true });
        }
      };
      row.onmouseenter = () => {
        if (!state.openMenuSessionId) {
          state.hoveredSessionId = id;
          renderOverlays();
        }
      };
      row.onmouseleave = () => {
        if (state.hoveredSessionId === id) {
          state.hoveredSessionId = null;
          renderOverlays();
        }
      };
    });
    $("sidebarTree").querySelectorAll("[data-session-more]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const id = btn.dataset.sessionMore;
        state.openMenuSessionId = state.openMenuSessionId === id ? null : id;
        state.hoveredSessionId = null;
        renderSidebar();
      };
    });

    renderOverlays();
  }

  function renderWelcome() {
    $("stageBody").innerHTML = `
      <div class="welcome-stage" id="welcomeStage">
        <div class="pi-sculpture-stage">
          <canvas id="piHeroCanvas" class="pi-hero-canvas" aria-label="omp-bot π 雕塑"></canvas>
          <div class="pi-sculpture-wordmark">omp-bot</div>
        </div>
        <div class="cp-slot" id="draftSlot"></div>
      </div>`;
    composer.mount($("draftSlot"));
    window.OmpPiSculpture?.mount?.($("piHeroCanvas"));
  }

  function renderChat() {
    window.OmpPiSculpture?.unmount?.();
    dock.mount(findSession(state.activeSessionId).session);
  }

  function openModal(html) {
    resources.close();
    overlays.close();
    $("modalShell").innerHTML = html;
    $("modalBackdrop").classList.remove("hidden");
  }
  function closeModal() {
    $("modalBackdrop").classList.add("hidden");
    $("modalShell").innerHTML = "";
  }

  function openSearchModal(initialQuery = "") {
    const all = WORKSPACES.flatMap((ws) => ws.sessions.map((s) => ({ ws, s })));
    openModal(`
      <div class="dialog-form">
        <div class="m2-modal-head">
          <strong>全局冷态搜索（0 Worker）</strong>
          <button class="icon-btn sm" id="closeModalBtn">✕</button>
        </div>
        <input id="coldSearchInput" type="search" value="${esc(initialQuery)}" placeholder="搜索项目名、会话标题或历史正文关键词…" autocomplete="off" />
        <div id="coldSearchList" style="display:flex;flex-direction:column;gap:4px;max-height:280px;overflow:auto"></div>
      </div>`);
    $("closeModalBtn").onclick = closeModal;
    const renderHits = () => {
      const q = $("coldSearchInput").value.trim().toLowerCase();
      const hits = all.filter(
        ({ ws, s }) =>
          !q || `${ws.name} ${s.title} ${s.snippet}`.toLowerCase().includes(q),
      );
      $("coldSearchList").innerHTML = hits
        .map(({ ws, s }, i) => {
          const snip = q
            ? esc(s.snippet).replace(new RegExp(esc(q), "gi"), (m) => `<mark>${m}</mark>`)
            : esc(s.snippet);
          return `
            <button class="m2-search-hit ${i === 0 ? "active" : ""}" data-jump-session="${s.id}">
              <div style="display:flex;justify-content:space-between;gap:8px">
                <strong>${esc(s.title)}</strong>
                <span class="faint mono" style="font-size:11px">${esc(ws.name)} · ${esc(s.updated)}</span>
              </div>
              <div class="m2-search-snippet">${snip}</div>
            </button>`;
        })
        .join("");
      $("coldSearchList").querySelectorAll("[data-jump-session]").forEach((b) => {
        b.onclick = () => {
          state.scene = "chat";
          state.activeSessionId = b.dataset.jumpSession;
          closeModal();
          renderAll();
        };
      });
    };
    $("coldSearchInput").oninput = renderHits;
    renderHits();
  }

  const settings = window.bindOmpSettings({
    preferences, narrow,
    beforeOpen() {
      resources.close();
      overlays.close();
      closeModal();
    },
  });

  function renderAll() {
    dock.leave();
    overlays.close();
    applyTheme();
    renderHeader();
    renderSidebar();
    if (state.scene === "welcome") renderWelcome();
    else renderChat();
  }

  $("brandHomeBtn").onclick = () => {
    if (narrow.matches) state.sidebarCollapsed = true;
    state.scene = "welcome";
    renderAll();
  };
  $("sidebarToggleBtn").onclick = () => {
    overlays.close();
    state.sidebarCollapsed = !state.sidebarCollapsed;
    renderHeader();
  };
  $("mainStage").addEventListener("pointerdown", () => {
    if (narrow.matches && !state.sidebarCollapsed) $("sidebarToggleBtn").click();
  });
  $("newChatBtn").onclick = () => {
    $("brandHomeBtn").click();
    $("welcomeInput").focus();
  };
  $("addWorkspaceBtn").onclick = () => {
    $("brandHomeBtn").click();
    targets.pick();
  };
  $("searchBtn").title = `全局搜索会话 (${primaryShortcut("K")})`;
  $("searchBtn").onclick = () => openSearchModal();
  document.addEventListener("click", () => {
    if (state.openMenuSessionId) {
      state.openMenuSessionId = null;
      renderSidebar();
    }
  });
  $("modalBackdrop").onclick = (e) => {
    if (e.target === $("modalBackdrop")) closeModal();
  };
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      settings.close();
      openSearchModal();
    } else if ((e.ctrlKey || e.metaKey) && e.key === ",") {
      e.preventDefault();
      settings.open("theme");
    } else if (settings.visible()) {
      return;
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
      e.preventDefault();
      $("sidebarToggleBtn").click();
    } else if (e.key === "Escape") {
      state.openMenuSessionId = null;
      renderOverlays();
      closeModal();
      overlays.close();
    }
  });

  // 截图与演示在首帧应用场景和主题。
  const params = new URLSearchParams(location.search);
  if (["light", "dark"].includes(params.get("theme"))) preferences.prefs.theme = params.get("theme");
  if (params.get("scene") === "chat") state.scene = "chat";
  if (params.get("review") === "dock" || preview.review === "dock") {
    window.bindDockReview({ state, conversations, dock, showToast, indicators, renderHeader, renderSidebar }, params);
  }
  if (params.get("collapsed") === "1") state.sidebarCollapsed = true;
  if (params.get("hover")) state.hoveredSessionId = params.get("hover");
  if (params.get("menu")) state.openMenuSessionId = params.get("menu");
  renderAll();
  if (params.get("modelMenu") === "1") $("modelTrigger").click();
  if (params.get("modal") === "settings") settings.open();
  if (params.get("modal") === "search") openSearchModal("租约");
  if (params.get("modal") === "pool") resources.open();
})();
