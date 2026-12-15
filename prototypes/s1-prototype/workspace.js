/** 会话级工作区：导航时保留草稿，演播回放不覆盖其他项目或导入来源。 */
window.createOmpWorkspace = function createOmpWorkspace({ state, DATA, SCENARIOS, engine, findSession, switchSession, renderAll, renderStageBody, renderRightDock, updateChatColumn, openModal, closeModal, showToast }) {
  const $ = (id) => document.getElementById(id);
  const esc = window.OmpChatViews.esc;
  const drafts = new Map();
  const current = () => engine.getRuntime(state.activeSessionId);
  let nextId = 0;

  function changeSession(id, replay) {
    const old = state.activeSessionId;
    if (old !== id) {
      const { composerText, activeMode, planNotes, sideQuestions, activeBtwId, scrollPinned, scrollTop } = state;
      const { dockPages, dockTab, editorFile, activeSubagentId, reviewView, turnFilterActive } = state;
      drafts.set(old, { composerText, activeMode, planNotes, sideQuestions, activeBtwId, scrollPinned, scrollTop,
        dockPages, dockTab, editorFile, activeSubagentId, reviewView, turnFilterActive });
      const { session } = findSession(id);
      const questions = session.id === "sess-stream" ? structuredClone(DATA.initialSideQuestions) : [];
      Object.assign(state, drafts.get(id) || {
        composerText: "", activeMode: session.activeMode, sideQuestions: questions, activeBtwId: questions[0]?.id,
        dockPages: [], dockTab: "", editorFile: "", activeSubagentId: "", reviewView: "uncommitted", turnFilterActive: false,
        planNotes: Object.fromEntries(DATA.planBlocks.map((b) => [b.id, b.note])), scrollPinned: true, scrollTop: 0,
      });
      Object.assign(state, { dockOpen: false, dockWide: false });
    }
    Object.assign(state, { navMode: "chat", activeSessionId: id, slashOpen: false, overviewOpen: false, playbackBarHidden: false });
    if (replay) {
      state.scrollPinned = true;
      state.activeMode = findSession(id).session.activeMode;
    }
    if (replay && !findSession(id).session.snapshot) engine.startOrResume(id, true);
    else engine.enterSession(id);
    renderAll();
  }

  function addSession(project, meta, title, branch, ownTree, scenario, snapshot) {
    const id = `session-${++nextId}`;
    const cwd = ownTree ? `${project.cwd}/.wt/${id}` : project.cwd;
    const session = { ...meta, title, branch, cwd, worktree: ownTree ? "独立工作树" : null, id, time: "刚刚", pinned: false,
      status: "idle", scenarioId: id, importedFromTerminal: false, snapshot, activeMode: null };
    SCENARIOS[id] = { id, title, steps: scenario, autoPlayOnEnter: !snapshot };
    project.sessions.unshift(session);
    state.collapsedProjects[project.id] = false;
    switchSession(id);
    document.querySelector(`[data-session-id="${id}"]`)?.scrollIntoView({ block: "nearest" });
  }

  function launch() {
    const text = $("welcomeInput").value.trim();
    if (!text) { $("welcomeInput").focus(); return; }
    const project = DATA.projects.find((p) => p.id === state.newProjectId);
    const ownTree = state.newLocationMode === "worktree";
    if (!ownTree && project.runningCount && state.newBranch !== project.branch) {
      state.newLocationMode = "worktree";
      renderStageBody();
      showToast("当前目录的分支正在使用，请在独立工作树启动");
      return;
    }
    const meta = { ...findSession("sess-basic").session, ...state.welcomeModel,
      telemetry: { contextUsed: 0, contextMax: 200000, totalTokens: "0", totalCost: "$0.00", cacheHitPct: 0 } };
    const steps = [{ type: "user_msg", turnNum: 1, text }, { type: "agent_start", label: "准备演示会话" },
      { type: "text", id: "new-task", text: `已在 **${project.name}** 的 \`${state.newBranch}\` 分支建立${ownTree ? "独立工作树" : "当前目录"}会话。\n这是交互原型，任务仅在本页展示，不会调用模型或修改磁盘。` }, { type: "agent_end" }];
    state.welcomeDraft = "";
    addSession(project, meta, text.split("\n")[0].slice(0, 50), state.newBranch, ownTree, steps);
  }

  function fork(turn, ownTree) {
    const rt = current();
    if (rt.pendingUi) { showToast("请先处理当前待办再分叉"); return; }
    const { project, session } = findSession(rt.sessionId);
    const end = rt.blocks.findIndex((b) => b.kind === "user" && b.turnNum > turn);
    const blocks = rt.blocks.slice(0, end < 0 ? rt.blocks.length : end).map((b) => ({ ...b, streaming: false }));
    if (blocks.at(-1)?.kind === "divider") blocks.pop();
    const subagents = blocks.some((b) => b.kind === "subagents") ? rt.subagents : [];
    const copy = { ...session, model: rt.model, thinking: rt.thinking, telemetry: rt.telemetry };
    addSession(project, copy, `分叉 · ${session.title}`, session.branch, ownTree, [], { blocks, subagents });
  }

  function requestText(title, hint, action, value, accept) {
    openModal(`<form class="dialog-form" id="textForm"><strong>${esc(title)}</strong>
      <textarea id="textValue" rows="4" required placeholder="${esc(hint)}" aria-label="${esc(hint)}">${esc(value)}</textarea>
      <div class="dialog-actions"><button type="button" class="btn" id="cancelText">取消</button><button class="btn btn-prism">${esc(action)}</button></div></form>`, true);
    $("cancelText").onclick = closeModal;
    const input = $("textValue");
    input.focus();
    $("textForm").onsubmit = (event) => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text) { input.focus(); return; }
      closeModal(); accept(text);
    };
  }

  function annotate(id) {
    const plan = current().blocks.find((b) => b.kind === "plan_doc");
    if (!plan) return;
    requestText("计划批注", "填写本段批注", "保存批注", state.planNotes[id], (note) => {
      state.planNotes[id] = note;
      plan.noteVersion = (plan.noteVersion || 0) + 1;
      updateChatColumn();
      if (state.dockOpen) renderRightDock();
    });
  }

  async function copyPlan() {
    const plan = current().blocks.find((b) => b.kind === "plan_doc");
    const markdown = [`# ${plan.title}`, plan.revision, ...plan.blocks.flatMap((b) => [
      `## ${b.title}`, b.body, b.code && `\`\`\`ts\n${b.code}\n\`\`\``, state.planNotes[b.id] && `> ${state.planNotes[b.id]}`,
    ])].filter(Boolean).join("\n\n");
    if (navigator.clipboard) {
      try { await navigator.clipboard.writeText(markdown); showToast("计划已复制"); return; }
      catch (error) { if (error.name !== "NotAllowedError") throw error; }
    }
    // 局域网 HTTP 的剪贴板权限有限，给出可选择的完整文本。
    openModal(`<div class="dialog-form"><strong>复制计划</strong><textarea id="planSource" readonly rows="10">${esc(markdown)}</textarea><div class="dialog-actions"><span class="dim">按 Ctrl+C 或长按复制</span><button class="btn" id="closeCopy">完成</button></div></div>`, true);
    $("planSource").select();
    $("closeCopy").onclick = closeModal;
  }

  function artifact() {
    const block = current().blocks.find((b) => b.spill);
    if (!block) return;
    openModal(`<div class="dialog-form"><strong>工件摘要</strong><div>${esc(block.spill.rawBytes)} → ${esc(block.spill.frameBytes)}</div>
      <code>${esc(block.spill.sha)}</code><pre class="tool-output-box">${esc(block.outputPartial)}</pre>
      <div class="dim">这里展示演示日志及摘要，不含原始载荷。</div><button class="btn" id="closeArtifact">关闭</button></div>`, true);
    $("closeArtifact").onclick = closeModal;
  }

  function attach(input) {
    const chooser = document.createElement("input");
    chooser.type = "file";
    chooser.multiple = true;
    chooser.onchange = () => {
      const refs = Array.from(chooser.files, (file) => `@${file.name} `).join("");
      input.setRangeText(refs, input.selectionStart, input.selectionEnd, "end");
      input.dispatchEvent(new Event("input"));
      input.focus();
      showToast("已引用文件名，演示不会上传内容");
    };
    chooser.click();
  }

  return { changeSession, launch, fork, requestText, annotate, copyPlan, artifact, attach };
};
