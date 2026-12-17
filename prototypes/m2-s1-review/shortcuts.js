/** 两套原型共用宿主键盘文案，保留各自的交互与样本文本。 */
window.reviewShortcuts = (() => {
  const isMac = navigator.platform.startsWith('Mac');
  return { isMac, primaryShortcut: key => isMac ? `⌘${key}` : `Ctrl+${key}` };
})();
