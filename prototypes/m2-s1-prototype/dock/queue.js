/** 待发列表与主草稿独立。只编辑本地尚未投递的消息，切换时机不修改全局偏好。 */
window.ompDockQueue = (() => {
  const { esc } = window.OmpPickers;
  const { icon, button } = window.ompDockFormat;

  function row(item, run, index, mixed) {
    const editing = run.editing?.id === item.id;
    const steer = item.mode === "steer";
    const files = (item.files || []).join("、");
    const title = esc([item.text, files].filter(Boolean).join(" · "));
    const badge = mixed ? `<span class="dk-mode" data-mode="${item.mode}">${steer ? "插话" : "排队"}</span>` : "";
    const content = editing ? `<textarea rows="1" aria-label="编辑待发消息">${esc(run.editing.text)}</textarea>`
      : `<span class="dk-preview" title="${title}">${esc(item.text)}</span>`;
    const attachment = files ? `<span class="dk-files" title="${esc(files)}">${icon("file", 14)}<span>${esc(files)}</span></span>` : "";
    const saveDisabled = editing && !run.editing.text.trim() && !files;
    const actions = editing
      ? button("取消编辑", "x", 'data-queue="discard"') + button("保存修改", "check", 'data-queue="save"' + (saveDisabled ? " disabled" : ""))
      : button(steer ? "改为排队" : "改为插话", steer ? "arrow-down" : "forward", 'data-queue="mode"') +
        button("编辑待发消息", "edit", 'data-queue="edit"', 15) +
        button("撤回待发消息", "trash", `data-queue="withdraw" data-cancel-queue="${esc(item.id)}"`);
    return `<div class="dk-row" data-index="${index}">${badge}${content}${attachment}${actions}</div>`;
  }

  function render(root, run) {
    const { queue, paused, blocked } = run;
    const count = queue.length;
    root.hidden = !count;
    if (!count) return root.replaceChildren();
    const expanded = run.expanded ?? count === 1;
    const steer = queue.filter(item => item.mode === "steer").length;
    const mixed = steer > 0 && steer < count;
    const timing = mixed ? `插话 ${steer} 条 · 排队 ${count - steer} 条` : steer ? "在本轮插话" : "本轮结束后发送";
    const label = paused ? "已暂停" : timing;
    const resume = paused && !blocked ? '<button type="button" class="dk-resume" data-queue="resume">继续发送</button>' : "";
    const scroll = root.querySelector("#dockItems");
    if (scroll && !scroll.hidden) run.queuePosition = scroll.scrollTop;
    root.innerHTML = `<div class="dk-summary">
      <button type="button" class="dk-toggle" data-queue="toggle" aria-expanded="${expanded}" aria-controls="dockItems">
        <strong>待发消息</strong><span class="dk-badge">${count}</span>
        <span class="dk-count">${label}</span>${icon("chevron-down", 15)}
      </button>${resume}</div>
      <div id="dockItems" ${expanded ? "" : "hidden"}>${expanded ? queue.map((q, i) => row(q, run, i, mixed)).join("") : ""}</div>`;
    root.querySelector("#dockItems").scrollTop = run.queuePosition || 0;
  }

  function bind(root, run, conversations, refresh) {
    const $ = selector => root.querySelector(selector);
    function operate(btn) {
      const index = Number(btn.closest(".dk-row")?.dataset.index);
      const item = run.queue[index];
      const action = btn.dataset.queue;
      switch (action) {
        case "toggle": run.expanded = btn.getAttribute("aria-expanded") !== "true"; break;
        case "resume": conversations.resume(); break;
        case "withdraw": conversations.withdraw(item.id); break;
        case "mode": item.mode = item.mode === "steer" ? "followUp" : "steer"; break;
        case "edit": run.editing = { id: item.id, text: item.text }; break;
        case "discard": run.editing = null; break;
        case "save":
          if (btn.disabled) return;
          item.text = run.editing.text.trim();
          run.editing = null;
          break;
        default: return;
      }
      refresh();
      if (action === "toggle" && run.expanded) $("#dockItems").classList.add("dk-opening");
      if (action === "edit") {
        $("textarea").focus();
        $("textarea").select();
        return;
      }
      const next = $(`[data-index="${Math.min(index, run.queue.length - 1)}"] [data-queue="${action === "mode" ? "mode" : "edit"}"]`);
      (next || $(".dk-toggle") || document.getElementById("chatInput")).focus({ preventScroll: true });
    }
    root.onclick = e => {
      const btn = e.target.closest("[data-queue]");
      if (btn && !(e.detail > 1 && btn.dataset.queue === "withdraw")) operate(btn);
    };
    root.oninput = e => {
      if (!e.target.matches("textarea")) return;
      run.editing.text = e.target.value;
      const item = run.queue.find(q => q.id === run.editing.id);
      $('[data-queue="save"]').disabled = !e.target.value.trim() && !item.files?.length;
    };
    root.onkeydown = e => {
      if (!e.target.matches("textarea") || e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        if (!e.repeat) operate($(e.key === "Escape" ? '[data-queue="discard"]' : '[data-queue="save"]'));
      }
    };
  }
  return { render, bind };
})();
