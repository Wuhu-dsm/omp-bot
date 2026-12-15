/** 跨页面导航、键盘层级和本页演示表单。 */
window.createOmpNavigation = function createOmpNavigation({ state, DATA, engine, review, switchSession, openModal, closeModal, renderStageBody, renderAll, showToast }) {
  const $ = (id) => document.getElementById(id);
  const esc = window.OmpChatViews.esc;
  function sidebar(open) {
    $("appShell").classList.toggle("nav-open", open);
    $("navToggle").setAttribute("aria-expanded", open);
  }
  function closeDock() {
    state.dockOpen = false;
    state.overviewOpen = false;
    renderAll();
  }
  function search() {
    sidebar(false);
    const items = DATA.projects.flatMap((project) => project.sessions.map((session) => ({
      title: session.title, alias: engine.getRuntime(session.id).scenario.title, meta: `${project.name} · ${session.branch}`, select: () => switchSession(session.id),
    })));
    for (const file of review.files()) {
      items.push({ title: file.path, meta: "工作区文件", select: () => {
        Object.assign(state, { navMode: "chat", overviewOpen: false, dockOpen: true, dockTab: "editor", editorFile: file.path });
        renderAll();
      } });
    }
    openModal(`<div class="dialog-form"><input id="searchInput" type="search" placeholder="搜索项目、会话或文件…" aria-label="搜索项目、会话或文件" autocomplete="off">
      <div id="searchResults"></div><div class="dialog-actions dim">↑ ↓ 选择 · 回车打开 <button class="micro-btn" id="cancelSearch">关闭</button></div></div>`, true);
    const input = $("searchInput");
    const list = $("searchResults");
    $("cancelSearch").onclick = closeModal;
    let index = 0;
    function results() {
      const q = input.value.trim().toLowerCase();
      const filtered = items.filter((item) => `${item.title} ${item.alias || ""} ${item.meta}`.toLowerCase().includes(q));
      index = 0;
      list.innerHTML = filtered.map((item, i) => `<button class="nav-pill ${!i ? "active" : ""}"><span>${esc(item.title)}</span><small class="dim">${esc(item.meta)}</small></button>`).join("") || '<div class="dim">没有匹配项，试试项目名或分支名。</div>';
      list.querySelectorAll("button").forEach((button, i) => {
        button.onclick = () => { closeModal(); filtered[i].select(); };
      });
      list.scrollTop = 0;
    }
    input.oninput = results;
    input.onkeydown = (event) => {
      if (event.isComposing || !list.querySelector("button")) return;
      if (event.key === "Enter") list.children[index].click();
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      list.children[index].classList.remove("active");
      index = (index + (event.key === "ArrowUp" ? -1 : 1) + list.childElementCount) % list.childElementCount;
      list.children[index].classList.add("active");
      list.children[index].scrollIntoView({ block: "nearest" });
    };
    results(); input.focus();
  }

  function bind() {
    $("searchBtn").onclick = search;
    $("navToggle").onclick = () => sidebar(true);
    $("navScrim").onclick = () => sidebar(false);
    $("sidebar").addEventListener("click", (event) => {
      if (!event.target.closest("[data-toggle-project], #themeToggleBtn")) sidebar(false);
    });
    $("dockCloseBtn").onclick = closeDock;
    document.addEventListener("keydown", (event) => {
      if (event.isComposing || event.defaultPrevented) return;
      const modal = !$("modalBackdrop").classList.contains("hidden");
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (!modal) search();
        return;
      }
      if (event.key !== "Escape") return;
      if (modal) closeModal();
      else if ($("appShell").classList.contains("nav-open")) sidebar(false);
      else if (state.overviewOpen) { state.overviewOpen = false; renderAll(); }
      else if (state.dockOpen) closeDock();
      else if (state.navMode === "chat" && !state.composerText.trim() && !event.target.closest("input, select, textarea:not(#chatInput)")) engine.abortCurrentRun();
    });
  }

  function auxiliary(mode) {
    const schedule = mode === "schedule";
    const list = schedule ? DATA.schedules : DATA.mcpServers;
    const badge = $(schedule ? "navScheduleBtn" : "navCapBtn").querySelector(".nav-badge");
    badge.textContent = schedule ? `${list.length} · 0核` : `${list.length} MCP`;
    $(schedule ? "newScheduleBtn" : "addMcpBtn").onclick = () => {
      openModal(`<form class="dialog-form" id="addEntry"><strong>${schedule ? "新建定时提示" : "添加 MCP 服务器"}</strong>
        <input required name="name" placeholder="${schedule ? "提示内容" : "服务器名称"}" maxlength="80">
        ${schedule ? '<label>提醒时间 <input required type="datetime-local" name="when"></label>' : '<label>连接方式 <select name="transport" class="chip-select"><option>HTTP</option><option>Stdio</option></select></label>'}
        <span class="dim">仅在本页预览，不会${schedule ? "实际触发任务" : "连接服务或发起授权"}。</span>
        <div class="dialog-actions"><button type="button" id="cancelEntry" class="btn">取消</button><button class="btn btn-prism">添加</button></div></form>`, true);
      $("cancelEntry").onclick = closeModal;
      const form = $("addEntry");
      form.elements.name.focus();
      form.onsubmit = (event) => {
        event.preventDefault();
        const name = form.elements.name.value.trim();
        if (!name) return form.elements.name.focus();
        if (schedule) {
          const when = form.elements.when.value;
          if (new Date(when) <= new Date()) { showToast("请选择未来时间"); return; }
          list.unshift({ title: name, session: "本页演示", trigger: when.replace("T", " "), state: "等待中" });
        } else {
          if (list.some((m) => m.name === name)) { showToast("服务器名称已存在"); return; }
          list.unshift({ name, transport: form.elements.transport.value, tools: 0, auth: "演示配置", enabled: true });
        }
        closeModal(); renderStageBody();
      };
    };
    $("stageBody").querySelectorAll("[data-entry]").forEach((b) => {
      b.onclick = () => {
        const item = list[Number(b.dataset.entry)];
        if (schedule) item.state = item.state === "已暂停" ? "等待中" : "已暂停";
        else if (item.auth === "待 OAuth 登录") {
          openModal('<div class="dialog-form"><strong>需要授权</strong><div>此原型不连接外部账户。请在正式应用完成授权后启用。</div><button class="btn" id="closeAuth">知道了</button></div>', true);
          $("closeAuth").onclick = closeModal;
          return;
        } else item.enabled = !item.enabled;
        renderStageBody();
      };
    });
  }
  return { bind, auxiliary, sidebar };
};
