/** 停驻区：仅编辑当前会话当前步骤的草稿，不重建正在输入的控件。 */
window.bindOmpDecisions = function bindOmpDecisions({ engine, state, renderAll, showToast, requestText }) {
  const $ = (id) => document.getElementById(id);
  const wrap = $("pinnedDockWrap");
  const rt = engine.getRuntime(state.activeSessionId);
  const pending = rt.pendingUi;
  wrap.querySelectorAll("[data-drop-followup]").forEach((b) => {
    b.onclick = () => engine.dropFollowUp(b.dataset.dropFollowup);
  });
  wrap.querySelectorAll("[data-promote-followup]").forEach((b) => {
    b.disabled = Boolean(pending);
    b.onclick = () => engine.promoteFollowUpToSteer(b.dataset.promoteFollowup);
  });
  if (!pending) return;
  const card = wrap.querySelector(".pinned-card");
  card.tabIndex = -1;
  const { kind, payload, draft } = pending;
  const respond = (summary, stop) => {
    state.scrollPinned = true;
    engine.resolvePendingUi({ kind, summary, stop });
  };
  const bind = (id, fn) => { $(id).onclick = fn; };
  function field(input, name) {
    const key = input.type === "checkbox" ? "checked" : "value";
    input[key] = draft[name] ?? input[key];
    input.addEventListener("input", () => { draft[name] = input[key]; });
    return input;
  }
  function onEnter(input, submit) {
    input.onkeydown = (event) => {
      if (event.isComposing || event.key !== "Enter") return;
      event.preventDefault();
      submit();
    };
  }
  if (kind === "ask") {
    const input = field($("customQuestionInput"), "text");
    const buttons = wrap.querySelectorAll("[data-q-opt]");
    const highlight = () => buttons.forEach((b) => {
      const selected = !input.value.trim() && Number(b.dataset.qOpt) === (draft.choice ?? 1);
      b.classList.toggle("selected", selected);
      b.setAttribute("aria-pressed", selected);
    });
    buttons.forEach((b) => {
      b.onclick = () => {
        draft.choice = Number(b.dataset.qOpt);
        input.value = draft.text = "";
        highlight();
      };
    });
    input.addEventListener("input", highlight);
    highlight();
    function choose(skip) {
      const custom = !skip && input.value.trim();
      const option = skip ? 1 : draft.choice ?? 1;
      rt.ttlHours = !custom && option === 2 ? 24 : 72;
      respond(`${skip ? "采用推荐方案" : "已回复"}：${custom || payload.options[option - 1]}`);
    }
    bind("sendQuestionBtn", () => choose(false));
    bind("skipQuestionBtn", () => choose(true));
    bind("skipQuestionBtn2", () => choose(true));
    onEnter(input, () => choose(false));
  } else if (kind === "form") {
    const fields = {};
    wrap.querySelectorAll("[data-form-field]").forEach((el) => {
      fields[el.dataset.formField] = field(el, el.dataset.formField);
    });
    const { ttlHours, sandboxMode, strictHash } = fields;
    ttlHours.value = draft.ttlHours ?? rt.ttlHours;
    ttlHours.min = "1";
    ttlHours.required = true;
    function submit() {
      if (!ttlHours.reportValidity()) return;
      rt.parameters = `${ttlHours.value} 小时 · ${sandboxMode.value} · ${strictHash.checked ? "开启" : "关闭"}严格去重`;
      respond(`演习参数：${rt.parameters}`);
    }
    const decline = () => respond("已拒绝填写参数，未运行迁移。", "已取消演习");
    bind("declineFormBtn", decline);
    bind("declineFormBtn2", decline);
    bind("submitFormBtn", submit);
    onEnter(ttlHours, submit);
  } else if (kind === "approve") {
    bind("approveYesBtn", () => respond("仅允许本次迁移演习"));
    bind("approveSessionBtn", () => respond("允许本会话内的同类迁移演习"));
    bind("approveNoBtn", () => respond("已拒绝，未执行迁移命令。", "已拒绝执行"));
    bind("approveNoteBtn", () => requestText("退回审批", "说明需要修改的内容", "退回", "", (note) => {
      respond(`退回意见：${note}。未执行迁移命令。`, "已退回");
    }));
  } else if (kind === "plan_confirm") {
    bind("confirmExecPlanBtn", () => respond("已批准当前计划，开始分阶段执行"));
    bind("skipPlanBtn", () => respond("已暂缓实施，仅保留计划。", "已暂缓实施"));
    const input = field($("planReviseInput"), "text");
    function revise() {
      const revision = input.value.trim();
      if (!revision) { input.focus(); showToast("请先填写修订意见"); return; }
      engine.resolvePendingUi({ kind, revision, summary: `修订意见：${revision}。尚未执行。` });
    }
    bind("sendPlanReviseBtn", revise);
    onEnter(input, revise);
  } else if (kind === "outcome_unknown") {
    bind("inspectUnknownDiffBtn", () => {
      pending.inspected = true;
      state.dockOpen = true;
      state.overviewOpen = false;
      state.dockTab = "review";
      state.reviewView = "uncommitted";
      renderAll();
    });
    $("resolveUnknownOkBtn").disabled = !pending.inspected;
    bind("resolveUnknownOkBtn", () => respond("已人工核对磁盘状态，解除写保护。未重放命令。"));
  }
};
