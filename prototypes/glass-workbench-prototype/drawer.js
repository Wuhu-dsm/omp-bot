/** 资料内页：文件树、标签和卷轴均归当前会话，不接触真实项目。 */
import { esc, icon } from "./ui.js";
import { cacheDiff, sources } from "./drawer-samples.js";

const paths = Object.keys(sources);
const fileName = (file) => file.slice(file.lastIndexOf("/") + 1);
const activeTab = (drawer) => drawer.tabs.find((tab) => tab.key === drawer.active);
const canDiff = (chat, file) => file === "src/cache.ts" && (chat.id === "cache" || chat.turns.some((turn) => turn.stage === "done"));
const shownMode = (chat, tab) => tab.mode === "diff" && canDiff(chat, tab.file) ? "diff" : "source";

// 每种阅读方式单独保存双轴和最后一次主动定位。
function viewFor(tab, mode) {
  tab.views ??= {};
  return tab.views[mode] ??= { top: 0, left: 0, line: null };
}

const tokens = /\/\/.*|"(?:[^"\\]|\\.)*"|\b\d[\d_]*\b|\b(?:async|await|const|else|export|finally|function|if|import|interface|let|new|null|return|throw|try|type|void)\b/g;
function syntax(line) {
  let html = "";
  let start = 0;
  for (const { 0: token, index } of line.matchAll(tokens)) {
    const type = token.startsWith("//") ? "note" : token[0] === '"' || /^\d/.test(token) ? "value" : "word";
    html += `${esc(line.slice(start, index))}<span class="page-syn-${type}">${esc(token)}</span>`;
    start = index + token.length;
  }
  return html + esc(line.slice(start));
}

function treeMarkup(active, inFile) {
  return `<nav class="page-tree${inFile ? " page-tree-inline" : ""}" aria-label="样例文件">
    <div class="page-tree-root">${icon("FolderOpen", 16)}<span>src</span></div>
    <ul>${paths.map((file) => `<li>
      <button type="button" data-act="page-file" data-file="${esc(file)}" ${active === file ? 'aria-current="true"' : ""}>
        ${icon("FileCode", 16)}<span>${esc(fileName(file))}</span>
      </button>
    </li>`).join("")}</ul>
  </nav>`;
}

function tabsMarkup(drawer) {
  return `<div class="page-tabs" role="tablist" aria-label="打开的文件">
    ${drawer.tabs.map(({ key, file }, index) => {
      const selected = key === drawer.active;
      return `<div class="page-tab-cell" role="presentation">
        <button type="button" id="pageTab${index}" class="page-tab-button${selected ? " paired" : ""}" role="tab"
          data-act="page-tab" data-tab="${esc(key)}" aria-selected="${selected}" aria-controls="pageContents"
          aria-label="${esc(file)}" title="${esc(file)}" tabindex="${selected ? 0 : -1}">${icon("FileCode", 16)} ${esc(fileName(file))}</button>
        <button type="button" class="page-tab-close" data-act="page-close" data-close="${esc(key)}" tabindex="-1"
          aria-label="关闭 ${esc(file)}" title="关闭 ${esc(file)}">${icon("X", 13)}</button>
      </div>`;
    }).join("")}
  </div>`;
}

// 样例正文不随会话变化；重复切换只生成一次高亮 HTML。
const painted = new Map();
function rowsMarkup(file, mode) {
  const key = `${file}:${mode}`;
  let markup = painted.get(key);
  if (markup !== undefined) return markup;
  if (mode === "diff") {
    markup = cacheDiff.rows.map(([before, after, line]) => {
      const change = before === null ? "added" : after === null ? "removed" : "";
      return `<div class="page-code-row${change ? ` page-code-${change}` : ""}" data-before="${before ?? ''}" data-line="${after ?? before}">
        <span class="page-gutter page-gutter-diff" aria-hidden="true"><span>${before ?? ""}</span><span>${after ?? ""}</span><span>${change === "added" ? "+" : change === "removed" ? "−" : ""}</span></span><code>${change ? `<span class="sr-only">${change === "added" ? "新增：" : "删除："}</span>` : ""}${syntax(line)}</code>
      </div>`;
    }).join("");
  } else {
    markup = sources[file].map((line, index) => `<div class="page-code-row" data-line="${index + 1}">
      <span class="page-gutter" aria-hidden="true">${index + 1}</span><code>${syntax(line)}</code>
    </div>`).join("");
  }
  painted.set(key, markup);
  return markup;
}

function contentMarkup(chat, tab, mode, line) {
  const isDiff = mode === "diff";
  const tabId = `pageTab${chat.drawer.tabs.indexOf(tab)}`;
  return `<section class="page-content" id="pageContents" role="tabpanel" aria-labelledby="${tabId}">
    <div class="page-file-bar">
      <div class="page-file-label">
        <span class="page-file-parent">src<span aria-hidden="true"> / </span></span><b>${esc(fileName(tab.file))}</b>
        <span class="page-file-line">${line === null ? "" : `第 ${line} 行`}</span>
      </div>
      ${canDiff(chat, tab.file) ? `<div class="page-modes" role="group" aria-label="文件视图">
        <button type="button" data-act="page-mode" data-mode="source" aria-pressed="${!isDiff}">源码</button>
        <button type="button" data-act="page-mode" data-mode="diff" aria-pressed="${isDiff}">改动</button>
      </div>` : ""}
    </div>
    ${isDiff ? `<div class="page-diff-summary"><span>样例改动</span><span class="page-diff-plus" aria-label="新增 ${cacheDiff.added} 行">+${cacheDiff.added}</span><span class="page-diff-minus" aria-label="删除 ${cacheDiff.removed} 行">−${cacheDiff.removed}</span></div>` : ""}
    <div id="codeScroll" class="page-code-scroll" tabindex="0" role="region" aria-label="${esc(tab.file)} ${isDiff ? "改动" : "源码"}">
      <div class="page-code-file">${rowsMarkup(tab.file, mode)}</div>
    </div>
  </section>`;
}

