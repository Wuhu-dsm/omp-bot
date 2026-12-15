/**
 * M2-S1 桌面工作台交互原型（仅包含 M2-S1 真实落地能力，零空壳入口）
 */
(function bootM2S1Prototype() {
  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const LEVELS = ["低", "中", "高", "极高"];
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
          model: "claude-sonnet-4-6",
          thinking: 1,
          pendingBanner: null,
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
          pendingBanner: null,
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
          pendingBanner: null,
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
          pendingBanner: "payment-core / 支付风控网关幂等键迁移 等待你的确认",
          snippet: "等待审批执行迁移校验脚本并输出幂等冲突报告",
        },
      ],
    },
  ];

  const state = {
    theme: "dark",
    scene: "welcome", // "welcome" | "chat"
    sidebarCollapsed: false,
    hoveredSessionId: null,
    openMenuSessionId: null,
    activeWorkspaceId: "ws-omp",
    activeSessionId: "sess-1",
    modelId: "claude-sonnet-4-6",
    thinkingLevel: 1,
    sendKey: "enter", // "enter" | "ctrl_enter"
    runningSendMode: "steer", // "steer" | "follow_up"
    streaming: true,
    modelMenuOpen: false,
    flyoutModelId: "claude-sonnet-4-6",
    queue: [
      { id: "q-1", mode: "steer", text: "顺便检查一下 packages/worker/src/main.ts 是否超过 400 行上限" },
    ],
    pendingUi: {
      kind: "approve",
      title: "允许执行本地命令？",
      risk: "Bash 执行 · 需确认",
      command: "bun run build:worker && bun run verify:m1",
      cwd: "D:\\AI-STUDY\\omp-bot",
    },
    blocks: [
      {
        id: "b-1",
        kind: "user",
        text: "帮我检查 Windows 编译态下 verify:m1 报 Session lease claim timed out 的原因并修复。",
      },
      {
        id: "b-2",
        kind: "thinking",
        durationSec: 4,
        collapsed: true,
        text: "查看 lease-client.ts 发现 Windows 平台在创建持久化会话时会通过 workerHostEntry() 派生 __omp_worker_session_lease 线程；若未声明入口并在首个 await 前调用 installWorkerInbox，子线程会丢失 init 消息导致 10 秒超时。",
      },
      {
        id: "b-3",
        kind: "tool",
        name: "Read",
        intent: "packages/worker/src/main.ts",
        status: "done",
        collapsed: true,
        args: '{ "path": "packages/worker/src/main.ts", "limit": 140 }',
        output: "1: import * as path from \"node:path\";\n...\n137: main().catch(...);",
      },
      {
        id: "b-4",
        kind: "tool",
        name: "Bash",
        intent: "bun run verify:m1（修复前复现）",
        status: "error",
        collapsed: false,
        args: '{ "command": "bun run verify:m1" }',
        output: "HostError [WORKER_COMMAND_FAILED]: Session lease claim timed out (10000ms)\n  at LeaseBridge.request (lease-client.ts:109)",
      },
      {
        id: "b-5",
        kind: "tool",
        name: "Edit",
        intent: "packages/worker/src/adapter/worker-host.ts",
        status: "running",
        collapsed: true,
        args: '{ "path": "packages/worker/src/adapter/worker-host.ts" }',
        output: "正在写入同步前缀派发逻辑并挂载 installWorkerInbox(parentPort)…",
      },
      {
        id: "b-6",
        kind: "text",
        text: "已定位根因：Windows 单文件编译态下 `SessionManager.create()` 会派生内部租约线程 `__omp_worker_session_lease`。现已在 `packages/worker/src/adapter/worker-host.ts` 补齐同步前缀派发与 `installWorkerInbox`，待确认后重新编译并复测 `verify:m1`。",
      },
    ],
  };

  function findSession(id) {
    for (const ws of WORKSPACES) {
      const s = ws.sessions.find((item) => item.id === id);
      if (s) return { ws, session: s };
    }
    return { ws: WORKSPACES[0], session: WORKSPACES[0].sessions[0] };
  }

  function findModel(id) {
    for (const g of MODEL_GROUPS) {
      const m = g.models.find((x) => x.id === id);
      if (m) return { provider: g.provider, ...m };
    }
    return { provider: "Anthropic", id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", defaultLevel: 1 };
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
    $("m2Shell").classList.toggle("sidebar-collapsed", state.sidebarCollapsed);
    $("sidebarToggleIcon").innerHTML = state.sidebarCollapsed ? ICON_SIDEBAR_CLOSED : ICON_SIDEBAR_OPEN;
    $("sidebarToggleBtn").title = state.sidebarCollapsed ? "展开左侧栏 (Ctrl+B)" : "收起左侧栏 (Ctrl+B)";

    if (state.scene === "welcome") {
      const ws = WORKSPACES.find((w) => w.id === state.activeWorkspaceId) || WORKSPACES[0];
      $("headerBreadcrumb").innerHTML = `<span>${esc(ws.name)}</span><span class="m2-crumb-sep">/</span><span class="m2-crumb-title">新建会话</span>`;
    } else {
      const { ws, session } = findSession(state.activeSessionId);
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
    if (s.pendingBanner) return { cls: "attention", label: "等待你的确认" };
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
        const isActive = session.workerStatus === "ready";
        menuLayer.innerHTML = `
          <div class="m2-action-menu" style="left:${Math.min(rect.right - 22, 252)}px;top:${Math.min(rect.bottom + 4, window.innerHeight - 230)}px">
            <button type="button" class="m2-menu-item" data-act="rename">${ICON_PENCIL}<span>重命名</span></button>
            <button type="button" class="m2-menu-item" data-act="pin">${ICON_PIN}<span>${session.pinned ? "取消置顶" : "置顶此会话"}</span><span class="m2-menu-kbd">Alt+Shift+P</span></button>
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
            else if (act === "sleep") {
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

  function renderStatusBar() {
    const all = WORKSPACES.flatMap((w) => w.sessions);
    const activeCount = all.filter((s) => s.workerStatus === "ready").length;
    const idleCount = all.length - activeCount;
    $("sbKernelText").textContent = `内核 ${activeCount} / 6`;
    $("sbIdleText").textContent = `冷态 ${idleCount}`;
    $("sbActiveLamp").className = `status-lamp ${activeCount > 0 ? "active" : "idle"}`;
    const keyTxt = state.sendKey === "ctrl_enter" ? "Ctrl+Enter 发送" : "Enter 发送";
    const modeTxt = state.runningSendMode === "steer" ? "插话模式" : "排队模式";
    $("sbSendModeText").textContent = `${keyTxt} · ${modeTxt}`;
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
        renderAll();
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

  function renderModelTriggerLabel() {
    const m = findModel(state.modelId);
    return `<span class="mono">${esc(m.name)}</span><span class="wt-chip">思考:${LEVELS[state.thinkingLevel]}</span><span class="faint">▾</span>`;
  }

  function renderWelcome() {
    const sendHint = state.sendKey === "ctrl_enter" ? "Ctrl+Enter 发送" : "Enter 发送";
    $("stageBody").innerHTML = `
      <div class="welcome-stage" id="welcomeStage">
        <div class="pi-sculpture-stage">
          <canvas id="piHeroCanvas" class="pi-hero-canvas" aria-label="omp-bot π 雕塑"></canvas>
          <div class="pi-sculpture-wordmark mono">omp-bot</div>
        </div>
        <div class="m2-welcome-workspace">
          <select class="chip-select" id="welcomeWsSel" aria-label="选择工作区目录">
            ${WORKSPACES.map(
              (w) => `<option value="${w.id}" ${w.id === state.activeWorkspaceId ? "selected" : ""}>📁 ${esc(w.name)} (${esc(w.cwd)})</option>`,
            ).join("")}
          </select>
          <button class="micro-btn" id="welcomePickDirBtn">＋ 选择其他目录…</button>
        </div>
        <div class="composer-wrap" style="width:100%;max-width:720px">
          <div class="composer-shell shimmer-armed">
            <div class="composer-inner">
              <textarea class="composer-input" id="welcomeInput" placeholder="输入开发任务，发送后按需启动独立编译内核（${sendHint}，Shift+Enter 换行）…"></textarea>
              <div class="composer-bar">
                <div class="composer-left">
                  <span class="dim" style="font-size:11.5px">冷态待命 · 首条消息拉起独立进程</span>
                </div>
                <div class="composer-right">
                  <button class="model-trigger" id="modelTrigger">${renderModelTriggerLabel()}</button>
                  <button class="send-prism-btn" id="welcomeSendBtn" title="发送并启动会话">↑</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>`;

    $("welcomeWsSel").onchange = (e) => {
      state.activeWorkspaceId = e.target.value;
      renderHeader();
    };
    $("welcomePickDirBtn").onclick = () => showToast("正式版将调用 Electron 原生目录选择弹窗");
    $("welcomeSendBtn").onclick = () => {
      state.scene = "chat";
      renderAll();
    };
    $("modelTrigger").onclick = () => toggleModelMenu();
    window.OmpPiSculpture?.mount?.($("piHeroCanvas"));
  }

  function renderBlock(blk) {
    if (blk.kind === "user") {
      return `<div class="turn-user"><div class="user-bubble">${esc(blk.text)}</div></div>`;
    }
    if (blk.kind === "thinking") {
      const open = !blk.collapsed;
      return `
        <div class="thinking-box collapsible-card" data-open="${open}">
          <button type="button" class="collapsible-head" data-toggle-blk="${blk.id}">
            <span class="mono" style="color:var(--prism-violet)">✦ 思考过程 · ${blk.durationSec} 秒</span>
            <span class="faint collapse-hint">${open ? "点击收起" : "点击展开推演"}</span>
          </button>
          <div class="collapsible-body"><div class="collapsible-inner"><div class="thinking-body dim">${esc(blk.text)}</div></div></div>
        </div>`;
    }
    if (blk.kind === "tool") {
      const open = !blk.collapsed;
      const isErr = blk.status === "error";
      const isRun = blk.status === "running";
      const pill = isRun
        ? '<span class="tool-live-pill"><span class="pulse-dot cyan"></span><span class="mono">执行中</span></span>'
        : isErr
          ? '<span class="tool-err-dot">!</span>'
          : '<span class="sub-done-check" style="width:14px;height:14px;font-size:9px">✓</span>';
      return `
        <div class="tool-stream-card collapsible-card ${isRun ? "is-streaming" : isErr ? "is-error" : "is-settled"}" data-open="${open}">
          <button type="button" class="tool-card-summary collapsible-head" data-toggle-blk="${blk.id}">
            ${pill}
            <span class="mono tool-badge">${esc(blk.name)}</span>
            <span class="tool-intent-txt">${esc(blk.intent)}</span>
            <span class="faint mono collapse-hint" style="margin-left:auto;font-size:11px">${open ? "收起" : isErr ? "查看报错" : "展开输出"}</span>
          </button>
          <div class="collapsible-body">
            <div class="collapsible-inner">
              <div class="tool-card-body">
                <div class="tool-args mono dim">${esc(blk.args)}</div>
                <pre class="tool-output-box mono ${isErr ? "is-error-text" : ""}">${esc(blk.output)}</pre>
              </div>
            </div>
          </div>
        </div>`;
    }
    return `<div class="assistant-prose">${esc(blk.text).replace(/`([^`]+)`/g, "<code>$1</code>")}</div>`;
  }

  function renderChat() {
    const sendHint = state.sendKey === "ctrl_enter" ? "Ctrl+Enter 发送" : "Enter 发送";
    const modeLabel = state.runningSendMode === "steer" ? "插话 (Steer)" : "排队 (Follow-up)";

    const pinnedHtml = state.pendingUi
      ? `
        <div class="pinned-dock">
          <div class="pinned-card approve-dock-card dock-rise-in">
            <div class="pinned-card-head">
              <strong>${esc(state.pendingUi.title)}</strong>
              <span class="risk-tag">${esc(state.pendingUi.risk)}</span>
            </div>
            <div class="approval-cmd mono">${esc(state.pendingUi.command)}</div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <span class="dim mono" style="font-size:11.5px">目录：${esc(state.pendingUi.cwd)}</span>
              <div class="approval-btns">
                <button class="btn btn-prism sm-btn" id="approveYesBtn">允许本次执行</button>
                <button class="btn sm-btn" id="approveSessionBtn">本会话放行</button>
                <button class="btn btn-danger sm-btn" id="approveNoBtn">拒绝</button>
              </div>
            </div>
          </div>
        </div>`
      : "";

    const queueHtml = state.queue.length
      ? `<div class="m2-queue-strip">
          ${state.queue
            .map(
              (item) => `
            <div class="m2-queue-pill">
              <span class="m2-queue-badge">${item.mode === "steer" ? "插话队列" : "排队续跑"}</span>
              <span class="m2-queue-text">${esc(item.text)}</span>
              <button class="micro-btn" data-cancel-queue="${item.id}">撤回</button>
            </div>`,
            )
            .join("")}
        </div>`
      : "";

    $("stageBody").innerHTML = `
      <div class="m2-chat-layout">
        <div class="m2-chat-scroll">
          <div class="m2-chat-inner">
            <div class="assistant-head live-session-head">
              <span class="pi-avatar">π</span>
              <span>omp-bot · <strong class="mono">6.4s</strong></span>
              <span class="wt-chip">${state.pendingUi ? "等待确认" : state.streaming ? "运行中" : "已就绪"}</span>
            </div>
            ${state.blocks.map(renderBlock).join("")}
            <div class="m2-turn-metrics mono">
              <span>本轮耗时 6.4s</span>
              <span>输入 4,210 / 输出 892 tokens</span>
              <span>估算 \$0.018</span>
            </div>
          </div>
        </div>

        <div class="m2-composer-zone">
          <div class="m2-composer-center">
            ${pinnedHtml}
            ${queueHtml}
            <div class="composer-shell ${state.streaming ? "shimmer-armed" : ""}">
              <div class="composer-inner">
                <textarea class="composer-input" id="chatInput" placeholder="运行中发送默认走 ${modeLabel}（${sendHint}，空输入按 Esc 中断）…"></textarea>
                <div class="composer-bar">
                  <div class="composer-left">
                    <span class="wt-chip">${state.streaming ? `运行中 · 默认${modeLabel}` : "空闲就绪"}</span>
                  </div>
                  <div class="composer-right">
                    <button class="model-trigger" id="modelTrigger">${renderModelTriggerLabel()}</button>
                    ${state.streaming ? '<button class="micro-btn" id="stopRunBtn">■ 停止</button>' : ""}
                    <button class="send-prism-btn" id="sendChatBtn" title="发送">↑</button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>`;

    $("stageBody").querySelectorAll("[data-toggle-blk]").forEach((btn) => {
      btn.onclick = () => {
        const blk = state.blocks.find((b) => b.id === btn.dataset.toggleBlk);
        if (blk) {
          blk.collapsed = !blk.collapsed;
          renderChat();
        }
      };
    });
    $("stageBody").querySelectorAll("[data-cancel-queue]").forEach((btn) => {
      btn.onclick = () => {
        state.queue = state.queue.filter((q) => q.id !== btn.dataset.cancelQueue);
        renderChat();
      };
    });
    const approveYes = $("approveYesBtn");
    if (approveYes) {
      approveYes.onclick = () => {
        state.pendingUi = null;
        showToast("已允许执行，指令结果回传至受管 Worker");
        renderChat();
      };
      $("approveSessionBtn").onclick = approveYes.onclick;
      $("approveNoBtn").onclick = () => {
        state.pendingUi = null;
        showToast("已拒绝执行");
        renderChat();
      };
    }
    const stopBtn = $("stopRunBtn");
    if (stopBtn) {
      stopBtn.onclick = () => {
        state.streaming = false;
        showToast("已发送中止指令");
        renderChat();
      };
    }
    $("modelTrigger").onclick = () => toggleModelMenu();
  }

  function closeModelMenu() {
    document.getElementById("m2ModelMenu")?.remove();
    document.getElementById("m2ModelFlyout")?.remove();
    state.modelMenuOpen = false;
  }

  function toggleModelMenu(forceOpen) {
    const want = forceOpen ?? !state.modelMenuOpen;
    closeModelMenu();
    if (!want) return;
    state.modelMenuOpen = true;

    const trigger = $("modelTrigger");
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();

    const menu = document.createElement("div");
    menu.id = "m2ModelMenu";
    menu.className = "model-popup";
    menu.style.right = `${Math.max(16, window.innerWidth - rect.right)}px`;
    menu.style.bottom = `${window.innerHeight - rect.top + 8}px`;
    menu.innerHTML = `
      <input id="modelSearch" type="search" placeholder="搜索模型或 Provider…" />
      <div id="modelList">
        ${MODEL_GROUPS.map(
          (g) => `
          <section>
            <h4>${esc(g.provider)}</h4>
            ${g.models
              .map(
                (m) => `
              <div class="model-row ${m.id === state.flyoutModelId ? "preview" : ""}">
                <button type="button" data-model="${m.id}" aria-pressed="${m.id === state.modelId}"><span>${esc(m.name)}</span></button>
                <button type="button" data-expand="${m.id}" aria-expanded="${m.id === state.flyoutModelId}">▸</button>
              </div>`,
              )
              .join("")}
          </section>`,
        ).join("")}
      </div>`;
    document.body.appendChild(menu);

    const fly = document.createElement("div");
    fly.id = "m2ModelFlyout";
    fly.className = "effort-menu";
    const mRect = menu.getBoundingClientRect();
    fly.style.left = `${Math.max(12, mRect.left - 196)}px`;
    fly.style.bottom = `${window.innerHeight - rect.top + 110}px`;
    fly.innerHTML = `
      <div class="effort-heading">思考强度</div>
      ${LEVELS.map(
        (lv, idx) => `<button type="button" data-pick-level="${idx}" aria-pressed="${idx === state.thinkingLevel}"><span>${lv}</span><span>${idx === state.thinkingLevel ? "✓" : ""}</span></button>`,
      ).join("")}`;
    document.body.appendChild(fly);

    menu.querySelectorAll("[data-model]").forEach((btn) => {
      btn.onclick = () => {
        state.modelId = btn.dataset.model;
        state.flyoutModelId = state.modelId;
        closeModelMenu();
        renderAll();
      };
    });
    fly.querySelectorAll("[data-pick-level]").forEach((btn) => {
      btn.onclick = () => {
        state.thinkingLevel = Number(btn.dataset.pickLevel);
        closeModelMenu();
        renderAll();
      };
    });
  }

  function openModal(html) {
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

  function openSettingsModal() {
    openModal(`
      <div class="dialog-form">
        <div class="m2-modal-head">
          <strong>M2-S1 工作台设置</strong>
          <button class="icon-btn sm" id="closeModalBtn">✕</button>
        </div>
        <div class="m2-setting-row">
          <div>
            <div class="m2-setting-title">外观主题</div>
            <div class="m2-setting-desc">深色曜石（保留欢迎页月面粒子）或浅色纯白画布</div>
          </div>
          <div class="seg-pill">
            <button class="seg-opt ${state.theme === "dark" ? "active" : ""}" data-set-theme="dark">深色</button>
            <button class="seg-opt ${state.theme === "light" ? "active" : ""}" data-set-theme="light">浅色</button>
          </div>
        </div>
        <div class="m2-setting-row">
          <div>
            <div class="m2-setting-title">消息发送快捷键</div>
            <div class="m2-setting-desc">IME 中文输入法组字期间自动屏蔽误发送</div>
          </div>
          <div class="seg-pill">
            <button class="seg-opt ${state.sendKey === "enter" ? "active" : ""}" data-set-key="enter">Enter 发送</button>
            <button class="seg-opt ${state.sendKey === "ctrl_enter" ? "active" : ""}" data-set-key="ctrl_enter">Ctrl+Enter</button>
          </div>
        </div>
        <div class="m2-setting-row">
          <div>
            <div class="m2-setting-title">运行中再次发送默认模式</div>
            <div class="m2-setting-desc">模型流式输出期间再发消息时，插话引导或排队等本轮结束</div>
          </div>
          <div class="seg-pill">
            <button class="seg-opt ${state.runningSendMode === "steer" ? "active" : ""}" data-set-mode="steer">插话 (Steer)</button>
            <button class="seg-opt ${state.runningSendMode === "follow_up" ? "active" : ""}" data-set-mode="follow_up">排队 (Follow-up)</button>
          </div>
        </div>
      </div>`);
    $("closeModalBtn").onclick = closeModal;
    $("modalShell").querySelectorAll("[data-set-theme]").forEach((b) => {
      b.onclick = () => {
        state.theme = b.dataset.setTheme;
        applyTheme();
        openSettingsModal();
      };
    });
    $("modalShell").querySelectorAll("[data-set-key]").forEach((b) => {
      b.onclick = () => {
        state.sendKey = b.dataset.setKey;
        renderAll();
        openSettingsModal();
      };
    });
    $("modalShell").querySelectorAll("[data-set-mode]").forEach((b) => {
      b.onclick = () => {
        state.runningSendMode = b.dataset.setMode;
        renderAll();
        openSettingsModal();
      };
    });
  }

  function renderAll() {
    closeModelMenu();
    applyTheme();
    renderHeader();
    renderSidebar();
    if (state.scene === "welcome") renderWelcome();
    else renderChat();
  }

  $("brandHomeBtn").onclick = () => {
    state.scene = "welcome";
    renderAll();
  };
  $("sidebarToggleBtn").onclick = () => {
    state.sidebarCollapsed = !state.sidebarCollapsed;
    renderHeader();
  };
  $("newChatBtn").onclick = () => {
    state.scene = "welcome";
    renderAll();
  };
  $("addWorkspaceBtn").onclick = () => showToast("正式版将打开原生目录选择器添加工作区");
  $("searchBtn").onclick = () => openSearchModal();
  $("themeToggleBtn").onclick = () => {
    state.theme = state.theme === "dark" ? "light" : "dark";
    applyTheme();
  };
  function openPoolModal() {
    const items = WORKSPACES.flatMap((ws) => ws.sessions.map((s) => ({ ws, s })));
    openModal(`
      <div class="dialog-form">
        <div class="m2-modal-head">
          <strong>活跃内核状态（上限 6 · 空闲 10 分钟自动休眠）</strong>
          <button class="icon-btn sm" id="closeModalBtn">✕</button>
        </div>
        <div>
          ${items
            .map(
              ({ ws, s }) => `
            <div class="m2-pool-row">
              <div style="min-width:0;flex:1">
                <div style="font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(s.title)}</div>
                <div class="faint mono" style="font-size:11px">${esc(ws.name)} · ${s.workerStatus === "ready" ? `运行中 (PID ${s.pid})` : "已休眠（0 进程）"}</div>
              </div>
              ${s.workerStatus === "ready" ? '<button class="micro-btn" data-sleep-btn="1">手动休眠</button>' : '<span class="faint" style="font-size:11px">冷态</span>'}
            </div>`,
            )
            .join("")}
        </div>
      </div>`);
    $("closeModalBtn").onclick = closeModal;
    $("modalShell").querySelectorAll("[data-sleep-btn]").forEach((b) => {
      b.onclick = () => showToast("空闲会话已回收 OS 进程，下次发消息时自动唤醒");
    });
  }

  $("openSettingsBtn").onclick = () => openSettingsModal();
  $("sbSendModeBtn").onclick = () => openSettingsModal();
  $("workerPoolBtn").onclick = () => openPoolModal();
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
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openSearchModal();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
      e.preventDefault();
      state.sidebarCollapsed = !state.sidebarCollapsed;
      renderHeader();
    } else if (e.key === "Escape") {
      closeModal();
      closeModelMenu();
    }
  });

  // 支持 URL 查询参数固定实景截图状态（在首帧应用主题，避免亮暗切换过渡灰帧）
  const params = new URLSearchParams(location.search);
  if (params.get("theme") === "light") {
    state.theme = "light";
    document.documentElement.dataset.theme = "light";
  }
  if (params.get("scene") === "chat") state.scene = "chat";
  if (params.get("collapsed") === "1") state.sidebarCollapsed = true;
  if (params.get("hover")) state.hoveredSessionId = params.get("hover");
  if (params.get("menu")) state.openMenuSessionId = params.get("menu");
  renderAll();
  if (params.get("modelMenu") === "1") toggleModelMenu(true);
  if (params.get("modal") === "settings") openSettingsModal();
  if (params.get("modal") === "search") openSearchModal("租约");
  if (params.get("modal") === "pool") openPoolModal();
})();
