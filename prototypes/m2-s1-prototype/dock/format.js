/** 停驻卡与对话记录共用图标和命令着色，所有外部文字均先转义。 */
window.ompDockFormat = (() => {
  const { esc } = window.OmpPickers;
  const paths = {
    command: "M20 10v8.5c0 .8-.7 1.5-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-13C4 4.7 4.7 4 5.5 4H14M7 9l3 3-3 3m5 0h4",
    question: "M21 11a9 9 0 1 1-6-7.45M9.5 9a2.6 2.6 0 1 1 4.2 2C12.4 12 12 12.3 12 14m0 3h.01",
    answers: "M5 3.5h14A1.5 1.5 0 0 1 20.5 5v12a1.5 1.5 0 0 1-1.5 1.5h-4.5L11 22v-3.5H5A1.5 1.5 0 0 1 3.5 17V5A1.5 1.5 0 0 1 5 3.5ZM9.8 8.8a2.2 2.2 0 1 1 3.5 1.7Q12 11.4 12 12.5m0 3h.01",
    mic: "M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5.5 11v1a6.5 6.5 0 0 0 13 0v-1M12 18.5V22",
    edit: "m4 16 12-12a2.8 2.8 0 0 1 4 4L8 20l-5 1Zm10-10 4 4",
    trash: "M3 6h18M9 6V3h6v3M5.5 6l1 14H17.5l1-14M10 10v6m4-6v6",
    forward: "M4 12h16m-7-7 7 7-7 7",
  };
  function icon(name, size = 16) {
    if (!paths[name]) return window.reviewIcon(name, size);
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="${paths[name]}"/></svg>`;
  }
  function button(label, name, attrs, size) {
    return `<button type="button" class="dk-icon" aria-label="${esc(label)}" title="${esc(label)}"
      ${attrs}>${icon(name, size)}</button>`;
  }
  /** 仅标记命令、参数、引号字符串和连接符，保留所有原始换行与空白。 */
  function command(source) {
    const parts = source.match(/"[^"]*"|'[^']*'|&&|\|\||[;|]|\s+|[^\s;&|]+|./g) || [];
    let first = true;
    return parts.map(part => {
      if (!part.trim()) return part;
      const operator = /^[;&|]/.test(part);
      const kind = operator ? "op" : /^["']/.test(part) ? "str" : first ? "cmd" : "";
      first = operator;
      if (kind) return `<span class="dk-${kind}">${esc(part)}</span>`;
      return esc(part).replace(/^(-+)/, '<span class="dk-op">$1</span>');
    }).join("");
  }
  return { icon, button, command };
})();