// 键盘切页和删页走同一按钮事件，模型更新、重绘与归焦仍由主程序执行。
function tabsKeydown(event) {
  if (!event.target.matches('[role="tab"]')) return;
  if (event.key === "Delete") {
    event.preventDefault();
    event.target.nextElementSibling.click();
    return;
  }
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const buttons = [...event.currentTarget.querySelectorAll('[role="tab"]')];
  const index = buttons.indexOf(event.target);
  const last = buttons.length - 1;
  const next = event.key === "Home" ? 0 : event.key === "End" ? last : (index + buttons.length + (event.key === "ArrowLeft" ? -1 : 1)) % buttons.length;
  event.preventDefault();
  buttons[next].click();
}

/** 在已布局的外壳内绘制；主动定位只卷动代码区，不带动会话。 */
export function showDrawer(chat, targetLine) {
  const host = document.getElementById("drawer");
  if (!chat) {
    host.replaceChildren();
    return;
  }
  const drawer = chat.drawer;
  const tab = activeTab(drawer);
  const mode = tab && shownMode(chat, tab);
  const view = tab && viewFor(tab, mode);
  const jump = view && Number.isFinite(targetLine);
  if (jump) view.line = targetLine;
  host.innerHTML = `<div class="page-sheet">
    <header class="page-header">
      <h2>会话资料</h2>
      <div class="page-header-actions">
        ${tab ? `<button type="button" id="pageTree" class="icon" data-act="page-tree" aria-label="文件树"
          aria-expanded="${Boolean(drawer.tree)}" title="文件树">${icon("FolderTree", 17)}</button>` : ""}
        <button type="button" id="pageExpand" class="icon" data-act="expand" aria-label="${drawer.expanded ? "还原资料页" : "放大资料页"}"
          title="${drawer.expanded ? "还原资料页" : "放大资料页"}">${drawer.expanded ? icon("Minimize2", 16) : icon("Maximize2", 16)}</button>
        <button type="button" id="pageDismiss" class="icon" data-act="right" aria-label="关闭资料页" title="关闭资料页">${icon("X", 19)}</button>
      </div>
    </header>
    ${tab ? `${tabsMarkup(drawer)}${drawer.tree ? treeMarkup(tab.file, true) : ""}${contentMarkup(chat, tab, mode, view.line)}` :
    `<div class="page-empty"><div class="page-empty-heading"><p>样例文件</p><span>选择文件查看源码。</span></div>${treeMarkup("", false)}</div>`}
  </div>`;
  if (!tab) return;
  const tabList = host.querySelector(".page-tabs");
  tabList.addEventListener("keydown", tabsKeydown);
  const cell = tabList.querySelector('[aria-selected="true"]').parentElement;
  const strip = tabList.getBoundingClientRect();
  const bounds = cell.getBoundingClientRect();
  if (bounds.right > strip.right - 6) tabList.scrollLeft += bounds.right - strip.right + 6;
  else if (bounds.left < strip.left + 6) tabList.scrollLeft += bounds.left - strip.left - 6;
  const scroll = host.querySelector("#codeScroll");
  // 资料引用来自修改前的快照，差异页按旧行号定位，不能把新增声明造成的偏移算进来源。
  const axis = mode === 'diff' ? 'before' : 'line';
  const row = view.line === null ? null : scroll.querySelector(`.page-code-row[data-${axis}="${view.line}"]`);
  if (row) row.classList.add("page-code-location");
  if (jump) {
    scroll.scrollLeft = 0;
    if (row) {
      const top = row.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
      scroll.scrollTop = top - (scroll.clientHeight - row.offsetHeight) / 2;
    }
    view.left = 0;
    view.top = scroll.scrollTop;
  } else {
    scroll.scrollTop = view.top;
    scroll.scrollLeft = view.left;
  }
}

/** 离开当前页或重排前，保存当前会话、文件、模式下的双轴位置。 */
export function saveDrawer(chat) {
  if (!chat?.drawer.open) return;
  const tab = activeTab(chat.drawer);
  const scroll = document.getElementById("codeScroll");
  if (!tab || !scroll) return;
  const view = viewFor(tab, shownMode(chat, tab));
  view.top = scroll.scrollTop;
  view.left = scroll.scrollLeft;
}

/** 只分发资料内动作；外层开合、放大和焦点由主程序负责。 */
export function drawerAction(chat, button) {
  const drawer = chat.drawer;
  const { act, file, tab, close, mode } = button.dataset;
  switch (act) {
    case "page-tree":
      drawer.tree = !drawer.tree;
      return true;
    case "page-file":
      if (!drawer.tabs.some(({ key }) => key === file)) drawer.tabs.push({ key: file, file, mode: "source", origin: "" });
      drawer.active = file;
      drawer.tree = false;
      return true;
    case "page-tab":
      if (drawer.active === tab) return false;
      drawer.active = tab;
      return true;
    case "page-close": {
      const index = drawer.tabs.findIndex(({ key }) => key === close);
      drawer.tabs.splice(index, 1);
      if (drawer.active === close) drawer.active = (drawer.tabs[index] ?? drawer.tabs[index - 1])?.key ?? "";
      return true;
    }
    case "page-mode": {
      const active = activeTab(drawer);
      if (active.mode === mode) return false;
      active.mode = mode;
      return true;
    }
    default:
      return false;
  }
}
