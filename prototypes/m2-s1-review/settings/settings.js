/** 面板负责导航和本地筛选，持久化和工作台同步由宿主负责。 */
window.mountSettings = (root, api) => {
  const { icon } = api;
  const { pages, search } = window.settingsCatalog;
  let current = "general";
  let composing = false;

  root.innerHTML = `<section class="settings-panel" tabindex="-1">
    <aside class="settings-sidebar">
      <div class="settings-search">
        ${icon("search", 16)}
        <input placeholder="搜索设置" aria-label="搜索设置" autocomplete="off" spellcheck="false">
        <button aria-label="清除搜索" hidden>${icon("x", 15)}</button>
      </div>
      <nav class="settings-categories" aria-label="设置分类">
        <div>设置</div>
        ${Object.entries(pages).map(([id, page]) =>
          `<button data-page="${id}">${page.title}</button>`).join("")}
      </nav>
      <div class="settings-brand">${icon("brand", 20)}omp-bot</div>
    </aside>
    <div class="settings-main">
      <div class="settings-warning" role="status" hidden>${icon("alert", 16)}${api.saveWarning}</div>
      <div class="settings-scroll">
        <div class="settings-content">
          <header><h2></h2><p aria-live="polite"></p></header>
          <div class="settings-groups"></div>
        </div>
      </div>
    </div>
    <button class="settings-close" aria-label="关闭设置" title="关闭设置">${icon("x", 21)}</button>
  </section>`;

  const panel = root.querySelector(".settings-panel");
  const input = panel.querySelector("input");
  const reset = panel.querySelector(".settings-search button");
  const nav = panel.querySelector(".settings-categories");
  const scroll = panel.querySelector(".settings-scroll");
  const list = panel.querySelector(".settings-groups");
  const warning = panel.querySelector(".settings-warning");
  warning.hidden = !api.unsaved;

  function render() {
    const query = input.value.trim().toLowerCase();
    const page = pages[current];
    const groups = query ? search(query) : page.groups;
    const count = groups.reduce((sum, group) => sum + group.items.length, 0);
    reset.hidden = !input.value;
    for (const button of nav.querySelectorAll("button")) {
      button.setAttribute("aria-current", !query && button.dataset.page === current ? "page" : "false");
    }
    scroll.querySelector("h2").textContent = query ? "搜索结果" : page.title;
    scroll.querySelector("header p").textContent = !query ? page.summary :
      count ? `找到 ${count} 项相关设置` : "没有匹配的设置，试试其他关键词。";
    list.innerHTML = count ? window.renderSettingsGroups(groups, api) :
      `<button class="settings-reset">清除搜索</button>`;
    scroll.scrollTop = 0;
  }

  function clearQuery() {
    input.value = "";
    render();
    input.focus();
  }

  /** 只滚动设置正文。短窗口下先保证实际焦点可见。 */
  function locate(key) {
    const target = key ? list.querySelector(`input[name="${key}"]:checked`) :
      list.querySelector("input:checked, .settings-binding, .settings-demo, .settings-reset");
    if (!target) return;
    target.focus({ preventScroll: true, focusVisible: true });
    const row = target.closest(".settings-row, label") || target;
    row.scrollIntoView({ block: "nearest" });
  }

  panel.onclick = event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.matches(".settings-close")) return api.close();
    if (button.matches(".settings-reset") || button === reset) return clearQuery();
    if (button.dataset.page) {
      current = button.dataset.page;
      input.value = "";
      render();
      if (!nav.contains(button)) nav.querySelector('[aria-current="page"]').focus();
    }
  };

  // 选项使用原生单选行为。原地更新可保留输入光标、滚动位置和焦点。
  list.onchange = ({ target }) => {
    warning.hidden = api.updatePrefs({ [target.name]: target.value });
  };
  input.addEventListener("compositionstart", () => { composing = true; });
  input.addEventListener("compositionend", () => { composing = false; render(); });
  input.oninput = event => { if (!composing && !event.isComposing) render(); };
  panel.onkeydown = event => {
    if (composing || event.isComposing || event.keyCode === 229) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
      event.preventDefault();
      input.focus();
      input.select();
    } else if (event.key === "Escape" && input.value) {
      event.preventDefault();
      clearQuery();
    } else if (event.target === input && event.key === "Enter") {
      event.preventDefault();
      locate();
    }
  };

  render();
  if (api.setting) locate(api.setting);
  else panel.focus({ preventScroll: true });
};
