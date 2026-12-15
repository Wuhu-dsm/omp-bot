/** 审查面板使用演示快照，不接触实际工作区。分支、会话和断连核对只读。 */
window.createOmpReview = function createOmpReview({ DATA, state, engine, findSession, renderAll, renderRightDock, openModal, closeModal, showToast }) {
  const $ = (id) => document.getElementById(id);
  const esc = window.OmpChatViews.esc;
  const workspaces = new Map();
  const sessionDrafts = new Map();
  const current = () => engine.getRuntime(state.activeSessionId);
  const session = () => findSession(state.activeSessionId).session;

  function local() {
    const key = session().cwd;
    if (!workspaces.has(key)) {
      const files = key === DATA.projects[0].cwd ? structuredClone(DATA.reviewViews.uncommitted.files) : [];
      workspaces.set(key, { files, saved: new Map() });
    }
    return workspaces.get(key);
  }

  function snapshot() {
    const rt = current();
    if (rt.pendingUi?.kind === "outcome_unknown") return {
      desc: "断连核对 · 只读磁盘快照（演示）。核对并关闭审查后，再决定是否解除写保护。",
      files: [{ path: ".omp/config.yml", add: 1, del: 1, lines: [{ ln: 3, t: "del", c: "maxWorkers: 2" }, { ln: 3, t: "add", c: "maxWorkers: 3" }] }],
    };
    const view = DATA.reviewViews[state.reviewView];
    if (state.reviewView === "uncommitted") return { ...view, files: local().files };
    if (state.reviewView === "branch") return session().cwd === DATA.projects[0].cwd ? view : { files: [], desc: "当前项目没有可用的分支对比快照。" };
    const diff = rt.blocks.find((b) => b.kind === "turn_diff" && (!state.turnFilterActive || b.turnNum === state.turnFilterActive));
    if (!diff) return { ...view, files: [] };
    const question = rt.blocks.find((b) => b.kind === "user" && b.turnNum === diff.turnNum) || rt.blocks.find((b) => b.kind === "user");
    return { ...view, files: diff.files, turnFilter: { turnIndex: diff.turnNum, promptExcerpt: question?.text || "" }, diff };
  }

  /** 从卡头进入整轮，或按同一份快照的文件顺序定位到单项。 */
  function openTurn(event) {
    const button = event.currentTarget;
    const turn = Number(button.closest(".turn-diff-bar").dataset.turn);
    const index = button.dataset.turnFile;
    Object.assign(state, { dockOpen: true, overviewOpen: false, dockTab: "review", reviewView: "session", turnFilterActive: turn });
    renderAll();
    if (index === undefined) {
      $("reviewViewSel").focus({ preventScroll: true });
      return;
    }
    const target = $("dockContent").querySelectorAll(".diff-card")[index];
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest" });
  }

  function confirm(title, body, action, accept) {
    openModal(`<div class="dialog-form"><strong>${esc(title)}</strong><div>${esc(body)}</div><div class="dim">仅影响本页演示数据，不会修改实际仓库。</div>
      <div class="dialog-actions"><button class="btn" id="cancelGit">取消</button><button class="btn btn-prism" id="acceptGit">${esc(action)}</button></div></div>`, true);
    $("cancelGit").onclick = closeModal;
    $("acceptGit").onclick = () => { closeModal(); accept(); renderRightDock(); };
  }

  function render() {
    const data = local();
    const view = snapshot();
    const frozen = current().pendingUi?.kind === "outcome_unknown";
    if (!sessionDrafts.has(state.activeSessionId)) sessionDrafts.set(state.activeSessionId, new Map());
    const drafts = sessionDrafts.get(state.activeSessionId);
    if (state.dockTab === "editor") {
      if (frozen) { $("dockContent").innerHTML = '<div class="dock-scroll">已冻结写入，请先核对磁盘变更。</div>'; return; }
      const path = state.editorFile;
      const file = data.files.find((f) => f.path === path);
      const excerpt = file?.lines.filter((l) => l.t !== "del").map((l) => l.c).join("\n");
      state.editorContent = drafts.get(path) ?? data.saved.get(path) ?? excerpt ?? "";
      $("dockContent").innerHTML = window.OmpPanelViews.renderDockEditor(state);
      const area = $("codeEditorArea");
      area.oninput = () => { drafts.set(path, area.value); $("saveFileBtn").disabled = false; };
      $("backToDiffBtn").onclick = () => { state.dockTab = "review"; renderRightDock(); };
      $("saveFileBtn").disabled = !drafts.has(path);
      $("saveFileBtn").onclick = () => {
        data.saved.set(path, area.value);
        drafts.delete(path);
        $("saveFileBtn").disabled = true;
        showToast(`已保存演示片段：${path}`);
      };
      area.onkeydown = (e) => {
        if (e.key.toLowerCase() === "s" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $("saveFileBtn").click(); }
      };
      return;
    }
    $("dockContent").innerHTML = window.OmpPanelViews.renderDockReview(state, view);
    $("reviewViewSel").disabled = frozen;
    $("reviewViewSel").onchange = (e) => { state.reviewView = e.target.value; state.turnFilterActive = false; renderRightDock(); };
    const clear = $("clearTurnFilterBtn");
    if (clear) clear.onclick = () => { state.turnFilterActive = false; renderRightDock(); };
    if (!view.allowGitWrite) return;
    const staged = view.files.filter((f) => f.staged);
    $("gitCommitBtn").disabled = !staged.length;
    $("gitCommitBtn").onclick = () => confirm("提交已暂存变更？", staged.map((f) => f.path).join("、"), "提交", () => {
      data.files = data.files.filter((f) => !f.staged);
      state.editorFile = "";
      showToast(`已模拟提交 ${staged.length} 个文件`);
    });
    for (const f of view.files) {
      const button = (type) => $("dockContent").querySelector(`[data-${type}-file="${f.path}"]`);
      button("edit").onclick = () => { state.editorFile = f.path; state.dockTab = "editor"; renderRightDock(); };
      button("stage").onclick = () => { f.staged = !f.staged; renderRightDock(); };
      button("discard").onclick = () => confirm("丢弃这个文件的修改？", f.path, "丢弃", () => {
        data.files = data.files.filter((item) => item !== f);
        drafts.delete(f.path);
        data.saved.delete(f.path);
        if (state.editorFile === f.path) state.editorFile = "";
      });
    }
  }

  return { render, openTurn, files: () => local().files };
};
