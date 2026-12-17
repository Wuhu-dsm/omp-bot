/** 设置项的展示组件。主题缩略图隔离各自的颜色，完整预览直接继承当前主题。 */
window.renderSettingsGroups = (groups, api) => {
  const { entries } = window.settingsCatalog;
  const { prefs, icon } = api;

  function miniature(choice) {
    return `<span class="settings-mini" data-theme="${choice.value}" aria-hidden="true">
      <span class="settings-mini-nav">${icon("brand", 13)}<i></i><i></i><i></i></span>
      <span class="settings-mini-chat">
        <b></b><i></i><i></i><span>${icon("arrow-up", 11)}</span>
      </span>
    </span>`;
  }

  function themeCard(choice) {
    return `<span class="settings-card">
      ${miniature(choice)}
      <span class="settings-caption">${icon(choice.icon, 17)}${choice.name}
        <span class="settings-tick">${icon("check", 13)}</span>
      </span>
    </span>`;
  }

  function choices(key, render) {
    const item = entries[key];
    return `<div class="settings-choice settings-${item.kind}" role="radiogroup"
        aria-label="${item.label}" ${item.hint ? `aria-describedby="hint-${key}"` : ""}>
      ${item.choices.map(option => `<label>
        <input type="radio" name="${key}" value="${option.value}" ${prefs[key] === option.value ? "checked" : ""}>
        ${render(option)}
      </label>`).join("")}
    </div>`;
  }

  /** 使用静态示例说明实际工作台的视觉层级，无可操作控件或会话数据。 */
  function preview() {
    return `<div class="settings-demo" role="img" tabindex="-1" aria-label="当前主题下的侧栏和对话示例">
      <div class="settings-demo-nav">
        <span>${icon("brand", 16)}omp-bot</span>
        <small>置顶</small><span><i></i>工作台主题</span>
        <small>项目</small><span>${icon("folder", 14)}omp-bot</span>
      </div>
      <div class="settings-demo-chat">
        <span>如何快速切换主题？</span>
        <p>点击顶栏的主题按钮，就能在浅色和深色之间切换。</p>
        <div>描述你的任务… ${icon("arrow-up", 20)}</div>
      </div>
    </div>`;
  }

  const controls = {
    themes: key => choices(key, themeCard),
    preview,
    link: (_, item) => `<button class="settings-link" data-page="${item.target}">
      ${item.label}${icon("chevron-right", 15)}
    </button>`,
    segments: (key, item) => `<div class="settings-row">
      <div><span>${item.label}</span><p id="hint-${key}">${item.hint}</p></div>
      ${choices(key, choice => `<span>${choice.name}</span>`)}
    </div>`,
    keys: (_, item) => `<div class="settings-row settings-binding" tabindex="-1">
      <span>${item.label}</span>
      <span class="settings-keys">${(item.keys.startsWith("⌘") ? ["⌘", item.keys.slice(1)] : item.keys.split("+"))
        .map(key => `<kbd>${key}</kbd>`).join("")}</span>
    </div>`,
  };

  return groups.map(({ label, items }) => `<section class="settings-group">
    <h3>${label}</h3>
    <div class="settings-items">${items.map(key => controls[entries[key].kind](key, entries[key])).join("")}</div>
  </section>`).join("");
};
