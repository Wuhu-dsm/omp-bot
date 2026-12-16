import { esc, flower, icon } from './ui.js';
import { activeDescendants, canReceive, canStop, createChatDemo, durationLabel, isActive, stoppingByOwner } from './chat-state.js';
import { iconButton, renderApproval, renderDetail, renderPlayback, renderRoster, renderTranscript } from './chat-view.js';

function composer(channel) {
  const detail = channel === 'agent';
  const label = detail ? '子代理补充' : '主会话消息';
  return `<form class="chat-composer${detail ? ' chat-agent-composer' : ''}" data-composer="${channel}">
    <label class="chat-sr-only" for="chat-${channel}-draft">${label}</label>
    <textarea id="chat-${channel}-draft" data-focus="${channel}-draft" rows="2" aria-describedby="chat-${channel}-hint"></textarea>
    <div class="chat-composer-bar">${detail ? '' : `<button type="button" class="chat-model-entry" data-chat-action="models" data-focus="models">${icon('cpu', 14)}<span>样例模型</span>${icon('chevron-down', 12)}</button>`}
      <span class="chat-compose-hint" id="chat-${channel}-hint"></span><button type="submit" class="chat-send" data-focus="${channel}-send"></button>
    </div></form>`;
}

/** 挂载独立的评审聊天，不连接模型、Worker 或宿主工具。 */
export function mountChat(root) {
  const params = new URLSearchParams(location.search);
  const narrow = matchMedia('(max-width: 880px)');
  let state = createChatDemo(params.get('scene'));
  const firstAgent = () => state.agents.keys().next().value;
  let view = params.get('view') === 'detail' ? firstAgent() : (params.get('view') === 'chat' || !params.has('view') && narrow.matches ? '' : 'list');
  let expanded = false;
  let playing = false;
  let timer;
  let stopTimer;
  let selection = 'allow';
  let alternative = '';
  let approvalId;
  let previousDecision;
  let returnFocus = 'agents';
  const toggles = new Map();
  const drafts = new Map();
  const panelScroll = new Map();
  const rendered = new WeakMap();

  root.classList.add('s2-chat');
  root.innerHTML = `<section class="chat-main" aria-label="主会话">
    <div class="chat-frame-header"><div class="chat-crumb">${icon('folder', 15)}<span>omp-bot</span><span class="chat-crumb-slash">/</span><span>桌面研发</span></div>
      <button type="button" class="chat-agents-entry" data-chat-action="agents" data-focus="agents" aria-controls="chat-agent-pane">${icon('users', 16)}<span>子代理</span></button></div>
    <div class="chat-main-scroll" tabindex="0" aria-label="主会话记录"><div class="chat-measure"><header class="chat-title"><p>桌面工作台</p><h1>首屏启动链路梳理</h1></header><div class="chat-transcript" data-chat-slot="transcript"></div></div></div>
    <div class="chat-dock chat-measure"><div class="chat-playback" data-chat-slot="playback"></div><div data-chat-slot="approval"></div><div data-chat-slot="queue"></div>
      ${composer('main')}<div class="chat-local-note">本地样例 · 不派发任务、不调用模型、不执行命令</div></div>
  </section>
  <aside class="chat-aside" id="chat-agent-pane" aria-label="子代理动态">
    <header class="chat-aside-header" data-chat-slot="asideHeader"></header><div class="chat-aside-scroll" tabindex="0" aria-label="子代理记录" data-chat-slot="asideBody"></div>
    <div class="chat-aside-dock">${composer('agent')}</div>
  </aside>
  <dialog class="chat-stop-dialog" aria-labelledby="chat-stop-title" aria-describedby="chat-stop-impact">
    <h2 id="chat-stop-title"></h2><p id="chat-stop-impact"></p>
    <div class="chat-stop-actions"><button type="button" data-chat-action="cancel-stop" autofocus>取消</button>
      <button type="button" class="chat-stop-confirm" data-chat-action="confirm-stop">停止此代理</button></div>
  </dialog>`;

  const slots = Object.fromEntries(Array.from(root.querySelectorAll('[data-chat-slot]'), el => [el.dataset.chatSlot, el]));
  const main = root.querySelector('.chat-main');
  const mainScroll = root.querySelector('.chat-main-scroll');
  const agentsEntry = root.querySelector('.chat-agents-entry');
  const aside = root.querySelector('.chat-aside');
  const agentDock = root.querySelector('.chat-aside-dock');
  const stopDialog = root.querySelector('.chat-stop-dialog');
  const forms = Object.fromEntries(Array.from(root.querySelectorAll('form'), form => [form.dataset.composer, {
    form, input: form.querySelector('textarea'), send: form.querySelector('[type="submit"]'), hint: form.querySelector('.chat-compose-hint'),
  }]));
  const focusAt = key => key && root.querySelector(`[data-focus="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });

  function patch(el, html) {
    if (rendered.get(el) === html) return;
    const active = el.contains(document.activeElement) && document.activeElement.dataset.focus;
    const focused = active && document.activeElement;
    const selectionRange = focused instanceof HTMLInputElement && focused.type === 'text' ?
      [focused.selectionStart, focused.selectionEnd] : null;
    const scroll = new Map(Array.from(el.querySelectorAll('[data-message-scroll]'), node => [node.dataset.messageScroll, node.scrollTop]));
    el.innerHTML = html;
    rendered.set(el, html);
    for (const node of el.querySelectorAll('[data-message-scroll]')) node.scrollTop = scroll.get(node.dataset.messageScroll) ?? 0;
    focusAt(active);
    if (selectionRange && el.contains(document.activeElement)) document.activeElement.setSelectionRange(...selectionRange);
  }

  function syncComposer(channel, enabled, hint) {
    const { form, send, input, hint: label } = forms[channel];
    const stop = channel === 'main' && state.running && !input.value.trim();
    const action = stop ? '停止整轮' : channel === 'main' ? '发送主会话消息' : '发送给当前子代理';
    const glyph = stop ? 'stop' : 'arrow-up';
    if (send.title !== action) {
      send.title = action;
      send.setAttribute('aria-label', action);
      send.innerHTML = icon(glyph, 17);
    }
    send.dataset.stop = String(stop);
    send.disabled = !enabled || !stop && !input.value.trim();
    send.hidden = channel === 'agent' && !enabled;
    input.readOnly = !enabled;
    if (label.textContent !== hint) label.textContent = hint;
    form.dataset.readonly = String(!enabled);
  }

  function render(follow = false) {
    const playbackHadFocus = slots.playback.contains(document.activeElement);
    const nextApprovalId = state.pending[0]?.id;
    if (approvalId !== nextApprovalId) {
      approvalId = nextApprovalId;
      selection = 'allow';
      alternative = '';
    }
    const previousMain = mainScroll.scrollTop;
    const previousSide = slots.asideBody.scrollTop;
    const nearEnd = el => el.scrollHeight - el.scrollTop - el.clientHeight < 72;
    const tailMain = follow && nearEnd(mainScroll);
    const tailSide = follow && nearEnd(slots.asideBody);
    aside.hidden = !view;
    main.inert = Boolean(view && (expanded || narrow.matches));
    root.dataset.chatExpanded = String(expanded && Boolean(view));
    agentsEntry.setAttribute('aria-expanded', String(Boolean(view)));
    patch(slots.transcript, renderTranscript(state, toggles));
    patch(slots.playback, renderPlayback(state, playing, playbackHadFocus));
    patch(slots.approval, renderApproval(state, selection, alternative));
    patch(slots.queue, state.queued.length ? `<details class="chat-queue"><summary>${state.queued.length} 条主会话消息待发送 · 确认结束后继续</summary><ol>${state.queued.map(text => `<li class="chat-plain">${esc(text)}</li>`).join('')}</ol></details>` : '');
    forms.main.input.placeholder = state.pending.length ? '补充主会话，确认处理后发送…' : '继续补充主会话…';
    syncComposer('main', true, 'Enter 发送 · Shift+Enter 换行');
    if (view) {
      const agent = state.agents.get(view);
      const leading = agent ? iconButton('back', 'arrow-left', '返回子代理列表') + flower(agent.seed, 20) : icon('users', 19);
      const elapsed = agent?.start != null ? `<span class="chat-elapsed" title="本地样例用时">${icon('clock', 13)}${durationLabel((agent.end ?? state.clock) - agent.start)}</span>` : '';
      const controls = iconButton('expand', expanded ? 'minimize' : 'maximize', expanded ? '还原子代理面板' : '放大子代理面板', `aria-pressed="${expanded}"`) + iconButton('close', 'x', '收起子代理面板');
      patch(slots.asideHeader, `${leading}<h2>${agent ? agent.name : '子代理'}</h2>${elapsed}<div class="chat-aside-controls">${controls}</div>`);
      patch(slots.asideBody, agent ? renderDetail(state, agent, toggles) : renderRoster(state, toggles));
      agentDock.hidden = !agent;
      if (agent) {
        const enabled = canReceive(state, agent.id);
        const stopping = stoppingByOwner(state, agent.id);
        forms.agent.input.placeholder = enabled ? `补充给${agent.name}…` : stopping ? '正在处理停止，不接收补充' : isActive(agent) ? '确认处理后可补充' : '任务已结束，只读';
        syncComposer('agent', enabled, enabled ? '仅发送给此子代理' : stopping ? '等待停止结果' : isActive(agent) ? '请回到主输入器处理确认' : '保留历史记录，不接收新消息');
      }
    }
    if (playbackHadFocus && state.pending.length && !stopDialog.open && !main.inert && !stoppingByOwner(state, state.pending[0].agentId)) {
      focusAt('approval-allow');
    }
    mainScroll.scrollTop = tailMain ? mainScroll.scrollHeight : previousMain;
    slots.asideBody.scrollTop = tailSide ? slots.asideBody.scrollHeight : previousSide;
  }

  /** 切换视图只改变投影：不消费事件、不停止任务，也不混用补充草稿。 */
  function show(next, source = '') {
    if (view) panelScroll.set(view, slots.asideBody.scrollTop);
    if (source && !aside.contains(root.querySelector(`[data-focus="${CSS.escape(source)}"]`))) returnFocus = source;
    view = next;
    if (!view) expanded = false;
    forms.agent.input.value = drafts.get(view) ?? '';
    render();
    slots.asideBody.scrollTop = panelScroll.get(view) ?? 0;
    if (view) focusAt(view === 'list' ? 'close' : 'back');
    else focusAt(returnFocus);
  }

  function schedule() {
    clearTimeout(timer);
    clearTimeout(stopTimer);
    if (stopDialog.open) return;
    if (state.stops.length) {
      stopTimer = setTimeout(() => {
        state.flushStops();
        render();
        schedule();
      }, 950);
    } else if (playing && state.running && !state.pending.length) timer = setTimeout(advance, 1750);
  }

  /** 只在仍有活跃下级时打开确认，等待确认期间样例不推进。 */
  function stopAgent(id, confirmed = false) {
    if (!canStop(state, id)) return;
    const count = activeDescendants(state, id);
    if (count && !confirmed) {
      const agent = state.agents.get(id);
      stopDialog.dataset.agentId = id;
      stopDialog.querySelector('h2').textContent = `停止${agent.name}？`;
      stopDialog.querySelector('p').textContent = `还有 ${count} 位活跃下级。此操作只请求停止所选代理，仍由它负责的作业可能中止；已移交的作业会继续。`;
      stopDialog.showModal();
    } else if (state.requestStop(id)) render();
    schedule();
  }

  stopDialog.addEventListener('close', schedule);

  function advance() {
    state.step();
    if (!state.running || state.pending.length) playing = false;
    render(true);
    schedule();
  }

  function reset(scene, autoplay) {
    const wasDetail = Boolean(view && view !== 'list');
    state = createChatDemo(scene, autoplay);
    toggles.clear();
    drafts.clear();
    panelScroll.clear();
    selection = 'allow';
    alternative = '';
    previousDecision = undefined;
    approvalId = undefined;
    returnFocus = 'agents';
    if (wasDetail) view = firstAgent();
    forms.agent.input.value = '';
    playing = autoplay;
    render();
    mainScroll.scrollTop = slots.asideBody.scrollTop = 0;
    schedule();
  }

  function decide(id, choice, event) {
    if (event.detail > 1 || (event.detail === 1 && previousDecision?.choice === choice &&
      event.timeStamp - previousDecision.time < 350 && Math.abs(event.clientX - previousDecision.x) < 5 && Math.abs(event.clientY - previousDecision.y) < 5)) return;
    if (!state.decide(id, choice, alternative.trim())) return;
    previousDecision = { choice, time: event.timeStamp, x: event.clientX, y: event.clientY };
    selection = 'allow';
    alternative = '';
    playing = !state.pending.length;
    render(true);
    focusAt(state.pending.length ? 'approval-allow' : 'main-draft');
    schedule();
  }

  function submit(channel) {
    const { input } = forms[channel];
    const text = input.value.trim();
    if (!text && channel === 'main' && state.running) {
      state.stop();
      playing = false;
    } else if (!text) return;
    else if (channel === 'agent') {
      if (!state.sendAgent(view, text)) return;
      drafts.delete(view);
      input.value = '';
    } else {
      const newRound = !state.running;
      state.sendMain(text);
      input.value = '';
      if (newRound) playing = true;
    }
    render(true);
    schedule();
  }

  root.addEventListener('click', event => {
    const button = event.target.closest('[data-chat-action]');
    if (!button || button.getAttribute('aria-disabled') === 'true') return;
    const { chatAction: action, id, focus } = button.dataset;
    if (action === 'stop-agent') return stopAgent(id);
    if (action === 'cancel-stop') return stopDialog.close();
    if (action === 'confirm-stop') {
      stopDialog.close();
      return stopAgent(stopDialog.dataset.agentId, true);
    }
    if (action === 'disclose') toggles.set(id, button.getAttribute('aria-expanded') !== 'true');
    else if (action === 'agents') return show(view ? '' : 'list', focus);
    else if (action === 'close') return show('');
    else if (action === 'back') return show('list');
    else if (action === 'agent') return show(id, focus);
    else if (action === 'expand') {
      expanded = !expanded;
      render();
      focusAt(focus);
      return;
    } else if (action === 'models') return window.dispatchEvent(new CustomEvent('settings', { detail: 'models' }));
    else if (action === 'locate-approval') {
      if (main.inert) show('');
      return focusAt(stoppingByOwner(state, state.pending[0]?.agentId) ? 'approval-panel' : `approval-${selection}`);
    } else if (action === 'play') {
      playing = !playing;
      schedule();
    } else if (action === 'step') {
      playing = false;
      return advance();
    } else if (action === 'decide' || action === 'skip') return decide(id, action === 'skip' ? 'skip' : selection, event);
    render();
  });

  root.addEventListener('change', event => {
    if (event.target.name !== 'chat-approval-choice' || event.target.closest('[data-request]').dataset.request !== approvalId) return;
    selection = event.target.value;
    previousDecision = undefined;
    root.querySelector('.chat-alternative').hidden = selection !== 'deny';
  });
  root.addEventListener('input', event => {
    if (event.target.matches('.chat-alternative')) alternative = event.target.value;
    if (event.target === forms.main.input) syncComposer('main', true, forms.main.hint.textContent);
    if (event.target === forms.agent.input) {
      drafts.set(view, event.target.value);
      syncComposer('agent', canReceive(state, view), forms.agent.hint.textContent);
    }
  });
  root.addEventListener('submit', event => {
    event.preventDefault();
    submit(event.target.dataset.composer);
  });
  root.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229 || event.defaultPrevented || stopDialog.contains(event.target)) return;
    if (event.key === 'Escape' && view && aside.contains(event.target)) {
      event.preventDefault();
      show('');
    } else if (event.repeat && (event.key === 'Enter' || event.key === ' ') && event.target.closest('.chat-approval-card')) {
      event.preventDefault();
    } else if (event.key === 'Enter' && event.target.matches('.chat-alternative')) {
      event.preventDefault();
      decide(event.target.closest('[data-request]').dataset.request, 'deny', event);
    } else if (event.key === 'Enter' && !event.shiftKey && event.target.matches('textarea')) {
      event.preventDefault();
      if (!event.target.readOnly && event.target.value.trim()) submit(event.target.form.dataset.composer);
    }
  });
  narrow.addEventListener('change', () => {
    const mainHadFocus = main.contains(document.activeElement);
    render();
    if (mainHadFocus && main.inert) focusAt('close');
  });
  window.addEventListener('scenario', event => reset(event.detail, false));
  window.addEventListener('replay', () => reset(state.scene, true));
  render();
}
