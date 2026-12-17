/** 独立原型评审容器。页面只交换会话快照与意图，不相互引用内部节点。 */
(() => {
  const $ = id => document.getElementById(id);
  const { primaryShortcut } = window.reviewShortcuts;
  $("collapse").title = `切换左侧栏 (${primaryShortcut("B")})`;
  $("searchTrigger").title = `全局搜索 (${primaryShortcut("K")})`;
  // 默认评审页不创建 WebGL 上下文；亮月入口只替换承载样例的阅读表面。
  if (new URLSearchParams(location.search).get("surface") === "moon") {
    document.documentElement.dataset.surface = "moon";
    const canvas = document.createElement("canvas");
    canvas.id = "particleCanvas";
    canvas.setAttribute("aria-hidden", "true");
    document.body.prepend(canvas);
    for (const file of ["moon/shaders.js", "particles.js"]) {
      const script = document.createElement("script");
      script.async = false;
      script.src = `../s1-prototype/${file}`;
      document.head.append(script);
    }
  }
  const icon = window.reviewIcon;
  const sessions = window.reviewSessions;
  const resources = window.mountResourcePanel($("pool"), () => window.resourceSample(sessions), syncRoute);
  const preferences = window.createSettingsPreferences("omp-bot.m2-s1.review.v1", applyPrefs, showNotice);
  const { prefs } = preferences;
  let noticeTimer;
  let origin;
  const labels = { running: "运行中", ready: "空闲", pending: "待确认", asleep: "已休眠" };
  const scenes = {
    stream: ["对话流", "message", window.mountStream],
    mixed: ["正文与工具交替", "code", window.mountStream],
    tools: ["工具卡片", "terminal", window.mountStream],
    search: ["全局搜索", "search", window.mountSearch],
    pool: ["资源占用", "cpu"],
    settings: ["设置", "settings", window.mountSettings],
  };
  const narrow = matchMedia("(max-width: 850px)");
  const menu = $("scenes");
  const dialog = $("overlay");
  const folded = new Set();
  let session;
  const { source, edit, write, manifest, tests, workspace } = window.reviewSnapshots;
  const files = [source, edit, write, manifest, tests, workspace].map(file => ({ file, project: "omp-bot" }));
  let page;
  let unmountModal;
  let currentModal;
  let composing = false;
  let branchCount = 0;

  function escape(text) {
    const node = document.createElement("span");
    node.textContent = text;
    return node.innerHTML;
  }

  function applyPrefs() {
    document.documentElement.dataset.theme = prefs.theme;
    window.OmpParticles?.redraw();
    $("theme").innerHTML = icon(prefs.theme === "dark" ? "sun" : "moon");
    $("preferences").textContent = (prefs.sendKey === "enter" ? "Enter" : primaryShortcut("Enter")) +
      " 发送 · " + (prefs.mode === "steer" ? "插话" : "排队") + "模式";
  }

  function showNotice(message) {
    const notice = $("prefsNotice");
    clearTimeout(noticeTimer);
    notice.textContent = message;
    notice.hidden = false;
    noticeTimer = setTimeout(() => { notice.hidden = true; }, 4500);
  }

  function lamp(status) {
    return `<i class="rv-lamp" data-kind="${status}" aria-hidden="true"></i>`;
  }

  function row(item) {
    return `<button class="rv-row" data-id="${item.id}" title="${item.title} · ${labels[item.status]}"
      aria-current="${item === session}">${lamp(item.status)}<span>${item.title}</span>
      <small>${item.updated}</small></button>`;
  }

  function renderSidebar() {
    const recent = sessions.slice(2);
    const projects = Array.from(new Set(recent.map(item => item.project)));
    $("sessions").innerHTML = `<div class="rv-label">置顶</div>${sessions.slice(0, 2).map(row).join("")}
      <div class="rv-label">项目</div>${projects.map(project => `
      <button class="rv-folder" data-project="${project}" aria-expanded="${!folded.has(project)}">
        ${icon("folder", 14)}${project}${icon("chevron-down", 13)}</button>
      <div class="rv-group" ${folded.has(project) ? "hidden" : ""}>
      ${recent.filter(item => item.project === project).map(row).join("")}</div>`).join("")}`;
    resources.refresh();
  }

  function collapse(value) {
    // 隐藏抽屉前移走焦点，保证设置弹窗关闭后有可见的返回目标。
    if (value && $("sidebar").contains(document.activeElement)) $("collapse").focus();
    $("collapse").setAttribute("aria-expanded", String(!value));
    $("sidebar").hidden = value;
    $("page").inert = !value && narrow.matches;
  }

  // 用可直接打开的片段地址定位评审状态，不在浏览器历史中堆叠弹窗。
  function syncRoute() {
    const id = currentModal || (resources.visible() ? "pool" : session.id);
    const scene = scenes[id] || scenes.stream;
    $("sceneName").textContent = scene[0];
    document.title = scene[0] + " · omp-bot 交互原型";
    for (const button of menu.children) {
      button.setAttribute("aria-current", String(button.dataset.id === (scenes[id] ? id : "stream")));
    }
    if (location.hash !== "#" + id) history.replaceState(null, "", "#" + id);
  }

  function close() {
    resources.close();
    if (!dialog.open) return;
    unmountModal?.();
    dialog.close();
    dialog.replaceChildren();
    // 面板打开期间可能跨过折叠断点，原生对话框无法把焦点还给已隐藏的控件。
    if ($("sidebar").hidden && $("sidebar").contains(origin)) $("collapse").focus();
    origin = null;
    currentModal = null;
    syncRoute();
  }

  /** 评审分支只复制截至选中回复的快照，不启动内核或写入会话目录。 */
  function fork(turns) {
    const serial = ++branchCount;
    const branch = {
      id: `fork-${serial}`, parentId: session.id, project: session.project,
      title: `分支 ${serial} · ${session.title.replace(/^分支 \d+ · /, "")}`,
      updated: "刚刚", status: "asleep",
      body: turns.map(turn => turn.answer).join("\n"),
      turns: structuredClone(turns),
    };
    sessions.splice(2, 0, branch);
    jump(branch.id);
  }

  function jump(id) {
    close();
    menu.hidePopover();
    if (narrow.matches) collapse(true);
    const target = sessions.find(item => item.id === id) || sessions[0];
    if (target === session) return;
    page?.dispose();
    session = target;
    folded.delete(session.project);
    renderSidebar();
    $("crumb").innerHTML = `<span>${session.project}</span><b>/</b><strong>${session.title}</strong>`;
    page = window.mountStream($("page"), { session, escape, icon, jump, fork, rememberFile });
    syncRoute();
  }

  /** 搜索只复用已知文件的最近快照，不扫描项目目录。 */
  function rememberFile(file) {
    const index = files.findIndex(item => item.file.path === file.path);
    if (index === -1) return;
    const [item] = files.splice(index, 1);
    files.unshift({ ...item, file });
  }

  /** 对话框只负责挑选结果，操作与快捷键共用工作台入口。 */
  function searchActions() {
    const light = prefs.theme === "light";
    return [
      { label: "打开设置", icon: "settings", key: primaryShortcut(","), run: () => show("settings", "theme") },
      { label: $("sidebar").hidden ? "展开左侧栏" : "收起左侧栏", icon: "sidebar", key: primaryShortcut("B"),
        run: () => { close(); $("collapse").click(); } },
      { label: light ? "切换到深色主题" : "切换到浅色主题", icon: light ? "moon" : "sun",
        run: () => { close(); $("theme").click(); } },
    ];
  }

  function show(id, setting) {
    menu.hidePopover();
    if (narrow.matches) collapse(true);
    if (currentModal === id) return;
    close();
    if (id === "pool") return resources.open();
    if (!["settings", "search"].includes(id)) return jump(id);
    currentModal = id;
    origin = document.activeElement;
    $("prefsNotice").hidden = true;
    dialog.setAttribute("aria-label", scenes[id][0]);
    dialog.showModal();
    const api = { icon, escape, sessions, jump, close, setting };
    if (id === "settings") Object.assign(api, preferences);
    if (id === "search") Object.assign(api, {
      files, fileInfo: window.toolSurface.fileInfo, actions: searchActions, settings: window.reviewSettings,
      openFile(file) { close(); page.preview(file); },
      openSetting(key) { show("settings", key); },
    });
    unmountModal = scenes[id][2](dialog, api);
    syncRoute();
  }

  document.querySelectorAll("[data-icon]").forEach(el => {
    el.innerHTML = icon(el.dataset.icon, el.dataset.icon === "brand" ? 19 : 16);
  });
  menu.innerHTML = Object.entries(scenes).map(([id, [label, glyph]]) =>
    `<button data-id="${id}">${icon(glyph)}${label}${icon("check", 14)}</button>`).join("");
  menu.onclick = event => {
    const button = event.target.closest("button");
    if (button) show(button.dataset.id);
  };
  $("sessions").onclick = event => {
    const button = event.target.closest("button");
    if (!button) return;
    const { project, id } = button.dataset;
    if (id) return jump(id);
    if (folded.has(project)) folded.delete(project);
    else folded.add(project);
    button.setAttribute("aria-expanded", String(!folded.has(project)));
    button.nextElementSibling.hidden = folded.has(project);
  };
  $("collapse").innerHTML = icon("sidebar", 17);
  $("collapse").onclick = () => collapse(!$("sidebar").hidden);
  $("shade").onclick = () => collapse(true);
  narrow.onchange = () => collapse(narrow.matches);
  $("home").onclick = () => jump("stream");
  $("theme").onclick = preferences.toggleTheme;
  $("searchTrigger").onclick = () => show("search");
  $("settingsTrigger").onclick = event => show("settings", event.detail === 0 ? "theme" : undefined);
  $("preferences").onclick = () => show("settings", "mode");

  dialog.oncancel = event => {
    event.preventDefault();
    if (!composing) close();
  };
  dialog.onclick = event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) close();
  };
  document.addEventListener("compositionstart", () => { composing = true; });
  document.addEventListener("compositionend", () => { composing = false; });
  document.addEventListener("keydown", event => {
    if (event.isComposing || composing || event.keyCode === 229) return;
    if (event.ctrlKey || event.metaKey) {
      if (event.key.toLowerCase() === "k") {
        event.preventDefault();
        show("search");
      } else if (event.key === "," && (!dialog.open || currentModal === "search")) {
        event.preventDefault();
        show("settings", "theme");
      } else if (event.key.toLowerCase() === "b" && (!dialog.open || currentModal === "search")) {
        close();
        event.preventDefault();
        $("collapse").click();
      }
    } else if (event.key === "Escape" && narrow.matches && !resources.visible() && !dialog.open && !menu.matches(":popover-open")) {
      collapse(true);
    }
  });
  applyPrefs();
  collapse(narrow.matches);
  const initial = location.hash.slice(1);
  jump(sessions.some(s => s.id === initial) ? initial : "stream");
  if (Object.hasOwn(scenes, initial)) show(initial);
  window.onhashchange = () => show(location.hash.slice(1));
})();
