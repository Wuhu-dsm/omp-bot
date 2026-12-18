// 离线原型输入器：只呈现活动会话，命令和草稿生命周期由入口持有。
import { esc, icon } from './ui.js';
import { activeStage } from './story.js';

/** 构造一次输入器，之后不重建正文编辑节点。 */
export function composerHTML() {
  return `<div class="glass composer-shell">
    <section class="composer-approval" aria-labelledby="composerApprovalTitle" hidden>
      <div class="composer-request">
        <span class="composer-approval-mark" aria-hidden="true">${icon('ShieldAlert', 22)}</span>
        <div class="composer-request-copy">
          <h2 id="composerApprovalTitle">允许修改这个文件吗？</h2>
          <div class="composer-request-scope"><code>Edit src/cache.ts</code><span>仅合并同键并发请求</span></div>
        </div>
      </div>
      <div class="composer-decisions">
        <button id="deny" class="composer-deny" type="button" data-act="deny">拒绝</button>
        <button id="approve" class="composer-primary" type="button" data-act="approve">允许一次</button>
      </div>
    </section>
    <section class="composer-queue" aria-labelledby="composerQueueTitle" hidden>
      <h2 id="composerQueueTitle">待发送</h2>
      <ol id="composerQueue" class="composer-queue-items"></ol>
    </section>
    <div class="composer-paper">
      <ul id="composerFiles" class="composer-files" aria-label="草稿附件" hidden></ul>
      <textarea id="prompt" aria-label="任务草稿" placeholder="描述任务，或问一个问题…" rows="1" spellcheck="false"></textarea>
    </div>
    <div class="composer-bar">
      <div class="composer-picks" role="group" aria-label="输入选项">
        <button id="attachButton" class="composer-option composer-attach" type="button" data-act="attach" aria-haspopup="dialog" aria-label="添加附件" title="添加附件">${icon('Plus', 22)}</button>
        <button id="modelButton" class="composer-option composer-model" type="button" data-act="model" aria-haspopup="dialog">
          ${icon('Orbit', 18)}<span class="composer-option-label"></span><span class="composer-chevron" aria-hidden="true">${icon('ChevronDown', 14)}</span>
        </button>
        <button id="permissionButton" class="composer-option composer-secondary" type="button" data-act="permission" aria-haspopup="dialog">
          ${icon('ShieldCheck', 18)}<span class="composer-option-label"></span>
        </button>
        <button id="modeButton" class="composer-option composer-secondary" type="button" data-act="mode" aria-haspopup="dialog">
          ${icon('SlidersHorizontal', 17)}<span class="composer-option-label"></span>
        </button>
      </div>
      <div class="composer-actions">
        <button id="stop" type="button" data-act="stop" aria-label="停止" title="停止" hidden>${icon('Square', 15)}</button>
        <button id="send" class="composer-primary" type="button" data-act="send" aria-label="发送" title="发送" disabled>
          <span class="composer-send-idle">${icon('ArrowUp', 24)}</span>
          <span class="composer-send-busy">${icon('ListPlus', 22)}</span>
        </button>
      </div>
    </div>
  </div>`;
}

/** 保存原文及光标方向，交给入口按会话保留。 */
export function readDraft(chat) {
  const prompt = document.getElementById('prompt');
  const draft = chat.draft;
  draft.text = prompt.value;
  draft.start = prompt.selectionStart;
  draft.end = prompt.selectionEnd;
  draft.direction = prompt.selectionDirection;
}

let nativeFieldSizing;

/** 输入期间只更新主操作和高度，不刷新选项、列表或正文。 */
export function updateSend(chat) {
  const prompt = document.getElementById('prompt');
  const send = document.getElementById('send');
  const running = !!activeStage(chat);
  const action = running ? 'queue' : 'send';
  if (send.dataset.act !== action) {
    const label = running ? '排队' : '发送';
    send.dataset.act = action;
    send.setAttribute('aria-label', label);
    send.title = label;
  }
  send.disabled = !prompt.value.trim();
  document.getElementById('stop').hidden = !running;
  if (!(nativeFieldSizing ??= CSS.supports('field-sizing', 'content'))) {
    // 仅旧浏览器需要测量，尺寸上限仍由 CSS 控制。
    const scrollTop = prompt.scrollTop;
    prompt.style.blockSize = '0';
    prompt.style.blockSize = `${prompt.scrollHeight}px`;
    prompt.scrollTop = scrollTop;
  }
}

const composerListMarkup = new WeakMap();

function setComposerList(list, items) {
  if (composerListMarkup.get(list) === items) return;
  list.innerHTML = items;
  composerListMarkup.set(list, items);
}

function setComposerChoice(id, name, value) {
  const button = document.getElementById(id);
  const label = button.querySelector('.composer-option-label');
  if (label.textContent === value) return;
  label.textContent = value;
  button.title = `${name}：${value}`;
  button.setAttribute('aria-label', button.title);
}

/** 按会话恢复草稿、选区、选项及运行状态。 */
export function drawComposer(chat) {
  const prompt = document.getElementById('prompt');
  const { text, start, end, direction, files } = chat.draft;
  if (prompt.value !== text) prompt.value = text;
  if (prompt.selectionStart !== start || prompt.selectionEnd !== end || prompt.selectionDirection !== direction) {
    prompt.setSelectionRange(start, end, direction);
  }
  setComposerChoice('modelButton', '模型', chat.model);
  setComposerChoice('permissionButton', '权限', chat.permission);
  setComposerChoice('modeButton', '模式', chat.mode);

  const attachments = document.getElementById('composerFiles');
  attachments.hidden = files.length === 0;
  setComposerList(attachments, files.map((file) => {
    const name = esc(file);
    return `<li>${icon('FileText', 15)}<span title="${name}">${name}</span>
      <button type="button" data-act="remove" data-value="${name}" aria-label="移除附件：${name}" title="移除附件：${name}">${icon('X', 15)}</button></li>`;
  }).join(''));

  const queue = document.getElementById('composerQueue');
  queue.parentElement.hidden = chat.queue.length === 0;
  document.getElementById('composerQueueTitle').innerHTML = `待发送 ${chat.queue.length}` +
    (chat.queue.length && !activeStage(chat) ? ' <button data-act="resume">继续</button>' : '');
  setComposerList(queue, chat.queue.map((entry, index) => {
    const excerpt = esc(entry.text);
    const count = entry.files.length;
    return `<li><span class="composer-queue-text" title="${excerpt}">${excerpt}</span>
      ${count ? `<span class="composer-queue-files" title="${esc(entry.files.join('、'))}">${count} 个附件</span>` : ''}
      <button type="button" data-act="withdraw" data-index="${index}" aria-label="撤回第 ${index + 1} 条排队消息">撤回</button></li>`;
  }).join(''));
  document.querySelector('#composer .composer-approval').hidden = chat.turns.at(-1)?.stage !== 'ask';
  updateSend(chat);
}
