/** 只在第九项演示入口出现。用可控事件代替内核，不把模拟按钮混入请求卡。 */
window.bindDockReview = function bindDockReview({ state, conversations, dock, indicators, showToast, renderHeader, renderSidebar }, params) {
  state.scene = "chat";
  conversations.scene(params.get("case") || location.hash.slice(1) || "approval");
  requestAnimationFrame(() => {
    if (document.activeElement === document.body) document.querySelector("#dockRequest .qa-card")?.focus({ preventScroll: true });
  });
  const groups = [
    ["审批与提问", { approval: "命令审批", single: "单个问题", multiple: "多个问题", answered: "回答回显",
      mixed: "审批后提问", approvals: "连续审批", skipped: "跳过与未作答", one: "普通确认" }],
    ["其他状态", { four: "四条待发", running: "仅运行中", input: "单行输入", editor: "多行编辑", form: "表单校验" }],
    ["模拟事件", { background: "后台请求 · 3 秒后", expire: "使当前请求过期",
      advance: "接收一条插话", finish: "本轮结束", offline: "普通断连", unknown: "执行结果未知" }],
  ];
  const icon = window.reviewIcon;
  const trigger = document.createElement("button");
  trigger.id = "dockDemo";
  trigger.setAttribute("aria-label", "演示场景");
  trigger.innerHTML = `${icon("play", 14)}<span>演示场景</span>${icon("chevron-down", 13)}`;
  document.getElementById("themeToggleBtn").before(trigger);
  const menu = document.createElement("div");
  menu.id = "dockDemoMenu";
  menu.popover = "auto";
  menu.innerHTML = groups.map(([title, items]) => `<section><h4>${title}</h4>
    ${Object.entries(items).map(([name, label]) => `<button data-demo="${name}">${label}</button>`).join("")}</section>`).join("");
  document.body.append(menu);
  trigger.popoverTargetElement = menu;

  let timer;
  menu.onbeforetoggle = e => {
    if (e.newState !== "open") return;
    const run = conversations.activeRun();
    menu.style.right = Math.max(10, Math.min(innerWidth - 320, innerWidth - trigger.getBoundingClientRect().right)) + "px";
    for (const button of menu.querySelectorAll("button")) {
      const key = button.dataset.demo;
      button.toggleAttribute("data-current", key === run.sample);
      button.disabled = key === "background" ? conversations.waiting("sess-3") :
        key === "expire" ? !run.requests.length || run.requests[0].expired :
        ["advance", "finish"].includes(key) ? !run.streaming || !!run.requests.length ||
          (key === "advance" && (run.paused || !run.queue.some(q => q.mode === "steer"))) :
        !!run.blocked;
    }
  };
  menu.onclick = e => {
    const name = e.target.closest("button")?.dataset.demo;
    if (!name) return;
    menu.hidePopover();
    const input = document.getElementById("chatInput");
    if (name === "background") {
      input.focus({ preventScroll: true });
      clearTimeout(timer);
      timer = setTimeout(() => {
        conversations.scene("background");
        if (state.scene === "chat" && state.activeSessionId === "sess-3") dock.refresh();
        else indicators();
      }, 3000);
      return;
    }
    if (name === "advance" || name === "finish") conversations.advance(name === "finish");
    else {
      conversations.scene(name);
      renderHeader();
      renderSidebar();
    }
    if (name === "expire") showToast("已模拟请求过期，请尝试答复");
    dock.refresh();
    const card = document.querySelector("#dockRequest .qa-card");
    (card || input).focus({ preventScroll: true });
  };
  // 仅主样例支持重置和模拟注入，其余会话按自身状态工作。
  const sync = () => { trigger.hidden = state.scene !== "chat" || state.activeSessionId !== "sess-1"; };
  new MutationObserver(sync).observe(document.getElementById("stageBody"), { childList: true });
  sync();
};
