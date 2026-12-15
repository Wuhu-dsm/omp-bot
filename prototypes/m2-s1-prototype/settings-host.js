/** 欢迎页和旧会话原型共用评审页的设置组件。仅处理本页的浮层和焦点归还。 */
window.bindOmpSettings = ({ preferences, beforeOpen, narrow }) => {
  const $ = id => document.getElementById(id);
  const dialog = $("overlay");
  let origin;

  function close() {
    if (!dialog.open) return;
    dialog.close();
    dialog.replaceChildren();
    if ($("sidebar").inert && $("sidebar").contains(origin)) $("sidebarToggleBtn").focus();
    origin = null;
  }

  function open(setting) {
    if (dialog.open) return;
    beforeOpen();
    if (narrow.matches && !$("sidebar").inert) {
      if ($("sidebar").contains(document.activeElement)) $("sidebarToggleBtn").focus();
      $("sidebarToggleBtn").click();
    }
    origin = document.activeElement;
    dialog.showModal();
    window.mountSettings(dialog, { ...preferences, icon: window.reviewIcon, close, setting });
  }

  $("themeToggleBtn").onclick = preferences.toggleTheme;
  $("openSettingsBtn").onclick = event => open(event.detail === 0 ? "theme" : undefined);
  $("sbSendModeBtn").onclick = () => open("mode");
  dialog.oncancel = event => {
    event.preventDefault();
    close();
  };
  dialog.onclick = event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) close();
  };
  return { open, close, visible: () => dialog.open };
};
