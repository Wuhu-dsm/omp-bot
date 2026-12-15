/** 两个原型容器分别创建偏好实例，只共享可选值和保存逻辑。 */
window.createSettingsPreferences = (storageKey, apply, notify) => {
  const saveWarning = "浏览器无法保存偏好，更改仅在当前页面生效。";
  let unsaved = false;
  let stored;
  try {
    stored = JSON.parse(localStorage.getItem(storageKey));
  } catch { /* 存储不可用时先用默认值，首次写入失败后再提示。 */ }
  const prefs = {};
  for (const [key, { choices, initial }] of window.settingsCatalog.preferences) {
    prefs[key] = choices.some(option => option.value === stored?.[key]) ? stored[key] : initial;
  }

  function updatePrefs(patch) {
    Object.assign(prefs, patch);
    apply(patch);
    try {
      localStorage.setItem(storageKey, JSON.stringify(prefs));
      unsaved = false;
    } catch {
      unsaved = true;
    }
    return !unsaved;
  }

  function toggleTheme() {
    if (!updatePrefs({ theme: prefs.theme === "dark" ? "light" : "dark" })) notify(saveWarning);
  }

  return { prefs, updatePrefs, toggleTheme, saveWarning, get unsaved() { return unsaved; } };
};
