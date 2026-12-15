/** 预览与工具行共享的文件标识、离线高亮与复制反馈。 */
window.toolSurface = (() => {
  const { hljs, markdownit } = window.streamVendors;
  const escape = markdownit().utils.escapeHtml;
  const icon = window.reviewIcon;
  const kinds = {
    ts: 'typescript', tsx: 'typescript', md: 'markdown', json: 'json', js: 'javascript',
    jsx: 'javascript', py: 'python', css: 'css', html: 'html', sh: 'bash', rs: 'rust',
  };
  function fileInfo(path) {
    const name = path.split(/[\\/]/).pop();
    const ext = name.split('.').pop().toLowerCase();
    const svg = content => `<svg class="tool-mark" width="16" height="16" viewBox="0 0 20 20"
      fill="currentColor" aria-hidden="true">${content}</svg>`;
    let mark;
    if (ext === 'ts' || ext === 'tsx') {
      mark = svg('<path d="M.4 4.1h9.2v2.2H6.2V16H3.8V6.3H.4zM18.6 4.9l-1 1.9c-.9-.5-1.7-.8-2.7-.8-1.1 0-1.8.4-1.8 1.2 0 .9.8 1.2 2.6 1.9 2.3.8 3.5 1.8 3.5 3.6 0 2.3-1.8 3.6-4.7 3.6-1.6 0-3.2-.4-4.3-1.3l1-2c1 .8 2.2 1.2 3.4 1.2 1.3 0 2-.4 2-1.3 0-.8-.7-1.2-2.5-1.9-2.3-.8-3.6-1.7-3.6-3.6 0-2.1 1.8-3.5 4.4-3.5 1.4 0 2.7.4 3.7 1z"/>');
    } else if (ext === 'md') {
      mark = svg('<path d="M0 15V5h2.7l3 4.1L8.6 5h2.6v10H8.5V9.2l-2.8 3.9-3-3.9V15zm15.2-10h2.6v5.4H20l-3.5 4.3-3.6-4.3h2.3z"/>');
    } else if (ext === 'json') {
      mark = svg('<path fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.45" d="m10 1 8 4.5v9L10 19l-8-4.5v-9zM8 6.8v5c0 2-2 2-2.8.9m9-5.2c-2.7-2.1-5.9.8-2.2 2.2 4.9 1.8 1.2 4.8-1.6 2.6"/>');
    } else mark = icon('file', 15);
    return { name, language: kinds[ext] || ext, mark };
  }
  function highlight(text, language) {
    return hljs.getLanguage(language)
      ? hljs.highlight(text, { language, ignoreIllegals: true }).value
      : escape(text);
  }
  function action(label, glyph, attr = '') {
    return `<button type="button" class="tool-icon" title="${label}" aria-label="${label}" ${attr}>${icon(glyph, 15)}</button>`;
  }
  /** 复制原始文本，避免把行号、复制控件或代码装饰带到剪贴板。 */
  function copy(button, getText) {
    const label = button.title;
    let timer;
    button.onclick = async () => {
      const text = getText();
      let success = true;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        success = false;
      }
      if (!button.isConnected) return;
      clearTimeout(timer);
      const result = success ? '已复制' : '复制失败，请手动选择文本';
      button.innerHTML = icon(success ? 'check' : 'alert', 15);
      button.title = result;
      button.setAttribute('aria-label', result);
      button.dataset.feedback = success ? 'ok' : 'error';
      const notice = button.closest('.stream-stage')?.querySelector('.stream-notice');
      if (notice) notice.textContent = result;
      timer = setTimeout(() => {
        button.innerHTML = icon('copy', 15);
        button.title = label;
        button.setAttribute('aria-label', label);
        delete button.dataset.feedback;
        if (notice?.textContent === result) notice.textContent = '';
      }, 1600);
    };
  }
  return { icon, fileInfo, highlight, escape, action, copy };
})();
