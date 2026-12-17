/** 设置目录。分类只引用条目，常规页和专页共用同一份定义。 */
window.settingsCatalog = (() => {
  const { primaryShortcut } = window.reviewShortcuts;
  const entries = {
    theme: {
      label: "外观主题", icon: "sun", kind: "themes", initial: "dark",
      choices: [
        { value: "light", name: "浅色", icon: "sun" },
        { value: "dark", name: "深色", icon: "moon" },
      ],
    },
    mode: {
      label: "运行中发送", icon: "send", kind: "segments", initial: "steer",
      hint: "插话在本轮生效，排队在本轮结束后发送。",
      choices: [{ value: "steer", name: "插话" }, { value: "follow_up", name: "排队" }],
    },
    sendKey: {
      label: "发送快捷键", icon: "keyboard", kind: "segments", initial: "enter",
      hint: "按 Shift+Enter 可以换行。",
      choices: [{ value: "enter", name: "Enter" }, { value: "ctrl_enter", name: primaryShortcut("Enter") }],
    },
    allKeys: { kind: "link", label: "查看全部快捷键", target: "shortcuts" },
    preview: { kind: "preview", label: "工作台预览" },
    newline: { kind: "keys", label: "插入换行", keys: "Shift+Enter" },
    search: { kind: "keys", label: "全局搜索", keys: primaryShortcut("K") },
    sidebar: { kind: "keys", label: "切换左侧栏", keys: primaryShortcut("B") },
    settings: { kind: "keys", label: "打开设置", keys: primaryShortcut(",") },
    find: { kind: "keys", label: "在设置中搜索", keys: primaryShortcut("F") },
    dismiss: { kind: "keys", label: "关闭弹窗", keys: "Esc" },
  };

  const themes = { label: entries.theme.label, items: ["theme"] };
  const pages = {
    general: {
      title: "常规", summary: "调整工作台外观和消息发送方式。",
      groups: [themes, { label: "输入框", items: ["mode", "sendKey", "allKeys"] }],
    },
    appearance: {
      title: "外观", summary: "选择工作台主题，预览对话和侧栏的显示效果。",
      groups: [themes, { label: entries.preview.label, items: ["preview"] }],
    },
    shortcuts: {
      title: "快捷键", summary: "设置消息发送键，查看常用的键盘操作。",
      groups: [
        { label: "对话", items: ["sendKey", "newline"] },
        { label: "工作台", items: ["search", "sidebar", "settings", "find", "dismiss"] },
      ],
    },
  };

  // 搜索结果保留控件和分组，复用项只显示一次。匹配分类时也能查到该页独有的条目。
  function search(query) {
    const seen = new Set();
    return Object.values(pages).flatMap(page => page.groups.flatMap(group => {
      const items = group.items.filter(key => {
        const item = entries[key];
        if (seen.has(key) || item.kind === "link") return false;
        const fields = [page.title, group.label, item.label, item.hint, item.keys,
          ...(item.choices || []).map(choice => choice.name)];
        if (!fields.some(text => text?.toLowerCase().includes(query))) return false;
        seen.add(key);
        return true;
      });
      return items.length ? [{ ...group, items }] : [];
    }));
  }

  // 全局搜索只索引可修改的偏好，跨分类定位使用稳定的键。
  const preferences = Object.entries(entries).filter(([, item]) => item.choices);
  window.reviewSettings = preferences.map(([key, item]) => ({
    key, label: item.label, icon: item.icon, choices: item.choices.map(choice => choice.name),
  }));
  return { entries, pages, preferences, search };
})();
