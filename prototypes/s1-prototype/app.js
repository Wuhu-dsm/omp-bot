/**
 * omp-bot S1 动态流式工作台主控制器
 * 整合：事件流状态机、8+1 场景演播、聚焦自动收拢、智能吸底、变形主动作键、Input Box 设置与 /btw 流式抽屉
 */
(function bootstrapOmpDynamicPrototype() {
  const DATA = window.OMP_PROTO_DATA;
  const SCENARIOS = window.OMP_SCENARIOS;
  const ChatViews = window.OmpChatViews;
  const PanelViews = window.OmpPanelViews;

  const state = {
    theme: "dark",
    particles: "vivid",
    shimmer: "on",
    navMode: "chat",          // chat | new | schedule | capabilities | events
    activeSessionId: "sess-basic",
    dockOpen: false,
    dockWide: false,
    dockTab: "",              // 没有选中标签时显示打开页
    dockPages: [],
    overviewOpen: false,      // 聊天中默认收起避免遮挡演播，可随时点开
    playbackBarHidden: false,
    reviewView: "uncommitted",
    turnFilterActive: false,
    scrollPinned: true,
    composerText: "",
    slashOpen: false,
    slashActiveIdx: 0,
    activeMode: null,         // null | plan | goal | loop | vibe | precise | pause
    welcomeModel: { model: "claude-opus-4-7", thinking: "深度思考" },
    welcomeDraft: "",
    sideQuestions: [],
    activeBtwId: null,
    scrollTop: 0,
    activeSubagentId: "sub-arch",
    newProjectId: "omp-bot",
    newBranch: "dev",
    newLocationMode: "shared",
    settingsTab: "input",
    settings: {
      queuedMessages: "queue", // "queue" (Follow-up) | "steer" (Send Immediately)
      sendKey: "enter",        // "enter" | "ctrl_enter"
    },
    editorFile: "",
    planNotes: {},
    collapsedProjects: {},
  };

  const $ = (id) => document.getElementById(id);

  function showToast(msg) {
    const el = document.createElement("div");
    el.className = "toast-item";
    el.textContent = msg;
    $("toastStack").replaceChildren(el);
    setTimeout(() => el.remove(), 2800);
  }

  function findSession(id) {
    for (const p of DATA.projects) {
      const s = p.sessions.find((item) => item.id === id);
      if (s) return { project: p, session: s };
    }
    return { project: DATA.projects[0], session: DATA.projects[0].sessions[0] };
  }

  const engine = window.createOmpStreamEngine({
    DATA,
    SCENARIOS,
    getSettings: () => state.settings,
    onUpdate: handleEngineUpdate,
    onPatchDom: handleEnginePatchDom,
    onToast: showToast,
  });

  const ui = { state, DATA, engine, findSession, switchSession, renderAll, renderStageBody, renderRightDock, openModal, closeModal, showToast };
  const workspace = window.createOmpWorkspace({ ...ui, SCENARIOS, updateChatColumn });
  const review = window.createOmpReview(ui);
  const dock = window.createOmpDock({ ...ui, review });
  const splitView = window.createOmpSplitView(state);
  const picker = window.createOmpModelPicker(ui);
  const navigation = window.createOmpNavigation({ ...ui, review });
  let returnFocus;

  function applyThemeAndRunState() {
    const rt = engine.getRuntime(state.activeSessionId);
    const runState = state.navMode === "chat" ? rt.runState : "idle";
    document.documentElement.setAttribute("data-theme", state.theme);
    document.documentElement.setAttribute("data-particles", state.particles);
    document.documentElement.setAttribute("data-shimmer", state.shimmer);
    document.documentElement.setAttribute("data-run-state", runState);
    $("themeIcon").textContent = state.theme === "dark" ? "☀" : "☾";
    window.OmpParticles?.setRunState?.(runState);
    window.OmpParticles?.redraw();
  }

  let scrollRafId = null;
  let lastUserScrollUpAt = -Infinity;
  const chatViewport = new ResizeObserver(() => scheduleSmoothScroll(true));

  function scheduleSmoothScroll(instant = false) {
    const sc = $("chatScroll");
    if (!sc || !state.scrollPinned) {
      updateScrollLatestPill();
      return;
    }
    if (instant) {
      sc.scrollTop = Math.max(0, sc.scrollHeight - sc.clientHeight);
      updateScrollLatestPill();
      return;
    }
    if (scrollRafId) return;
    const chase = () => {
      scrollRafId = null;
      const cur = $("chatScroll");
      if (!cur || !state.scrollPinned) return;
      const target = Math.max(0, cur.scrollHeight - cur.clientHeight);
      const top = cur.scrollTop;
      const step = (target - top) * 0.24;
      // 步长不足一像素时直接贴底，避免滚动量被取整后逐帧空转。
      cur.scrollTop = step < 1 ? target : top + step;
      updateScrollLatestPill();
      if (step >= 1) scrollRafId = requestAnimationFrame(chase);
    };
    scrollRafId = requestAnimationFrame(chase);
  }

  function syncScrollIfPinned() {
    scheduleSmoothScroll(false);
  }

  function updateScrollLatestPill() {
    const pill = $("scrollLatestBtn");
    const sc = $("chatScroll");
    if (!pill || !sc) return;
    const dist = sc.scrollHeight - sc.scrollTop - sc.clientHeight;
    const show = !state.scrollPinned && dist > 48;
    pill.classList.toggle("hidden", !show);
  }

  function handleEnginePatchDom(patch) {
    if (state.navMode !== "chat" || patch.sessionId !== state.activeSessionId) return;
    if (patch.type === "block_text") {
      const el = document.querySelector(`[data-block-text="${patch.blockId}"]`);
      if (el) {
        el.innerHTML = ChatViews.formatRichText(patch.text) + (patch.streaming ? `<span class="stream-caret"></span>` : "");
        if (el.classList.contains("thinking-body")) {
          el.scrollTop = el.scrollHeight;
        }
        syncScrollIfPinned();
      }
    } else if (patch.type === "tool_args") {
      const el = document.querySelector(`[data-tool-args="${patch.blockId}"]`);
      if (el) el.textContent = patch.argsPreview;
    } else if (patch.type === "tool_output") {
      const el = document.querySelector(`[data-tool-output="${patch.blockId}"]`);
      if (el) {
        const text = patch.outputText !== undefined ? patch.outputText : (patch.outputLines || []).join("\n");
        el.innerHTML = ChatViews.esc(text) + (patch.streaming ? `<span class="stream-caret"></span>` : "");
        el.scrollTop = el.scrollHeight;
        syncScrollIfPinned();
      }
      if (patch.byteCounter) {
        const bEl = document.querySelector(`[data-byte-counter="${patch.blockId}"]`);
        if (bEl) bEl.textContent = patch.byteCounter;
      }
    } else if (patch.type === "ttsr_bad") {
      const el = document.querySelector(`[data-ttsr-bad="${patch.blockId}"] code`);
      if (el) { el.textContent = patch.text; syncScrollIfPinned(); }
    } else if (patch.type === "ttsr_good") {
      const el = document.querySelector(`[data-ttsr-good="${patch.blockId}"]`);
      if (el) {
        el.innerHTML = ChatViews.formatRichText(patch.text) + (patch.streaming ? `<span class="stream-caret"></span>` : "");
        syncScrollIfPinned();
      }
    } else if (patch.type === "retry_tick") {
      const secEl = document.querySelector(`[data-retry-sec="${patch.blockId}"]`);
      const fillEl = document.querySelector(`[data-retry-fill="${patch.blockId}"]`);
      if (secEl) secEl.textContent = `${patch.remainingSec.toFixed(1)}s 后自动回退`;
      if (fillEl && patch.totalSec) fillEl.style.width = `${Math.max(0, Math.round((patch.remainingSec / patch.totalSec) * 100))}%`;
    } else if (patch.type === "elapsed") {
      document.querySelectorAll("[data-elapsed-el]").forEach((n) => { n.textContent = `${patch.elapsedSec}s`; });
    }
  }

  function handleEngineUpdate(info) {
    applyThemeAndRunState();
    renderSidebar();
    renderHeaderAndOverview();
    renderPlaybackPill();
    if (state.navMode !== "chat") return;

    const chatMounted = Boolean($("chatColumn"));
    if (info.reason === "jump" || info.reason === "aborted") {
      renderStageBody();
      if (state.dockOpen) renderRightDock();
      return;
    }
    if (!chatMounted) {
      renderStageBody();
      return;
    }

    if (info.reason === "telemetry") {
      updateComposerTelemetryAndChrome();
      return;
    }
    if (info.reason === "queue") {
      updatePinnedDock();
      updateComposerTelemetryAndChrome();
      return;
    }

    // 局部增量更新聊天列、停驻区与底栏，绝不重建输入框！
    updateChatColumn();
    updatePinnedDock();
    updateComposerTelemetryAndChrome();
    if (state.dockOpen && (["subagent", "plan", "review"].includes(state.dockTab) || info.reason === "blocked")) renderRightDock();
    syncScrollIfPinned();
  }

  function switchSession(sessId, forceReplay = false) {
    navigation.sidebar(false);
    workspace.changeSession(sessId, forceReplay);
  }

  function renderSidebar() {
    $("newChatBtn").classList.toggle("active", state.navMode === "new");
    $("navScheduleBtn").classList.toggle("active", state.navMode === "schedule");
    $("navCapBtn").classList.toggle("active", state.navMode === "capabilities");
    $("navEventsBtn").classList.toggle("active", state.navMode === "events");

    const pinned = [];
    DATA.projects.forEach((p) => p.sessions.forEach((s) => { if (s.pinned) pinned.push(s); }));

    let html = `<div class="tree-section-label"><span>置顶场景</span><span class="mono">${pinned.length}</span></div>`;
    pinned.forEach((s) => { html += renderSessionRow(s, false); });

    html += `<div class="tree-section-label"><span>其他会话</span><span class="mono">${DATA.projects.length} 个项目</span></div>`;
    DATA.projects.forEach((p) => {
      const collapsed = Boolean(state.collapsedProjects[p.id]);
      html += `<button class="project-head" data-toggle-project="${p.id}"><span>${collapsed ? "▸" : "▾"}</span><span>📁 ${p.name}</span><span class="project-branch-mini mono">${p.branch}</span></button>`;
      if (!collapsed) p.sessions.forEach((s) => { if (!s.pinned) html += renderSessionRow(s, true); });
    });

    $("sidebarTree").innerHTML = html;
    $("sidebarTree").querySelectorAll("[data-session-id]").forEach((btn) => {
      btn.onclick = () => switchSession(btn.dataset.sessionId);
    });
    $("sidebarTree").querySelectorAll("[data-toggle-project]").forEach((btn) => {
      btn.onclick = () => {
        const pid = btn.dataset.toggleProject;
        state.collapsedProjects[pid] = !state.collapsedProjects[pid];
        renderSidebar();
      };
    });
  }

  function renderSessionRow(s, nested) {
    const active = state.navMode === "chat" && state.activeSessionId === s.id;
    const rt = engine.getRuntime(s.id);
    const dot =
      rt.runState === "running"
        ? "prism"
        : rt.runState === "pause"
          ? "cyan"
          : rt.pendingUi
            ? "amber"
            : rt.playback === "done" || s.status === "done"
              ? "emerald"
              : "idle";
    return `
      <button class="session-item ${nested ? "nested" : ""} ${active ? "active" : ""}" data-session-id="${s.id}" title="${ChatViews.esc(s.title)}" ${active ? 'aria-current="page"' : ""}>
        <span class="pulse-dot ${dot}"></span>
        <span class="session-title">${ChatViews.esc(rt.scenario.title)}</span>
        ${s.importedFromTerminal ? `<span class="import-tag">导入</span>` : ""}
        <span class="session-time">${rt.pendingUi ? "待处理" : rt.playback === "paused" ? "已暂停" : rt.playback === "playing" && !active ? "待续播" : s.time}</span>
      </button>`;
  }

  function renderHeaderAndOverview() {
    const { project, session } = findSession(state.activeSessionId);
    const rt = engine.getRuntime(state.activeSessionId);
    const titles = {
      new: `<span class="crumb-title">新建会话</span><span class="wt-chip mono">独立会话根 · 零越界隔离</span>`,
      schedule: `<span class="crumb-title">定时任务（/schedule）</span><span class="wt-chip mono">Node 控制面托管 · 0 内核等待</span>`,
      capabilities: `<span class="crumb-title">扩展与能力（/mcp · 技能 · 扩展）</span><span class="wt-chip mono">共用 ~/.omp/agent/</span>`,
      events: `<span class="crumb-title">v19.6.0 全量事件与交互原语图鉴</span><span class="wt-chip mono">36 顶层事件 + 13 子事件 + ExtensionUIContext</span>`,
    };
    $("headerBreadcrumb").innerHTML =
      titles[state.navMode] ||
      `<span class="crumb-proj">${project.name}</span><span class="crumb-sep">/</span><span class="crumb-title" title="${ChatViews.esc(session.title)}">${ChatViews.esc(session.title)}</span><span class="wt-chip mono">${session.branch}${session.worktree ? " · " + session.worktree : ""}</span>${session.importedFromTerminal ? `<span class="wt-chip">终端只读导入</span>` : ""}`;

    const waiting = DATA.projects.flatMap((p) => p.sessions).find((s) =>
      (state.navMode !== "chat" || s.id !== state.activeSessionId) && engine.getRuntime(s.id).pendingUi);
    const bg = rt.backgroundPending;
    const target = waiting || (bg && !engine.getRuntime(bg.targetSessionId).hasInitialized && findSession(bg.targetSessionId).session);
    const banner = $("pendingBannerBtn");
    banner.classList.toggle("hidden", !target);
    if (target) {
      $("pendingBannerText").textContent = waiting ? `${engine.getRuntime(target.id).scenario.title} · 待处理` : bg.label;
      banner.title = $("pendingBannerText").textContent;
      banner.setAttribute("aria-label", banner.title);
      banner.dataset.targetSess = target.id;
    }
    for (const id of ["replayStreamBtn", "toggleDockBtn", "overviewBtn"]) {
      $(id).classList.toggle("hidden", state.navMode !== "chat" || (id === "replayStreamBtn" && Boolean(session.snapshot)));
    }
    $("toggleDockBtn").classList.toggle("active", state.dockOpen);
    $("toggleDockBtn").setAttribute("aria-expanded", String(state.dockOpen));
    $("toggleDockBtn").title = state.dockOpen ? "收起右侧工作区" : "打开右侧工作区";
    $("overviewBtn").classList.toggle("active", state.overviewOpen && state.navMode === "chat");

    const ovEl = $("overviewPopover");
    const shouldShowOverview = state.navMode === "chat" && state.overviewOpen;
    ovEl.classList.toggle("hidden", !shouldShowOverview);
    if (shouldShowOverview) {
      ovEl.innerHTML = PanelViews.renderFloatingOverview(state, DATA, rt);
      const closeBtn = $("closeOverviewBtn");
      if (closeBtn) closeBtn.onclick = () => { state.overviewOpen = false; renderHeaderAndOverview(); renderStageBody(); };
      ovEl.querySelectorAll("[data-ov-tab]").forEach((b) => {
        b.onclick = () => { state.dockOpen = true; state.overviewOpen = false; state.dockTab = b.dataset.ovTab; renderAll(); };
      });
      ovEl.querySelectorAll("[data-ov-subagent]").forEach((b) => {
        b.onclick = () => { state.activeSubagentId = b.dataset.ovSubagent; state.dockOpen = true; state.overviewOpen = false; state.dockTab = "subagent"; renderAll(); };
      });
      ovEl.querySelectorAll("[data-ov-btw]").forEach((b) => {
        b.onclick = () => { state.activeBtwId = b.dataset.ovBtw; state.dockOpen = true; state.overviewOpen = false; state.dockTab = "btw"; renderAll(); };
      });
      ovEl.querySelectorAll("[data-ov-artifact]").forEach((b) => {
        b.onclick = () => {
          state.dockOpen = true;
          state.overviewOpen = false;
          if (b.dataset.ovArtifact === "art-spill") {
            state.dockOpen = false;
            renderAll();
            workspace.artifact();
          } else { state.dockTab = "plan"; renderAll(); }
        };
      });
      const goCap = $("ovGoCapBtn");
      if (goCap) goCap.onclick = () => { state.navMode = "capabilities"; state.dockOpen = false; state.overviewOpen = false; renderAll(); };
    }
  }

  function renderPlaybackPill() {
    window.renderOmpPlayback(state, engine, () => switchSession(state.activeSessionId, true));
  }

  function htmlToElement(html) {
    const tpl = document.createElement("template");
    tpl.innerHTML = html.trim();
    return tpl.content.firstElementChild;
  }

  function syncCollapsibleCardInPlace(el, blk) {
    const isOpen = !blk.collapsed;
    el.dataset.open = isOpen ? "true" : "false";
    el.classList.toggle("is-streaming", Boolean(blk.streaming));
    if (blk.kind === "tool") el.classList.toggle("is-settled", !blk.streaming);

    const head = el.querySelector(".collapsible-head");
    if (head) head.setAttribute("aria-expanded", isOpen ? "true" : "false");
    const hint = el.querySelector(".collapse-hint");
    if (hint) {
      hint.textContent = blk.kind === "thinking" ? (isOpen ? "点击收起" : "点击展开推演") : (isOpen ? "收起" : "展开输出");
    }

    if (blk.kind === "thinking") {
      const titleSpan = head?.querySelector("span:first-child");
      if (titleSpan) {
        titleSpan.textContent = blk.streaming ? "✦ 深度思考中…" : `✦ 思考过程 · ${blk.durationSec} 秒`;
      }
      const bodyText = el.querySelector(`[data-block-text="${blk.id}"]`);
      if (bodyText && !blk.streaming) {
        bodyText.innerHTML = ChatViews.formatRichText(blk.text);
      }
    } else if (blk.kind === "tool") {
      const statusHost = head?.firstElementChild;
      if (statusHost) {
        const nextStatus = htmlToElement(
          blk.streaming
            ? `<span class="tool-live-pill"><span class="pulse-dot cyan"></span><span class="mono">执行中</span></span>`
            : `<span class="sub-done-check" style="width:14px;height:14px;font-size:9px">✓</span>`,
        );
        if (nextStatus) statusHost.replaceWith(nextStatus);
      }
      const outEl = el.querySelector(`[data-tool-output="${blk.id}"]`);
      if (outEl && !blk.streaming) {
        const text = blk.outputPartial !== undefined ? blk.outputPartial : blk.outputLines.join("\n");
        outEl.textContent = text;
      }
    }
  }

  function updateChatColumn() {
    const col = $("chatColumn");
    if (!col) return;
    const rt = engine.getRuntime(state.activeSessionId);

    if (!rt.blocks.length) {
      col.innerHTML = ChatViews.renderRuntimeTranscript(state, rt, DATA);
      return;
    }

    // 移除空占位提示
    const emptyHint = col.querySelector("[data-empty-hint]");
    if (emptyHint) emptyHint.remove();

    // 原位更新头部时间/阶段胶囊（避免破坏下方现有节点）
    let headEl = col.querySelector("[data-live-head]");
    const freshHead = htmlToElement(ChatViews.renderSessionHead(rt));
    if (!headEl) {
      col.prepend(freshHead);
    } else {
      headEl.replaceWith(freshHead);
    }

    // 清理已不存在的旧块（例如重播或切换场景）
    const activeIds = new Set(rt.blocks.map((b) => b.id));
    col.querySelectorAll("[data-block-id]").forEach((node) => {
      if (!activeIds.has(node.dataset.blockId)) node.remove();
    });

    // 按块键做精细增量协调：未变更的块 0 DOM 销毁、0 重复入场动画
    let needsBind = false;
    rt.blocks.forEach((blk) => {
      const sig = ChatViews.getBlockSignature(blk, rt);
      const existing = col.querySelector(`[data-block-id="${blk.id}"]`);

      if (!existing) {
        const node = htmlToElement(ChatViews.renderSingleBlock(blk, state, rt, DATA));
        if (node) {
          node.dataset.blockSig = sig;
          col.appendChild(node);
          needsBind = true;
        }
        return;
      }

      if (existing.dataset.blockSig === sig) return;

      // 思考块 / 普通工具块状态切换：原位平滑展开/收拢，不销毁节点！
      if ((blk.kind === "thinking" || (blk.kind === "tool" && !blk.spill)) && existing.dataset.collapsible === blk.kind) {
        syncCollapsibleCardInPlace(existing, blk);
        existing.dataset.blockSig = sig;
        return;
      }

      // 纯文本正文由 streaming -> settled：仅移除尾部光标，保留节点
      if (blk.kind === "text" && existing.querySelector(`[data-block-text="${blk.id}"]`)) {
        const tEl = existing.querySelector(`[data-block-text="${blk.id}"]`);
        tEl.innerHTML = ChatViews.formatRichText(blk.text);
        existing.dataset.blockSig = sig;
        return;
      }

      // 仅替换该变化块本身（如 ttsr 阶段切换 / tool 坍缩成 artifact / compaction 完成）
      const replacement = htmlToElement(ChatViews.renderSingleBlock(blk, state, rt, DATA));
      if (replacement) {
        replacement.dataset.blockSig = sig;
        existing.replaceWith(replacement);
        needsBind = true;
      }
    });

    if (needsBind) bindTranscriptEvents();
  }

  function updatePinnedDock() {
    const wrap = $("pinnedDockWrap");
    if (!wrap) return;
    const rt = engine.getRuntime(state.activeSessionId);
    wrap.innerHTML = ChatViews.renderPinnedDock(state, rt);
    bindPinnedDockEvents();
  }

  function computeComposerActionMeta(rt) {
    const isBusy = rt.playback === "playing" || rt.playback === "paused";
    const hasText = state.composerText.trim().length > 0;
    if (rt.pendingUi) return { kind: "blocked", icon: "↑", cls: "send-prism-btn", title: "请先处理上方待办" };
    if (hasText && state.composerText.startsWith("/")) return { kind: "command", icon: "↑", cls: "send-prism-btn", title: "执行命令" };
    if (isBusy && !hasText) {
      return { kind: "stop", icon: "■", cls: "send-prism-btn morph-stop", title: "中止当前执行 (Esc)" };
    }
    if (isBusy && hasText) {
      if (state.settings.queuedMessages === "steer") {
        return { kind: "steer", icon: "⚡", cls: "send-prism-btn morph-steer", title: "立即插话 (Steer · 按设置)" };
      }
      return { kind: "queue", icon: "↳", cls: "send-prism-btn morph-queue", title: "加入排队追问 (Follow-up · 按设置)" };
    }
    return { kind: "send", icon: "↑", cls: "send-prism-btn", title: "发送指令（或执行 / 命令）" };
  }

  function updateComposerTelemetryAndChrome() {
    const rt = engine.getRuntime(state.activeSessionId);
    const shell = $("composerShell");
    const isBusy = rt.playback === "playing" || rt.playback === "paused";
    const activeModeMeta = state.activeMode ? DATA.modes[state.activeMode] : null;

    if (shell) {
      shell.classList.toggle("shimmer-armed", Boolean(activeModeMeta) || isBusy);
      shell.dataset.running = isBusy ? "true" : "false";
    }

    const actionBtn = $("chatActionBtn");
    if (actionBtn) {
      const meta = computeComposerActionMeta(rt);
      actionBtn.className = meta.cls;
      actionBtn.textContent = meta.icon;
      actionBtn.title = meta.title;
      actionBtn.dataset.actionKind = meta.kind;
      actionBtn.disabled = Boolean(rt.pendingUi) || (meta.kind === "send" && !state.composerText.trim());
      actionBtn.setAttribute("aria-label", meta.title);
      $("chatInput").placeholder = rt.pendingUi ? "可先写草稿，处理上方待办后再发送" : activeModeMeta?.placeholder || "输入消息，按 / 选择命令…";
    }

    picker.update();
  }

  function renderStageBody() {
    picker.close();
    chatViewport.disconnect();
    window.OmpParticles?.setMode(state.navMode === "new" ? "hero" : "workbench");
    window.OmpPiSculpture?.unmount();
    if (state.navMode === "new") {
      $("stageBody").innerHTML = ChatViews.renderWelcome(state, DATA);
      window.OmpPiSculpture?.mount($("piHeroCanvas"));
      bindWelcomeEvents();
      picker.update();
      return;
    }
    if (state.navMode === "schedule" || state.navMode === "capabilities") {
      $("stageBody").innerHTML = state.navMode === "schedule" ? PanelViews.renderSchedulePage(DATA) : PanelViews.renderCapabilitiesPage(DATA);
      navigation.auxiliary(state.navMode);
      return;
    }
    if (state.navMode === "events") {
      $("stageBody").innerHTML = PanelViews.renderEventsCatalog(DATA);
      $("jumpLiveStreamBtn").onclick = () => switchSession("sess-stream", true);
      $("stageBody").querySelectorAll("[data-jump-demo-sess]").forEach((b) => {
        b.onclick = () => switchSession(b.dataset.jumpDemoSess, true);
      });
      return;
    }

    const { session } = findSession(state.activeSessionId);
    const rt = engine.getRuntime(state.activeSessionId);
    const activeModeMeta = state.activeMode ? DATA.modes[state.activeMode] : null;
    const shiftClass = !state.dockOpen && state.overviewOpen ? "with-floating-overview" : "";
    const actionMeta = computeComposerActionMeta(rt);
    const isBusy = rt.playback === "playing" || rt.playback === "paused";

    $("stageBody").innerHTML = `
      <div class="chat-scroll ${shiftClass}" id="chatScroll">
        <div class="chat-column" id="chatColumn">${ChatViews.renderRuntimeTranscript(state, rt, DATA)}</div>
      </div>

      <button class="scroll-latest-pill hidden" id="scrollLatestBtn" type="button">↓ 回到最新输出</button>

      <div class="pinned-dock-wrap ${shiftClass}" id="pinnedDockWrap">
        ${ChatViews.renderPinnedDock(state, rt)}
      </div>

      <div class="composer-dock ${shiftClass}">
        <div class="composer-wrap">
          <div class="slash-popover hidden" id="slashPopover"></div>
          <div class="composer-shell ${activeModeMeta || isBusy ? "shimmer-armed" : ""}" id="composerShell" data-running="${isBusy ? "true" : "false"}">
            <div class="composer-inner">
              <textarea class="composer-input" id="chatInput" aria-label="会话消息">${PanelViews.escapeHtml(state.composerText)}</textarea>
              <div class="composer-bar">
                <div class="composer-left">
                  <button class="icon-btn sm" id="attachBtn" title="附加文件、图片或上下文">＋</button>
                  <span class="perm-label ${session.permission === "完全访问" ? "perm-full" : ""}">${session.permission || "自动放行"}</span>
                  ${
                    activeModeMeta
                      ? `<span class="composer-mode-sep">|</span>
                         <button class="mode-active-pill" id="exitActiveModeBtn" title="点击退出「${activeModeMeta.label}」模式">
                           <span>${activeModeMeta.icon}</span>
                           <span>${activeModeMeta.label}</span>
                           <span class="mode-x">×</span>
                         </button>`
                      : ""
                  }
                </div>
                <div class="composer-right">
                  <button class="model-trigger" id="modelTrigger" aria-haspopup="dialog" aria-expanded="false"></button>
                  <button class="${actionMeta.cls}" id="chatActionBtn" data-action-kind="${actionMeta.kind}" title="${actionMeta.title}">${actionMeta.icon}</button>
                </div>
              </div>
            </div>
          </div>
          <div class="slash-inline-hint hidden" id="btwInlineHint">
            <span>💬 在 <code>/btw</code> 后输入旁路问题，按发送直接在右侧抽屉流式展开回答</span>
          </div>
        </div>
      </div>`;

    rt.blocks.forEach((blk) => {
      const node = $("chatColumn")?.querySelector(`[data-block-id="${blk.id}"]`);
      if (node) node.dataset.blockSig = ChatViews.getBlockSignature(blk, rt);
    });
    updateComposerTelemetryAndChrome();
    bindTranscriptEvents();
    bindPinnedDockEvents();
    bindComposerAndScrollEvents();
    updateSlashMenu();
    if (!state.scrollPinned) $("chatScroll").scrollTop = state.scrollTop;
    chatViewport.observe($("chatScroll"));
  }

  function updateSlashMenu() {
    const pop = $("slashPopover");
    const btwHint = $("btwInlineHint");
    if (!pop) return;

    const val = state.composerText;
    const isBtwTyping = /^\/btw(\s+.*)?$/i.test(val);
    if (btwHint) btwHint.classList.toggle("hidden", !isBtwTyping);

    if (engine.getRuntime(state.activeSessionId).pendingUi || !val.startsWith("/") || val.includes(" ")) {
      state.slashOpen = false;
      pop.classList.add("hidden");
      return;
    }

    const q = val.slice(1).split(/\s+/)[0].toLowerCase();
    const matches = DATA.slashCommands.filter((c) => c.cmd.startsWith(q) || c.desc.includes(q));
    if (matches.length === 0) {
      state.slashOpen = false;
      pop.classList.add("hidden");
      return;
    }

    state.slashOpen = true;
    state.slashActiveIdx = Math.min(state.slashActiveIdx, matches.length - 1);
    pop.classList.remove("hidden");
    pop.innerHTML = matches
      .map(
        (c, idx) => `
      <button class="slash-item ${idx === state.slashActiveIdx ? "active" : ""}" data-pick-slash="${c.cmd}">
        <span class="slash-ico">${c.icon}</span>
        <span class="slash-cmd mono">${c.cmd}</span>
        <span class="slash-desc">${c.desc}</span>
      </button>`,
      )
      .join("");

    pop.querySelector(".active")?.scrollIntoView({ block: "nearest" });
    pop.querySelectorAll("[data-pick-slash]").forEach((btn) => {
      btn.onclick = () => executeSlashCommand(btn.dataset.pickSlash);
    });
  }

  function streamBtwText(sq, fullAnswer, targetObj) {
    let pos = 0;
    let lastTs = performance.now();
    let budget = 0;
    targetObj.streaming = true;

    function frame(now) {
      if (!state.dockOpen || state.dockTab !== "btw" || state.activeBtwId !== sq.id) {
        targetObj["a" in targetObj ? "a" : "answer"] = fullAnswer;
        targetObj.streaming = false;
        return;
      }
      const dt = Math.min(0.06, Math.max(0.004, (now - lastTs) / 1000));
      lastTs = now;
      budget += dt * 115;
      const step = Math.floor(budget);
      if (step >= 1) {
        budget -= step;
        pos = Math.min(fullAnswer.length, pos + step);
        if ("answer" in targetObj) targetObj.answer = fullAnswer.slice(0, pos);
        if ("a" in targetObj) targetObj.a = fullAnswer.slice(0, pos);

        // 原位更新旁路文本节点，避免每秒重建右侧抽屉输入框
        const ansEl = targetObj === sq ? $("btwAnswerBody") : document.querySelector(`[data-btw-follow="${sq.followUps.indexOf(targetObj)}"]`);
        if (ansEl) ansEl.innerHTML = PanelViews.formatInlineMd(fullAnswer.slice(0, pos)) + (pos < fullAnswer.length ? `<span class="stream-caret"></span>` : "");
      }
      if (pos >= fullAnswer.length) targetObj.streaming = false;
      else requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  function executeSlashCommand(cmd, argText = "") {
    if (engine.getRuntime(state.activeSessionId).pendingUi) return;
    if (!DATA.slashCommands.some((item) => item.cmd === cmd)) { showToast("未找到这条命令，输入 / 查看可用命令"); return; }
    if (cmd === "btw") {
      if (!argText.trim()) {
        state.composerText = "/btw ";
        const inp = $("chatInput");
        if (inp) { inp.value = "/btw "; inp.focus(); }
        updateSlashMenu();
        updateComposerTelemetryAndChrome();
        return;
      }
      const newId = "btw-" + Date.now();
      const { session } = findSession(state.activeSessionId);
      const cleanQ = argText.trim();
      const fullAns = `（旁路快问独立流式回答，不污染主会话上下文）关于「${cleanQ}」：已基于当前会话只读上下文快速核对完成，主会话任务仍在原轨道继续推进，未产生任何打断。`;
      const sq = {
        id: newId,
        title: cleanQ.length > 14 ? cleanQ.slice(0, 14) + "…" : cleanQ,
        sourceTurn: session.title,
        originId: engine.getRuntime(session.id).blocks.findLast((b) => b.kind === "user")?.id,
        question: cleanQ,
        answer: "",
        streaming: true,
        time: "刚刚",
        followUps: [],
      };
      state.sideQuestions.unshift(sq);
      state.activeBtwId = newId;
      state.composerText = "";
      state.slashOpen = false;
      state.dockOpen = true;
      state.overviewOpen = false;
      state.dockTab = "btw";
      renderAll();
      streamBtwText(sq, fullAns, sq);
      return;
    }

    if (DATA.modes[cmd]) {
      state.activeMode = cmd;
      state.composerText = "";
      state.slashOpen = false;
      if (cmd === "plan" || cmd === "loop") {
        state.activeMode = null;
        switchSession(cmd === "plan" ? "sess-plan" : "sess-loop-advisor", true);
        return;
      }
      if (cmd === "pause") {
        if (engine.getRuntime(state.activeSessionId).playback !== "playing") { state.activeMode = null; renderAll(); showToast("当前没有正在演播的任务"); return; }
        engine.pausePlayback();
        state.activeMode = null;
        state.playbackBarHidden = false;
        renderAll();
        return;
      }
      renderAll();
      showToast(`已开启「${DATA.modes[cmd].label}」模式`);
      return;
    }

    state.composerText = "";
    state.slashOpen = false;
    if (cmd === "schedule") { state.navMode = "schedule"; state.dockOpen = false; }
    else if (cmd === "mcp") { state.navMode = "capabilities"; state.dockOpen = false; }
    else if (cmd === "secrets") { state.settingsTab = "secrets"; openSettingsModal(); }
    else if (cmd === "compact") {
      const rt = engine.getRuntime(state.activeSessionId);
      const before = rt.telemetry.contextUsed;
      rt.telemetry.contextUsed = Math.round(before * 0.6);
      rt.blocks.push({ id: `manual-${rt.blocks.length}`, kind: "notice", code: "手动压缩", text: `上下文已由 ${before} 降至 ${rt.telemetry.contextUsed} 个词元` });
    }
    else if (cmd === "wt") { state.navMode = "new"; state.newLocationMode = "worktree"; state.dockOpen = false; }
    renderAll();
  }

  function handleComposerSubmit() {
    const rt = engine.getRuntime(state.activeSessionId);
    const meta = computeComposerActionMeta(rt);
    if (rt.pendingUi) { document.querySelector(".pinned-card")?.focus(); return; }
    if (meta.kind === "stop") {
      engine.abortCurrentRun();
      return;
    }
    const raw = state.composerText.trim();
    if (!raw) return;
    if (raw.startsWith("/")) {
      const m = raw.match(/^\/([a-z-]+)(?:\s+([\s\S]+))?$/i);
      if (m) {
        executeSlashCommand(m[1].toLowerCase(), m[2] || "");
        return;
      }
    }
    state.composerText = "";
    const inp = $("chatInput");
    if (inp) inp.value = "";
    updateSlashMenu();
    updateComposerTelemetryAndChrome();
    state.scrollPinned = true;
    engine.submitUserMessage(raw);
  }

  function bindWelcomeEvents() {
    const proj = DATA.projects.find((p) => p.id === state.newProjectId) || DATA.projects[0];
    $("newProjSel").onchange = (e) => {
      state.newProjectId = e.target.value;
      state.newBranch = DATA.projects.find((p) => p.id === state.newProjectId).branch;
      renderStageBody();
    };
    $("newBranchSel").onchange = (e) => {
      if (proj.runningCount > 0 && state.newLocationMode === "shared" && e.target.value !== proj.branch) {
        showToast("当前目录有活跃会话占用 dev 分支，已按 S1-04 保护目录并引导新建独立工作树");
        state.newLocationMode = "worktree";
      }
      state.newBranch = e.target.value;
      renderStageBody();
    };
    $("stageBody").querySelectorAll("[data-loc]").forEach((b) => { b.onclick = () => { state.newLocationMode = b.dataset.loc; renderStageBody(); }; });
    const sw = $("switchToWtBtn");
    if (sw) sw.onclick = () => { state.newLocationMode = "worktree"; renderStageBody(); };
    $("welcomeImportBtn").onclick = openImportModal;
    $("welcomeSendBtn").onclick = workspace.launch;
    const wi = $("welcomeInput");
    $("welcomeAttachBtn").onclick = () => workspace.attach(wi);
    if (wi) {
      wi.oninput = () => { state.welcomeDraft = wi.value; $("welcomeSendBtn").disabled = !wi.value.trim(); };
      wi.oninput();
      wi.onkeydown = (e) => {
        if (e.isComposing) return;
        const trigger =
          state.settings.sendKey === "ctrl_enter"
            ? e.key === "Enter" && (e.ctrlKey || e.metaKey)
            : e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey;
        if (trigger) {
          e.preventDefault();
          workspace.launch();
        }
      };
    }
  }

  function bindTranscriptEvents() {
    const col = $("chatColumn");
    if (!col) return;
    col.querySelectorAll("[data-collapsible]").forEach((card) => {
      const head = card.querySelector(".collapsible-head");
      if (!head) return;
      head.onclick = () => {
        const nextOpen = card.dataset.open !== "true";
        card.dataset.open = nextOpen ? "true" : "false";
        head.setAttribute("aria-expanded", nextOpen ? "true" : "false");
        engine.togglePinBlock(card.dataset.blockId, nextOpen);
        if (nextOpen && card.dataset.collapsible === "turn_diff") scheduleSmoothScroll(true);
        const hint = card.querySelector(".collapse-hint");
        if (hint) hint.textContent = card.dataset.collapsible === "thinking"
          ? (nextOpen ? "点击收起" : "点击展开推演")
          : (nextOpen ? "收起" : "展开输出");
      };
    });
    col.querySelectorAll("[data-open-subagent]").forEach((b) => {
      b.onclick = () => { state.activeSubagentId = b.dataset.openSubagent; state.dockOpen = true; state.overviewOpen = false; state.dockTab = "subagent"; renderAll(); };
    });
    col.querySelectorAll("[data-jump-turn-review], [data-turn-file]").forEach((b) => { b.onclick = review.openTurn; });
    col.querySelectorAll("[data-rewind]").forEach((b) => {
      b.onclick = () => openRewindModal(b.dataset.rewind === "pre-import", Number(b.closest(".turn-user")?.querySelector("[data-fork]").dataset.fork) || col.querySelectorAll(".turn-user").length);
    });
    col.querySelectorAll("[data-fork]").forEach((b) => { b.onclick = () => openForkModal(Number(b.dataset.fork)); });
    col.querySelectorAll("[data-replay-curr]").forEach((b) => { b.onclick = () => engine.startOrResume(state.activeSessionId, true); });
    col.querySelectorAll("[data-inspect-artifact]").forEach((b) => { b.onclick = workspace.artifact; });
    col.querySelectorAll("[data-inline-plan-note]").forEach((b) => { b.onclick = () => workspace.annotate(b.dataset.inlinePlanNote); });
    const cp = $("copyPlanBtn"); if (cp) cp.onclick = workspace.copyPlan;
    const ep = $("expandPlanDockBtn"); if (ep) ep.onclick = () => { state.dockOpen = true; state.overviewOpen = false; state.dockTab = "plan"; renderAll(); };
  }

  function bindPinnedDockEvents() {
    window.bindOmpDecisions({ engine, state, renderAll, showToast, requestText: workspace.requestText });
    if (engine.getRuntime(state.activeSessionId).pendingUi) updateSlashMenu();
  }

  function bindComposerAndScrollEvents() {
    const sc = $("chatScroll");
    if (sc) {
      sc.tabIndex = 0;
      sc.setAttribute("aria-label", "会话记录");
      sc.addEventListener("keydown", (event) => {
        if (["PageUp", "Home", "ArrowUp"].includes(event.key)) {
          lastUserScrollUpAt = performance.now();
          state.scrollPinned = false;
        }
      });
      sc.addEventListener("touchmove", () => { lastUserScrollUpAt = performance.now(); }, { passive: true });
      // 仅识别真实的用户上滑意图，绝不因增量长高误判脱锁。
      sc.addEventListener(
        "wheel",
        (e) => {
          if (e.deltaY < 0) {
            lastUserScrollUpAt = performance.now();
            state.scrollPinned = false;
            if (scrollRafId) { cancelAnimationFrame(scrollRafId); scrollRafId = null; }
            updateScrollLatestPill();
          } else if (e.deltaY > 0) {
            const dist = sc.scrollHeight - sc.scrollTop - sc.clientHeight;
            if (dist <= 36) {
              state.scrollPinned = true;
              updateScrollLatestPill();
            }
          }
        },
        { passive: true },
      );
      lastUserScrollUpAt = -Infinity;
      sc.addEventListener("pointerdown", (e) => {
        if (e.target === sc) lastUserScrollUpAt = performance.now();
      }, { passive: true });
      sc.onscroll = () => {
        if (!sc.isConnected) return;
        state.scrollTop = sc.scrollTop;
        const dist = sc.scrollHeight - sc.scrollTop - sc.clientHeight;
        if (dist <= 28) {
          state.scrollPinned = true;
        } else if (performance.now() - lastUserScrollUpAt < 320 && dist > 48) {
          state.scrollPinned = false;
        }
        updateScrollLatestPill();
      };
    }
    const latestBtn = $("scrollLatestBtn");
    if (latestBtn) {
      latestBtn.onclick = () => {
        state.scrollPinned = true;
        scheduleSmoothScroll(false);
        updateScrollLatestPill();
      };
    }

    const bindClick = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
    bindClick("attachBtn", () => workspace.attach($("chatInput")));
    bindClick("exitActiveModeBtn", () => { state.activeMode = null; renderStageBody(); showToast("已退出当前模式"); });
    bindClick("chatActionBtn", handleComposerSubmit);

    const inp = $("chatInput");
    if (inp) {
      inp.oninput = (e) => {
        state.composerText = e.target.value;
        state.slashActiveIdx = 0;
        updateSlashMenu();
        updateComposerTelemetryAndChrome();
      };
      inp.onkeydown = (e) => {
        if (e.isComposing) return;
        if (state.slashOpen && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
          e.preventDefault();
          const items = $("slashPopover").querySelectorAll("[data-pick-slash]");
          if (items.length) {
            state.slashActiveIdx = (state.slashActiveIdx + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
            updateSlashMenu();
          }
          return;
        }
        if (e.key === "Escape") {
          if (state.slashOpen) {
            e.preventDefault();
            state.slashOpen = false;
            $("slashPopover").classList.add("hidden");
            return;
          }
        }
        const isSendTrigger =
          state.settings.sendKey === "ctrl_enter"
            ? e.key === "Enter" && (e.ctrlKey || e.metaKey)
            : e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey;

        if (isSendTrigger) {
          e.preventDefault();
          if (!state.composerText.trim()) return;
          if (state.slashOpen && !state.composerText.includes(" ")) {
            const activeItem = $("slashPopover").querySelector(".slash-item.active");
            if (activeItem) {
              executeSlashCommand(activeItem.dataset.pickSlash);
              return;
            }
          }
          handleComposerSubmit();
        }
      };
    }
  }

  function renderRightDock() {
    splitView.sync();
    if (!state.dockOpen) {
      $("dockContent").replaceChildren();
      return;
    }

    const rt = engine.getRuntime(state.activeSessionId);
    const sq = state.sideQuestions.find((q) => q.id === state.activeBtwId) || state.sideQuestions[0];
    if (!dock.render(rt)) return;
    if (state.dockTab === "review" || state.dockTab === "editor") {
      review.render();
    } else if (state.dockTab === "terminal") {
      $("dockContent").innerHTML = PanelViews.renderDockTerminal(findSession(state.activeSessionId).session, review.files());
    } else if (state.dockTab === "btw") {
      $("dockContent").innerHTML = PanelViews.renderDockBtw(state);
      const jumpBtn = $("jumpBtwOriginBtn");
      if (jumpBtn) jumpBtn.onclick = () => {
        state.dockOpen = false;
        renderAll();
        state.scrollPinned = false;
        const node = $("chatColumn").querySelector(`[data-block-id="${sq.originId || "u-0"}"]`);
        if (node) { node.scrollIntoView({ block: "center" }); node.querySelector("button")?.focus({ preventScroll: true }); }
        else showToast("原轮次已不在当前记录中");
      };
      const newBtn = $("newBtwHintBtn");
      if (newBtn) newBtn.onclick = () => {
        if (state.composerText.trim()) { showToast("请先处理输入区的草稿"); return; }
        state.composerText = "/btw ";
        state.dockOpen = false;
        renderAll();
        $("chatInput")?.focus();
      };
      const delBtn = $("deleteBtwBtn");
      if (delBtn) delBtn.onclick = () => {
        state.sideQuestions = state.sideQuestions.filter((q) => q.id !== state.activeBtwId);
        dock.closeCurrent();
      };
      const sendFollow = () => {
        const inp = $("btwFollowUpInput");
        const txt = (inp?.value || "").trim();
        if (!txt) return;
        const target = state.sideQuestions.find((q) => q.id === state.activeBtwId);
        if (target) {
          const item = { q: txt, a: "", streaming: true };
          target.followUps.push(item);
          target.draft = "";
          renderRightDock();
          $("btwFollowUpInput").focus();
          const sc = document.querySelector(".btw-drawer-body");
          sc.scrollTop = sc.scrollHeight;
          streamBtwText(target, `旁路追问已流式响应：「${txt}」——全程隔离在独立旁路线程，主会话上下文零污染。`, item);
        }
      };
      const fBtn = $("sendBtwFollowUpBtn");
      if (fBtn) fBtn.onclick = sendFollow;
      const fInp = $("btwFollowUpInput");
      if (fInp) {
        fInp.value = sq.draft || "";
        fInp.oninput = () => { sq.draft = fInp.value; };
        fInp.onkeydown = (e) => { if (!e.isComposing && e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendFollow(); } };
      }
    } else if (state.dockTab === "subagent") {
      $("dockContent").innerHTML = PanelViews.renderDockSubagent(state, DATA, rt);
      $("dockContent").querySelectorAll("[data-switch-subagent]").forEach((b) => {
        b.onclick = () => { state.activeSubagentId = b.dataset.switchSubagent; renderRightDock(); };
      });
    } else {
      $("dockContent").innerHTML = PanelViews.renderDockPlan(state, rt.blocks.find((b) => b.kind === "plan_doc"), rt.pendingUi?.kind === "plan_confirm");
      const ap = $("approvePlanFromDockBtn");
      if (ap) ap.onclick = () => $("confirmExecPlanBtn").click();
      $("dockContent").querySelectorAll("[data-add-note]").forEach((btn) => {
        btn.onclick = () => workspace.annotate(btn.dataset.addNote);
      });
    }
  }

  function openModal(html, compact = false) {
    $("modalShell").classList.toggle("compact", compact);
    $("modalShell").innerHTML = html;
    if ($("modalBackdrop").classList.contains("hidden")) returnFocus = document.activeElement;
    $("modalBackdrop").classList.remove("hidden");
    $("appShell").inert = true;
    $("modalShell").querySelector("button:not([disabled]), input, textarea")?.focus();
  }
  function closeModal() {
    $("modalBackdrop").classList.add("hidden");
    $("appShell").inert = false;
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    returnFocus = null;
  }

  function openRewindModal(isPreImport, turn = 1) {
    if (engine.getRuntime(state.activeSessionId).pendingUi) { showToast("请先处理当前待办"); return; }
    openModal(
      `<div style="padding:18px 20px;display:flex;flex-direction:column;gap:12px">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <strong style="font-size:15px">撤回到此消息前（S1-07）</strong>
          <button class="icon-btn sm" id="closeModalBtn">✕</button>
        </div>
        <div class="dim" style="font-size:12.5px">保留此消息之前的对话状态，回退本消息及其所有后续轮次。不重写 Git 历史，不撤销外部命令副作用。</div>
        <div class="card" style="padding:10px 12px;font-size:12px">
          <div>将撤回第 ${turn} 轮及之后的对话。原型只演示快照选择，不修改实际文件。</div>
        </div>
        <label style="display:flex;align-items:flex-start;gap:8px;font-size:12.5px;${isPreImport ? "opacity:0.55;cursor:not-allowed" : "cursor:pointer"}">
          <input type="checkbox" ${isPreImport ? "disabled" : "checked"} style="margin-top:3px" />
          <span><strong>同时还原受影响文件</strong><br/><span class="dim" style="font-size:11.5px">${
            isPreImport
              ? "不可用：该节点位于「从终端导入」之前，缺失桌面轮次快照，仅可撤回对话上下文。"
              : "单次确认：保留勾选即接受还原可能覆盖之后已保存的手改或其他并发会话改动；取消勾选则仅撤回对话、磁盘不动。"
          }</span></span>
        </label>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button class="btn" id="cancelRewindBtn">取消</button>
          <button class="btn btn-prism" id="confirmRewindBtn">${isPreImport ? "仅撤回对话" : "确认撤回"}</button>
        </div>
      </div>`,
      true,
    );
    $("closeModalBtn").onclick = closeModal;
    $("cancelRewindBtn").onclick = closeModal;
    $("confirmRewindBtn").onclick = () => {
      const restore = $("modalShell").querySelector("input").checked;
      closeModal();
      engine.rewind(turn);
      renderAll();
      showToast(restore ? "已撤回并移除本轮演示快照" : "已撤回对话，工作区不变");
    };
  }

  function openForkModal(turnNum) {
    openModal(
      `<div style="padding:18px 20px;display:flex;flex-direction:column;gap:12px">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <strong style="font-size:15px">从第 ${turnNum} 轮发起会话分叉（S1-07）</strong>
          <button class="icon-btn sm" id="closeModalBtn">✕</button>
        </div>
        <div class="shared-warn-bar" style="margin:0">
          <span>明示代码版本：新会话<strong>对话截止到第 ${turnNum} 轮</strong>，工作区<strong>代码包含此后至今的当前改动</strong>。</span>
        </div>
        <div class="card" style="padding:10px 12px;display:flex;flex-direction:column;gap:8px">
          <label class="radio-row"><input type="radio" name="forkTarget" checked /><span><strong>在原文件夹分叉</strong><div class="dim" style="font-size:11.5px">仅改变新会话对话上下文，不修改原目录文件。</div></span></label>
          <label class="radio-row"><input type="radio" name="forkTarget" /><span><strong>新建 Git 工作树并复制当前代码</strong><div class="dim" style="font-size:11.5px">复制当前已暂存、未暂存与未跟踪改动到新工作树，原目录不动。</div></span></label>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button class="btn" id="cancelForkBtn">取消</button>
          <button class="btn btn-prism" id="confirmForkBtn">创建分叉会话</button>
        </div>
      </div>`,
      true,
    );
    $("closeModalBtn").onclick = closeModal;
    $("cancelForkBtn").onclick = closeModal;
    $("confirmForkBtn").onclick = () => {
      const ownTree = $("modalShell").querySelectorAll("input")[1].checked;
      closeModal();
      workspace.fork(turnNum, ownTree);
    };
  }

  function openImportModal() {
    openModal(
      `<div style="padding:18px 20px;display:flex;flex-direction:column;gap:12px">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <strong style="font-size:15px">从外部终端导入历史会话（S1-02 / S1-09）</strong>
          <button class="icon-btn sm" id="closeModalBtn">✕</button>
        </div>
        <div class="dim" style="font-size:12.5px">只读扫描外部终端 <span class="mono">~/.omp/agent/sessions/</span>，经 <code>SessionManager.forkFrom</code> 拷贝到 GUI 独立目录并生成全新 ID，绝不修改原文件。</div>
        <div class="card" style="padding:10px 12px">
          <div class="card-row">
            <div><strong>omp-bot · 排查 Windows 句柄释放</strong><div class="dim mono" style="font-size:11px">兼容 v19.6.0 · 14 轮 · 2 小时前</div></div>
            <button class="btn btn-prism" id="doImportBtn">只读导入</button>
          </div>
          <div class="card-row">
            <div><strong>lab-next · 外部终端升级版会话</strong><div class="dim mono" style="font-size:11px;color:var(--diff-del-fg)">版本不兼容（v20.x 新格式，按 S1-09 只读阻断）</div></div>
            <button class="btn" disabled style="opacity:0.45">已阻断</button>
          </div>
        </div>
      </div>`,
      true,
    );
    $("closeModalBtn").onclick = closeModal;
    $("doImportBtn").onclick = () => { closeModal(); switchSession("sess-imported"); showToast("已打开只读导入示例，原文件不受影响"); };
  }

  function openWorkerPoolModal() {
    openModal(
      `<div style="padding:18px 20px;display:flex;flex-direction:column;gap:12px">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <strong style="font-size:15px">运行内核与内存闭环状态（Q4 五杠杆）</strong>
          <button class="icon-btn sm" id="closeModalBtn">✕</button>
        </div>
        <div class="card" style="padding:10px 12px;font-size:12px">
          <div class="card-row"><span>历史浏览 / 审查 / 终端 / /schedule 等待期</span><strong class="mono" style="color:var(--prism-cyan-ink)">0 个内核 · 0 MiB</strong></div>
          <div class="card-row"><span>活跃执行：受管流式会话</span><strong class="mono">1 个预打包 Bun 内核 · 297 MiB</strong></div>
          <div class="card-row"><span>并发软上限 / 空闲安全休眠 TTL</span><strong class="mono">上限 3 · 45 秒自动回收</strong></div>
          <div class="card-row"><span>双维度准入（物理内存 + Windows Commit）</span><strong class="mono" style="color:var(--diff-add-fg)">健康 · 剩余 2 并发槽</strong></div>
          <div class="card-row"><span>控制面 omp-botd（只读索引 + 写锁 + 定时唤醒）</span><strong class="mono">Node 24 · 61 MiB</strong></div>
        </div>
      </div>`,
      true,
    );
    $("closeModalBtn").onclick = closeModal;
  }

  function openSettingsModal() {
    const tabs = [
      { id: "input", label: "输入与队列" },
      { id: "appearance", label: "外观与粒子流光" },
      { id: "models", label: "模型与登录 (/login)" },
      { id: "secrets", label: "密钥管理 (/secrets)" },
      { id: "scope", label: "生效配置与范围 (S1-08)" },
      { id: "runtime", label: "内核基线与并发 (Q4)" },
    ];
    let body = "";
    if (state.settingsTab === "input") {
      body = `
        <h3 style="margin:0">输入与队列</h3>
        <div class="card">
          <div class="card-row">
            <div>
              <strong>运行中发送消息</strong>
              <div class="dim" style="font-size:12px">等本轮结束再发送，或立即改变执行方向。</div>
            </div>
            <div class="seg-pill">
              <button class="seg-opt ${state.settings.queuedMessages === "queue" ? "active" : ""}" data-set-queued="queue">排队追问</button>
              <button class="seg-opt ${state.settings.queuedMessages === "steer" ? "active" : ""}" data-set-queued="steer">立即插话</button>
            </div>
          </div>
          <div class="card-row">
            <div>
              <strong>发送快捷键</strong>
              <div class="dim" style="font-size:12px">选择在聊天输入编辑框中触发发送消息的快捷键</div>
            </div>
            <div class="seg-pill">
              <button class="seg-opt ${state.settings.sendKey === "enter" ? "active" : ""}" data-set-sendkey="enter">Enter</button>
              <button class="seg-opt ${state.settings.sendKey === "ctrl_enter" ? "active" : ""}" data-set-sendkey="ctrl_enter">Ctrl+Enter</button>
            </div>
          </div>
        </div>
        <div class="dim" style="font-size:12px">运行时，空草稿显示停止按钮。输入内容后，按钮会变为排队或插话。按 Shift+Enter 换行。</div>`;
    } else if (state.settingsTab === "appearance") {
      body = `
        <h3 style="margin:0">外观与全工作台 GPU 粒子流光</h3>
        <div class="card">
          <div class="card-row">
            <div><strong>界面主题</strong><div class="dim" style="font-size:12px">同步支持 OMP 曜石深色与 Antigravity 纯白浅色两套完整色盘</div></div>
            <div class="seg-pill">
              <button class="seg-opt ${state.theme === "dark" ? "active" : ""}" data-set-theme="dark">深色</button>
              <button class="seg-opt ${state.theme === "light" ? "active" : ""}" data-set-theme="light">浅色</button>
            </div>
          </div>
          <div class="card-row">
            <div><strong>月面与星尘</strong><div class="dim" style="font-size:12px">深色显示月面与 28,000 颗星尘，浅色仅保留静态光晕。</div></div>
            <div class="seg-pill">
              <button class="seg-opt ${state.particles === "vivid" ? "active" : ""}" data-set-particles="vivid">现象级</button>
              <button class="seg-opt ${state.particles === "subtle" ? "active" : ""}" data-set-particles="subtle">克制</button>
              <button class="seg-opt ${state.particles === "off" ? "active" : ""}" data-set-particles="off">关闭</button>
            </div>
          </div>
          <div class="card-row">
            <div><strong>棱镜流光动效</strong><div class="dim" style="font-size:12px">控制执行中流式卡片、焦点输入框与顶栏光束扫掠动效</div></div>
            <div class="seg-pill">
              <button class="seg-opt ${state.shimmer === "on" ? "active" : ""}" data-set-shimmer="on">开启</button>
              <button class="seg-opt ${state.shimmer === "off" ? "active" : ""}" data-set-shimmer="off">静态</button>
            </div>
          </div>
        </div>`;
    } else if (state.settingsTab === "models") {
      body = `
        <h3 style="margin:0">模型与 36 家提供商登录（/login）</h3>
        <div class="dim" style="font-size:12px">共用 <code>~/.omp/agent/agent.db</code> 认证态，接管原生 <code>oauth.login</code> 的 <code>onAuth</code> / <code>onPrompt</code> 回调，禁明文回填。</div>
        <div class="card">
          <div class="card-row"><span><strong>Anthropic (Claude)</strong> · OAuth 已连接</span><span class="wt-chip mono">[REDACTED]</span></div>
          <div class="card-row"><span><strong>OpenAI Codex</strong> · OAuth 已连接</span><span class="wt-chip mono">[REDACTED]</span></div>
          <div class="card-row"><span><strong>Google Gemini / Vertex</strong> · 未登录</span><span class="dim">演示不发起授权</span></div>
        </div>`;
    } else if (state.settingsTab === "secrets") {
      body = `
        <h3 style="margin:0">命名密钥管理（/secrets）</h3>
        <div class="dim" style="font-size:12px">基于 <code>userSecretStore</code> 与 <code>obfuscator</code> 脱敏保护；对话与日志中自动替换为 <code>[REDACTED]</code>。</div>
        <div class="card">
          <div class="card-row"><span class="mono">GITHUB_TOKEN</span><span class="mono dim">[REDACTED] · 仅写入不回显</span></div>
          <div class="card-row"><span class="mono">FEISHU_APP_SECRET</span><span class="mono dim">[REDACTED] · 仅写入不回显</span></div>
        </div>`;
    } else if (state.settingsTab === "scope") {
      body = `
        <h3 style="margin:0">生效配置与原生写入范围（S1-08）</h3>
        <div class="shared-warn-bar" style="margin:0">
          <span><strong>覆盖透明提示：</strong>全局 <code>steeringMode</code> 已保存为 <code>all</code>（同时影响外部终端），但当前项目 <code>.omp/config.yml</code> 将其覆盖为 <code>one-at-a-time</code>，不自动改写项目文件。</span>
        </div>
        <div class="card">
          <div class="card-row"><span>全局配置文件</span><span class="mono dim">~/.omp/agent/config.yml</span></div>
          <div class="card-row"><span>项目覆盖文件</span><span class="mono dim">.omp/config.yml</span></div>
        </div>`;
    } else {
      body = `
        <h3 style="margin:0">内核基线与并发上限（S1-09 & Q4）</h3>
        <div class="card">
          <div class="card-row"><span>锁定官方验收基线</span><strong class="mono">@oh-my-pi/pi-coding-agent@19.6.0</strong></div>
          <div class="card-row"><span>独立受管运行轨</span><strong class="mono">Bun 1.4.5（预打包 ESM）</strong></div>
          <div class="card-row"><span>GUI 独立会话存储根</span><span class="mono dim">&lt;guiSessionsRoot&gt;/&lt;encodedDirName&gt;</span></div>
          <div class="card-row"><span>托盘常驻与退出语义（D2-M1）</span><span class="mono dim">关窗留托盘 · 完全退出即停</span></div>
        </div>`;
    }

    openModal(
      `<div class="settings-grid">
        <div class="settings-nav">
          <div style="font-weight:600;padding:4px 10px 10px">设置</div>
          ${tabs.map((t) => `<button class="nav-pill ${state.settingsTab === t.id ? "active" : ""}" data-stab="${t.id}">${t.label}</button>`).join("")}
        </div>
        <div class="settings-body">
          <div style="display:flex;justify-content:flex-end"><button class="icon-btn sm" id="closeModalBtn">✕</button></div>
          ${body}
        </div>
      </div>`,
      false,
    );
    $("closeModalBtn").onclick = closeModal;
    $("modalShell").querySelectorAll("[data-stab]").forEach((b) => { b.onclick = () => { state.settingsTab = b.dataset.stab; openSettingsModal(); }; });
    $("modalShell").querySelectorAll("[data-set-theme]").forEach((b) => { b.onclick = () => { state.theme = b.dataset.setTheme; applyThemeAndRunState(); openSettingsModal(); }; });
    $("modalShell").querySelectorAll("[data-set-particles]").forEach((b) => { b.onclick = () => { state.particles = b.dataset.setParticles; applyThemeAndRunState(); openSettingsModal(); }; });
    $("modalShell").querySelectorAll("[data-set-shimmer]").forEach((b) => { b.onclick = () => { state.shimmer = b.dataset.setShimmer; applyThemeAndRunState(); openSettingsModal(); }; });
    $("modalShell").querySelectorAll("[data-set-queued]").forEach((b) => {
      b.onclick = () => {
        state.settings.queuedMessages = b.dataset.setQueued;
        openSettingsModal();
        renderStageBody();
        showToast(state.settings.queuedMessages === "steer" ? "运行中发送将立即插话" : "运行中发送将排队追问");
      };
    });
    $("modalShell").querySelectorAll("[data-set-sendkey]").forEach((b) => {
      b.onclick = () => {
        state.settings.sendKey = b.dataset.setSendkey;
        openSettingsModal();
        renderStageBody();
        showToast(state.settings.sendKey === "ctrl_enter" ? "已切换为 Ctrl+Enter 发送" : "已切换为 Enter 发送");
      };
    });
  }

  function renderAll() {
    applyThemeAndRunState();
    renderSidebar();
    renderHeaderAndOverview();
    renderPlaybackPill();
    renderStageBody();
    renderRightDock();
  }

  $("themeToggleBtn").onclick = () => { state.theme = state.theme === "dark" ? "light" : "dark"; renderAll(); };
  $("brandHomeBtn").onclick = () => { state.navMode = "new"; state.dockOpen = false; state.overviewOpen = false; renderAll(); };
  $("newChatBtn").onclick = () => { state.navMode = "new"; state.dockOpen = false; state.overviewOpen = false; renderAll(); };
  $("importTerminalBtn").onclick = openImportModal;
  $("navScheduleBtn").onclick = () => { state.navMode = "schedule"; state.dockOpen = false; state.overviewOpen = false; renderAll(); };
  $("navCapBtn").onclick = () => { state.navMode = "capabilities"; state.dockOpen = false; state.overviewOpen = false; renderAll(); };
  $("navEventsBtn").onclick = () => { state.navMode = "events"; state.dockOpen = false; state.overviewOpen = false; renderAll(); };
  $("openSettingsBtn").onclick = () => { state.settingsTab = "input"; openSettingsModal(); };
  $("workerPoolBtn").onclick = openWorkerPoolModal;
  navigation.bind();
  $("overviewBtn").onclick = () => { state.overviewOpen = !state.overviewOpen; state.dockOpen = false; renderAll(); };
  $("toggleDockBtn").onclick = () => { state.dockOpen = !state.dockOpen; state.overviewOpen = false; renderAll(); };
  $("pendingBannerBtn").onclick = () => switchSession($("pendingBannerBtn").dataset.targetSess || "sess-approval");
  $("modalBackdrop").onclick = (e) => { if (e.target === $("modalBackdrop")) closeModal(); };

  window.OmpProtoAPI = {
    setState(patch) { Object.assign(state, patch); closeModal(); renderAll(); },
    runSlash: executeSlashCommand,
    openRewind: openRewindModal,
    openFork: openForkModal,
    openSettings: (tab) => { state.settingsTab = tab || "input"; openSettingsModal(); },
    openImport: openImportModal,
    switchSession,
    engine,
    getParticleBackend: () => window.OmpParticles?.backend || "unknown",
  };

  // 初次进入默认激活第 1 个流式场景会话并自动起播
  engine.enterSession(state.activeSessionId);
  renderAll();
})();
