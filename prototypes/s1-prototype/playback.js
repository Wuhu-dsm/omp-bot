/** 演播导航：快进只跨过自动步骤，人工决定始终由对应的卡片提交。 */
window.createOmpPlayback = function createOmpPlayback({ current, clearTimers, applyStepInstant, publish, run, consume }) {
  function settle(rt, label, playback = "done") {
    rt.playback = playback;
    rt.runState = "idle";
    rt.stageLabel = label;
    publish(rt, "done");
  }

  function seek(toEnd) {
    const rt = current();
    if (rt.playback !== "playing" && rt.playback !== "paused") return;
    clearTimers();
    const steps = rt.scenario.steps;
    while (rt.stepIdx < steps.length) {
      const step = steps[rt.stepIdx];
      // 逐字阶段尚未推进游标；用完整结果替换半截块，而不是再追加一份。
      if (step.id && (rt.activeBlockId === step.id || step.type === "compaction")) {
        const index = rt.blocks.findIndex((b) => b.id === step.id);
        if (index >= 0) rt.blocks.splice(index, 1);
      }
      applyStepInstant(rt, step);
      rt.stepIdx++;
      if (rt.pendingUi) break;
      if (!toEnd && step.keyframe) {
        rt.playback = "paused";
        rt.stageLabel = step.stageLabel || "已到达关键节点";
        break;
      }
    }
    publish(rt, "jump");
    if (rt.playback === "done") consume(rt);
  }

  function resolvePendingUi({ kind, summary, stop, revision }) {
    const rt = current();
    const pending = rt.pendingUi;
    if (!pending || pending.kind !== kind || (kind === "outcome_unknown" && !pending.inspected)) return;
    rt.blocks.push({ id: `rcpt-${rt.blocks.length}`, kind: "receipt", uiKind: kind, summary, stopped: Boolean(stop) });
    if (kind === "approve") rt.backgroundPending = null;
    if (revision) {
      const plan = rt.blocks.find((block) => block.kind === "plan_doc");
      plan.revision = revision;
      pending.draft = {};
      rt.stageLabel = "已记录修订意见，请重新确认";
      publish(rt, "blocked");
      return;
    }
    rt.pendingUi = null;
    if (stop) {
      rt.stepIdx = rt.scenario.steps.length;
      settle(rt, stop);
      return;
    }
    rt.playback = "playing";
    rt.runState = "running";
    rt.stageLabel = "已确认，继续执行";
    run(rt);
  }

  function abortCurrentRun() {
    const rt = current();
    if (rt.playback !== "playing" && rt.playback !== "paused") return;
    clearTimers();
    for (const block of rt.blocks) {
      if (block.streaming) block.streaming = false;
      if (block.phase && block.phase !== "done") block.interrupted = true;
    }
    for (const sub of rt.subagents) if (sub.status === "running") sub.status = "stopped";
    rt.blocks.push({ id: `aborted-${rt.blocks.length}`, kind: "aborted", message: "已保留中止前的输出。重新演示将从本场景开头开始。" });
    settle(rt, "已人工中止", "aborted");
  }

  /** 撤回仅移动原型时间线；已中止的任务和被撤回的步骤不再续播。 */
  function rewind(turn) {
    const rt = current();
    if (rt.pendingUi) return;
    const at = rt.blocks.findIndex((b) => b.kind === "user" && b.turnNum === turn);
    if (at < 0) return;
    clearTimers();
    rt.blocks.length = at;
    if (rt.blocks.at(-1)?.kind === "divider") rt.blocks.pop();
    rt.stepIdx = rt.scenario.steps.length;
    rt.queue = { liveSteered: [], followUp: [] };
    if (!rt.blocks.some((b) => b.kind === "subagents")) rt.subagents = [];
    rt.activeBlockId = null;
    settle(rt, "已撤回");
  }

  return { jumpNextKeyframe: () => seek(false), jumpToEnd: () => seek(true), resolvePendingUi, abortCurrentRun, rewind };
};

/** 独立演播条：暂停和收起都可原路恢复，避免覆盖会话或审批卡。 */
window.renderOmpPlayback = function renderOmpPlayback(state, engine, replay) {
  const pill = document.getElementById("playbackPill");
  const rt = engine.getRuntime(state.activeSessionId);
  const playing = rt.playback === "playing";
  const blocked = Boolean(rt.pendingUi);
  const live = playing || rt.playback === "paused" || blocked;
  const toggle = document.getElementById("replayStreamBtn");
  toggle.textContent = live ? (state.playbackBarHidden ? "展开演播" : "收起演播") : "重新演示";
  toggle.title = live ? "显示或收起演播控制" : "从头重播当前场景";
  toggle.onclick = () => {
    if (!live) return replay();
    state.playbackBarHidden = !state.playbackBarHidden;
    window.renderOmpPlayback(state, engine, replay);
  };
  pill.classList.toggle("hidden", state.navMode !== "chat" || !live || state.playbackBarHidden);
  if (pill.classList.contains("hidden")) return;
  const speed = engine.getSpeed();
  const label = blocked ? rt.stageLabel : playing ? rt.stageLabel : "已暂停 · " + rt.stageLabel;
  const progress = Math.round(100 * rt.stepIdx / rt.scenario.steps.length);
  const focus = pill.contains(document.activeElement) ? document.activeElement : null;
  const id = focus?.id;
  const rate = focus?.dataset.pbSpd;
  const esc = window.OmpChatViews.esc;
  pill.style.setProperty("--progress", `${progress}%`);
  pill.innerHTML = `
    <span class="pb-stage" title="${esc(label)}"><span class="pulse-dot ${blocked ? "amber" : playing ? "prism" : "idle"}"></span>${esc(label)}</span>
    <span class="mono dim" data-elapsed-el>${rt.elapsedSec}s</span>
    ${blocked ? `<button class="pb-btn" id="pbDecisionBtn">定位待办 ↓</button>` : `
      <button class="pb-btn" id="pbPlayPauseBtn" title="${playing ? "暂停演播" : "继续演播"}">${playing ? "暂停" : "继续"}</button>
      <div class="pb-speeds">${[0.5, 1, 2].map((x) => `<button class="pb-spd ${speed === x ? "active" : ""}" data-pb-spd="${x}" aria-pressed="${speed === x}">${x}×</button>`).join("")}</div>
      <button class="pb-btn" id="pbNextKeyframeBtn" title="暂停在下一个关键节点">下一节点</button>
      <button class="pb-btn" id="pbEndBtn" title="快进到下一处人工确认或结尾">快进</button>
      <button class="pb-btn" id="pbRestartBtn" title="从头演示" aria-label="从头演示">↺</button>`}`;
  pill.onclick = (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.pbSpd) engine.setSpeed(Number(button.dataset.pbSpd));
    else if (button.id === "pbPlayPauseBtn") engine.togglePlayPause();
    else if (button.id === "pbNextKeyframeBtn") engine.jumpNextKeyframe();
    else if (button.id === "pbEndBtn") engine.jumpToEnd();
    else if (button.id === "pbRestartBtn") replay();
    else document.querySelector(".pinned-card")?.focus();
  };
  if (id) document.getElementById(id)?.focus({ preventScroll: true });
  if (rate) pill.querySelector(`[data-pb-spd="${rate}"]`)?.focus({ preventScroll: true });
};
