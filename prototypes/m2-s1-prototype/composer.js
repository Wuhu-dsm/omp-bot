/** 欢迎页与会话页共用输入器。草稿保存在页内，发送仅提交本地演示消息。 */
window.createOmpComposer = function createOmpComposer({ state, models, targets, submit, stop }) {
  const { icon, label, option, button, open, esc } = window.OmpPickers;
  const { primaryShortcut } = window.reviewShortcuts;
  const modes = [
    { name: '默认权限', symbol: 'shield', hint: '敏感操作前询问' },
    { name: '只读', symbol: 'lock', hint: '仅查看文件和项目内容' },
    { name: '允许编辑', symbol: 'file', hint: '允许修改项目内的文件' },
  ];
  const drafts = new Map();
  // 设置变更只更新当前按钮提示，保留输入器、附件与选区。
  let syncAction;
  function refreshSendKey() { syncAction?.(); }
  function init(session) {
    return { ...models.initial(session), permission: 0, text: '', files: [] };
  }
  const welcome = init();
  /** 只继承新建时确认的模型和权限，不复制欢迎页的文本和附件。 */
  function inherit(session) {
    drafts.set(session.id, { ...init(), key: welcome.key, levels: new Map(welcome.levels), permission: welcome.permission });
  }
  function mount(root, session, runtime) {
    const first = !session;
    if (session && !drafts.has(session.id)) drafts.set(session.id, init(session));
    const draft = first ? welcome : drafts.get(session.id);
    const inputId = first ? 'welcomeInput' : 'chatInput';
    const sendId = first ? 'welcomeSendBtn' : 'sendChatBtn';
    const $ = id => root.querySelector(`#${id}`);
    root.innerHTML = `<div class="cp-wrap composer-wrap">
      ${first ? targets.markup() : ''}
      <div class="cp-edge"><div class="cp-editor">
        <div class="cp-files"></div>
        <textarea id="${inputId}" rows="1" placeholder="描述你的任务…" aria-label="输入任务"></textarea>
        <div class="cp-bar">
          <input type="file" id="attachmentInput" multiple hidden />
          <button id="attachBtn" class="cp-control" title="添加文件" aria-label="添加文件">${icon('plus')}</button>
          ${button('modelTrigger', '选择模型与思考等级', '')}
          <div class="cp-space"></div>
          ${button('permissionTrigger', '选择权限', '')}
          ${button('contextTrigger', '查看上下文', '')}
          <button type="button" id="${sendId}" class="cp-send" disabled></button>
        </div>
      </div></div>
    </div>`;
    const input = $(inputId);
    const send = $(sendId);
    const attach = $('attachmentInput');
    // 主按钮始终保留同一节点，避免输入或切换状态时丢失焦点。
    function ready() {
      const content = Boolean(draft.text.trim() || draft.files.length);
      const running = runtime?.streaming && !runtime.blocked;
      const action = !running ? 'send' : !content ? 'stop' : state.runningSendMode;
      const title = { send: '发送', stop: '停止本轮', steer: '插话', follow_up: '排队发送' }[action];
      const key = action === 'stop' ? 'Esc' : state.sendKey === 'ctrl_enter' ? primaryShortcut('Enter') : 'Enter';
      if (send.dataset.action !== action) {
        send.dataset.action = action;
        send.innerHTML = icon(action === 'stop' ? 'stop' : 'arrowUp');
      }
      send.setAttribute('aria-label', title);
      send.title = runtime?.blocked ? '连接恢复后可发送' : `${title} (${key})`;
      send.disabled = action !== 'stop' && (Boolean(runtime?.blocked) || !content || !models.get(draft));
    }
    syncAction = ready;
    function files() {
      const strip = root.querySelector('.cp-files');
      strip.innerHTML = draft.files.map(({ name }, i) => `<button type="button" data-remove="${i}"
        title="${esc(name)}" aria-label="移除 ${esc(name)}">${icon('file')}${label(name)}${icon('close')}</button>`).join('');
      strip.onclick = e => {
        const item = e.target.closest('[data-remove]');
        if (!item) return;
        draft.files.splice(Number(item.dataset.remove), 1);
        files();
        input.focus();
      };
      ready();
    }
    function measure() {
      input.style.height = 'auto';
      input.style.height = `${input.scrollHeight}px`;
    }
    function append(items) {
      for (const file of items) {
        if (!draft.files.some(f => f.name === file.name && f.size === file.size && f.lastModified === file.lastModified)) {
          draft.files.push({ name: file.name, size: file.size, lastModified: file.lastModified });
        }
      }
      files();
      input.focus();
    }
    $('attachBtn').onclick = () => attach.click();
    attach.onchange = () => { append(attach.files); attach.value = ''; };
    root.ondragover = e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); };
    root.ondrop = e => {
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      append(e.dataTransfer.files);
    };
    function usage() {
      const model = models.get(draft);
      const limit = model?.contextWindow || 0;
      const used = (session?.used || 0) + Math.ceil(draft.text.length / 2);
      const percent = limit ? Math.min(100, Math.round(used / limit * 100)) : 0;
      return { percent, used, limit };
    }
    function refreshUsage() {
      const { percent, limit } = usage();
      $('contextTrigger').title = limit ? `上下文占用约 ${percent}%` : '上下文容量未知';
      $('contextTrigger').innerHTML = `<svg class="cp-meter" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="7.3"/><circle cx="10" cy="10" r="7.3" pathLength="100" stroke-dasharray="${percent} 100"/></svg>`;
      ready();
    }
    function refresh() {
      const model = models.get(draft);
      const mode = modes[draft.permission];
      const trigger = $('modelTrigger');
      trigger.innerHTML = models.display(draft);
      trigger.title = model ? `${model.provider} · ${model.name}` : '尚未配置模型';
      $('permissionTrigger').innerHTML = icon(mode.symbol) + label(mode.name) + icon('down');
      $('permissionTrigger').title = mode.name;
      refreshUsage();
    }
    $('modelTrigger').onclick = () => models.show($('modelTrigger'), draft, refresh);
    $('permissionTrigger').onclick = () => open($('permissionTrigger'),
      modes.map((m, i) => option(i, m.name, draft.permission === i, m.symbol, m.hint)).join(''),
      'permissions', key => { draft.permission = Number(key); refresh(); }, true);
    $('contextTrigger').onclick = () => {
      const { percent, used, limit } = usage();
      const number = n => n.toLocaleString('zh-CN');
      open($('contextTrigger'), `<div class="cp-usage">
        <strong>上下文用量<span>${limit ? `${percent}%` : '未知'}</span></strong>
        <progress max="100" value="${percent}"></progress>
        估算 ${number(used)} / ${limit ? number(limit) : '未知'} 词元
        ${draft.files.length ? '<small>不含附件内容</small>' : ''}</div>`, 'context', null, true);
    };
    input.value = draft.text;
    if (draft.selection) input.setSelectionRange(...draft.selection);
    input.onselect = input.onblur = () => {
      draft.selection = [input.selectionStart, input.selectionEnd, input.selectionDirection];
    };
    input.oninput = () => {
      draft.text = input.value;
      measure();
      refreshUsage();
    };
    input.onkeydown = e => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape' && !e.repeat && !document.querySelector(':popover-open,dialog[open],.m2-action-menu,#modalBackdrop:not(.hidden)') && send.dataset.action === 'stop') {
        e.preventDefault();
        stop();
      }
      if (e.key !== 'Enter' || e.shiftKey || e.altKey) return;
      if ((state.sendKey === 'ctrl_enter') !== (e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      if (!e.repeat && send.dataset.action !== 'stop') send.click();
    };
    send.onclick = e => {
      if (send.dataset.action === 'stop') {
        if (e.detail < 2) stop();
        return;
      }
      const model = models.get(draft);
      if (!model || send.disabled) return;
      const message = {
        kind: 'user', text: draft.text.trim(), files: draft.files.map(file => file.name),
        permission: modes[draft.permission].name, model: model.id, provider: model.provider,
        thinking: model.reasoning ? models.effort(draft, model) : null,
      };
      if (submit(message) === false) return;
      draft.text = input.value = '';
      draft.selection = null;
      draft.files = [];
      files();
      measure();
      refreshUsage();
    };
    if (first) targets.bind(root);
    files();
    measure();
    refresh();
    return ready;
  }
  return { mount, inherit, refreshSendKey };
};
