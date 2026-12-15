/** 轮次文件清单。复用对话的折叠状态，整轮审查与单文件定位互不触发折叠。 */
window.renderOmpTurnDiff = function renderOmpTurnDiff(diff) {
  const esc = window.OmpChatViews.esc;
  const stats = ({ add, del }) => `<span class="diff-stat"><em class="add">+${add}</em><em class="del">-${del}</em></span>`;
  const listId = `turn-files-${diff.id}`;
  const label = `第 ${diff.turnNum} 轮改动`;
  const rows = diff.files.map((file, index) => {
    const split = file.path.lastIndexOf("/") + 1;
    const name = file.path.slice(split);
    const directory = split ? `${diff.cwd}/${file.path.slice(0, split - 1)}` : diff.cwd;
    const ext = name.split(".").pop().toUpperCase();
    return `
      <button class="turn-file" data-turn-file="${index}" title="${esc(directory)}/${esc(name)}">
        <span class="turn-file-type" aria-hidden="true">${esc(ext)}</span>
        <span class="turn-file-name">${esc(name)}</span>
        <span class="turn-file-directory">${esc(directory)}</span>
        ${stats(file)}
      </button>`;
  }).join("");

  return `
    <section class="turn-diff-bar turn-enter" data-block-id="${diff.id}" data-turn="${diff.turnNum}"
      data-collapsible="turn_diff" data-open="${!diff.collapsed}" aria-label="${label}">
      <div class="turn-diff-head">
        <button class="collapsible-head" aria-controls="${listId}" aria-expanded="${!diff.collapsed}">
          <span>${diff.files.length} 个文件已更改</span>${stats(diff)}
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <button class="review-jump-btn" data-jump-turn-review="${diff.turnNum}" aria-label="审查${label}">
          <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M6 2h7l4 4v9H6z M13 2v4h4 M3 5v13h11 M9.5 9h4 M11.5 7v4 M9.5 13h4"/>
          </svg>审查
        </button>
      </div>
      <div class="turn-files" id="${listId}">${rows}</div>
    </section>`;
};
