/* M3-S1 独立交互原型逻辑：驱动多请求乱序审批、双向定位、嵌套折叠、缓存保活与运行中分支 */
(() => {
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const params = new URLSearchParams(location.search);

  const ICONS = {
    terminal: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>',
    file: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>',
    code: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>',
    alert: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
    check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    chevron: '<svg class="chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>',
    chevronDown: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>',
    fork: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><path d="M18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9"/><path d="M12 12v3"/></svg>',
    left: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>',
    right: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>',
    layers: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>',
  };

  let sceneKey = window.M3_S1_SCENES[params.get('scene')] ? params.get('scene') : 'concurrent';
  let state = null;
  let locateTimer = null;

  function loadScene(key) {
    sceneKey = key;
    const raw = clone(window.M3_S1_SCENES[key]);
    state = {
      ...raw,
      activeRequestId: raw.requests[0]?.id ?? null,
      drafts: new Map(),
      foldedCard: false,
      nestedOpen: new Map(),
      locatedId: null,
      branchCount: raw.sessions.filter((s) => s.isBranch).length,
      toast: raw.branchedToast ? { text: '已从第 1 轮创建独立分支（原会话持续运行中）', action: '查看分支' } : null,
    };
    raw.requests.forEach((r) => state.drafts.set(r.id, { selected: 0, text: '' }));
    if (params.get('activeReq') && raw.requests.some((r) => r.id === params.get('activeReq'))) {
      state.activeRequestId = params.get('activeReq');
    }
    if (params.get('expandNested') === '1') {
      raw.turns.forEach((t) => (t.tools || []).forEach((tool) => { if (tool.nested) state.nestedOpen.set(tool.id, true); }));
    }
    render();
    const scroller = document.getElementById('chatScroll');
    if (scroller && params.get('scroll') !== 'top') {
      scroller.scrollTop = scroller.scrollHeight;
    }
  }

  function showToast(text, action) {
    state.toast = { text, action };
    renderToast();
  }

  function activeRequest() {
    if (!state.requests.length) return null;
    return state.requests.find((r) => r.id === state.activeRequestId) || state.requests[0];
  }

  function requestForCall(callId) {
    return state.requests.find((r) => r.toolCallId === callId) || null;
  }

  function renderToast() {
    const host = document.getElementById('toastHost');
    if (!state.toast) { host.innerHTML = ''; return; }
    host.innerHTML = `<div class="toast"><span>${esc(state.toast.text)}</span>${state.toast.action ? `<button type="button" class="toast-action" data-toast-act>${esc(state.toast.action)}</button>` : ''}<button type="button" class="icon-btn" data-toast-close aria-label="关闭提示">×</button></div>`;
    host.querySelector('[data-toast-close]')?.addEventListener('click', () => { state.toast = null; renderToast(); });
    host.querySelector('[data-toast-act]')?.addEventListener('click', () => {
      showToast('原会话保持运行态，独立分支已可在侧栏切换查看', null);
    });
  }

  function renderSidebar() {
    const list = document.getElementById('sessionList');
    document.getElementById('crumbSession').textContent = state.sessionTitle;
    list.innerHTML = state.sessions.map((s) => `
      <li class="session-row-wrap">
        <button type="button" class="session-row" aria-current="${s.active ? 'true' : 'false'}">
          <span class="lamp ${s.status}" aria-hidden="true"></span>
          <span class="session-title">${esc(s.title)}</span>
          ${s.isBranch ? '<span class="session-tag">分支</span>' : ''}
          <span class="session-time">${esc(s.time)}</span>
        </button>
        <button type="button" class="session-more" data-sidebar-fork="${esc(s.id)}" title="从此会话创建分支" aria-label="创建分支">${ICONS.fork}</button>
      </li>
    `).join('');
    list.querySelectorAll('[data-sidebar-fork]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const target = state.sessions.find((s) => s.id === btn.dataset.sidebarFork);
        if (!target) return;
        state.branchCount += 1;
        state.sessions.splice(1, 0, {
          id: `branch-${state.branchCount}`,
          title: `分支 ${state.branchCount} · ${target.title}`,
          time: '刚刚', status: 'idle', isBranch: true,
        });
        renderSidebar();
        showToast(`已从「${target.title}」创建独立分支（原会话不受打断）`, '查看分支');
      });
    });
  }

  function renderAwaitBadge(req) {
    const cur = activeRequest();
    const focused = cur && cur.id === req.id;
    return `<button type="button" class="await-badge${focused ? ' is-focused' : ''}" data-jump-req="${esc(req.id)}" aria-label="${focused ? '正在底部审批此调用' : '点击切到底部审批此调用'}"><span class="dot" aria-hidden="true"></span><span>${focused ? '审批中' : '待审批'}</span></button>`;
  }

  function renderNested(tool) {
    const list = tool.nested;
    if (!list || !list.length) return '';
    const manual = state.nestedOpen.get(tool.id);
    const expanded = manual === true;
    const latest = list[list.length - 1];
    // 默认收起仅显最新 1 条，遇待审批或失败自动露出对应行（手动收起优先）
    const shown = expanded ? list : manual === false ? [latest] : list.filter((item, idx) =>
      idx === list.length - 1 || item.status === 'error' || item.status === 'running' || Boolean(requestForCall(item.id))
    );
    const hiddenCount = list.length - shown.length;
    return `
      <div class="nested-record" data-nested-of="${esc(tool.id)}">
        <div class="nested-head">
          <button type="button" class="nested-toggle" data-toggle-nested="${esc(tool.id)}" aria-expanded="${expanded}">
            ${ICONS.layers}
            <span>内部调用</span>
            <span class="nested-count">· ${list.length} 项${!expanded && hiddenCount > 0 ? `（已折叠 ${hiddenCount} 项）` : ''}</span>
            ${ICONS.chevron}
          </button>
        </div>
        <ul class="nested-list">
          ${shown.map((item) => {
            const req = requestForCall(item.id);
            const loc = state.locatedId === item.id ? ' is-located' : '';
            let right = '';
            if (req) right = renderAwaitBadge(req);
            else if (item.status === 'error') right = `<span class="state-bad">${ICONS.alert}<span>${esc(item.error || '失败')}</span></span>`;
            else if (item.status === 'done') right = `<span class="state-ok">${ICONS.check}<span>${esc(item.time || '完成')}</span></span>`;
            else right = `<span class="state-run">运行中</span>`;
            const isRead = item.origin === 'tool.read';
            const icon = isRead || item.origin === 'tool.edit' ? ICONS.file : ICONS.code;
            return `<li class="nested-item${loc}" data-call-id="${esc(item.id)}">
              <div class="tool-line">
                ${icon}
                <span class="tool-verb">${esc(item.verb)}</span>
                <span class="tool-target${isRead ? ' is-read' : ''}" title="${esc(item.target)}">${esc(item.target)}</span>
                <span class="tool-meta">${right}</span>
              </div>
            </li>`;
          }).join('')}
        </ul>
      </div>
    `;
  }

  function renderToolRow(tool) {
    const req = requestForCall(tool.id);
    const loc = state.locatedId === tool.id ? ' is-located' : '';
    const icon = tool.kind === 'bash' ? ICONS.terminal : tool.kind === 'eval' ? ICONS.code : ICONS.file;
    let right = '';
    if (req) right = renderAwaitBadge(req);
    else if (tool.status === 'done') right = `<span class="state-ok">${ICONS.check}<span>已完成</span></span>`;
    else if (tool.status === 'denied') right = `<span class="state-bad">${ICONS.alert}<span>已拒绝</span></span>`;
    else right = `<span class="state-run">执行中…</span>`;
    return `
      <div class="tool-row${loc}" data-call-id="${esc(tool.id)}">
        <div class="tool-line">
          ${icon}
          <span class="tool-verb">${esc(tool.verb)}</span>
          <span class="tool-target${tool.kind === 'read' ? ' is-read' : ''}" title="${esc(tool.target)}">${esc(tool.short || tool.target)}</span>
          <span class="tool-meta">${right}</span>
        </div>
        ${renderNested(tool)}
      </div>
    `;
  }

  function renderStream() {
    const el = document.getElementById('chatStream');
    const hasPending = state.requests.length > 0;
    const html = state.turns.map((turn, idx) => {
      if (turn.finished) {
        return `
          <section class="stream-turn" data-turn="${esc(turn.id)}">
            <div class="user-wrap"><div class="user-bubble">${esc(turn.user)}</div></div>
            <div class="mixed-head" aria-expanded="false">
              <span class="mixed-head-title">用时 ${esc(turn.duration)} · ${esc(turn.summary)}</span>
              ${ICONS.chevron}
            </div>
            <div class="prose">${turn.reply}</div>
            <div class="receipt-row">
              <div class="receipt-actions">
                <button type="button" class="receipt-btn" data-copy-reply>复制回复</button>
                <button type="button" class="receipt-btn fork-highlight" data-fork-turn="${idx + 1}" title="运行中也可无损创建独立分支，不中断当前会话">
                  ${ICONS.fork}<span>从此处分支</span>
                </button>
              </div>
              <span>${esc(turn.usage)}</span>
            </div>
          </section>
          ${idx === 0 && state.compaction ? `<div class="compaction-divider" role="status">${esc(state.compaction)}</div>` : ''}
        `;
      }
      const headText = hasPending ? `等待你的答复（${state.requests.length} 项）` : '正在继续执行工具';
      const warmHtml = state.warming ? `<span class="warming-inline"><i class="warm-dot" aria-hidden="true"></i><span>保活上下文缓存</span></span>` : '';
      return `
        <section class="stream-turn" data-turn="${esc(turn.id)}">
          <div class="user-wrap"><div class="user-bubble">${esc(turn.user)}</div></div>
          <div class="mixed-group">
            <button type="button" class="mixed-head" aria-expanded="true">
              <span class="mixed-head-title">${esc(headText)}</span>
              <time>${esc(turn.elapsed)}</time>
              ${warmHtml}
              ${ICONS.chevron}
            </button>
            <div class="mixed-list">
              ${(turn.tools || []).map(renderToolRow).join('')}
            </div>
          </div>
          ${(turn.receipts || []).map((r) => `<div class="approval-log"><strong>${esc(r.source)}</strong><span>${esc(r.outcome)}</span></div>`).join('')}
        </section>
      `;
    }).join('');
    el.innerHTML = html;

    el.querySelectorAll('[data-jump-req]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeRequestId = btn.dataset.jumpReq;
        state.foldedCard = false;
        render();
        document.querySelector('#dockRequest .qa-card')?.focus({ preventScroll: true });
      });
    });
    el.querySelectorAll('[data-toggle-nested]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.toggleNested;
        state.nestedOpen.set(id, !(state.nestedOpen.get(id) === true));
        renderStream();
      });
    });
    el.querySelectorAll('[data-fork-turn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.branchCount += 1;
        const turnNo = btn.dataset.forkTurn;
        state.sessions.splice(1, 0, {
          id: `branch-${state.branchCount}`,
          title: `分支 ${state.branchCount} · 第 ${turnNo} 轮副本`,
          time: '刚刚',
          status: 'idle',
          isBranch: true,
        });
        renderSidebar();
        showToast(`已从第 ${turnNo} 轮无损创建分支（当前会话继续运行，待审批未中断）`, '查看分支');
      });
    });
    el.querySelectorAll('[data-copy-reply]').forEach((btn) => {
      btn.addEventListener('click', () => showToast('已复制回复原文', null));
    });
  }

  function locateCall(callId, parentId) {
    if (!callId) return;
    if (parentId) state.nestedOpen.set(parentId, true);
    state.locatedId = callId;
    renderStream();
    const target = document.querySelector(`[data-call-id="${CSS.escape(callId)}"]`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    clearTimeout(locateTimer);
    locateTimer = setTimeout(() => { state.locatedId = null; renderStream(); }, 1800);
  }

  function settleRequest(req, choiceIdx, skipped) {
    const draft = state.drafts.get(req.id) || { selected: 0, text: '' };
    const isDeny = req.kind === 'approval' && choiceIdx === req.options.length - 1;
    const label = skipped ? '已跳过' : req.options[choiceIdx];
    const extra = isDeny && draft.text.trim() ? `（说明：${draft.text.trim()}）` : '';
    const liveTurn = state.turns.find((t) => !t.finished);
    if (liveTurn) {
      liveTurn.receipts = liveTurn.receipts || [];
      liveTurn.receipts.push({ source: req.tabLabel, outcome: `${label}${extra}` });
      for (const tool of liveTurn.tools || []) {
        if (tool.id === req.toolCallId) tool.status = (isDeny || skipped) ? 'denied' : 'done';
        for (const n of tool.nested || []) {
          if (n.id === req.toolCallId) {
            n.status = (isDeny || skipped) ? 'error' : 'done';
            if (isDeny || skipped) n.error = skipped ? '已跳过' : '已拒绝';
            else n.time = '0.3s';
          }
        }
      }
    }
    const idx = state.requests.findIndex((r) => r.id === req.id);
    state.requests.splice(idx, 1);
    state.activeRequestId = state.requests[Math.min(idx, state.requests.length - 1)]?.id ?? null;
    const mainSess = state.sessions.find((s) => s.active);
    if (mainSess) mainSess.status = state.requests.length ? 'attention' : 'active';
    render();
  }

  function renderDock() {
    const host = document.getElementById('dockRequest');
    const req = activeRequest();
    if (!req) { host.hidden = true; host.innerHTML = ''; return; }
    host.hidden = false;
    const idx = state.requests.findIndex((r) => r.id === req.id);
    const total = state.requests.length;
    const draft = state.drafts.get(req.id) || { selected: 0, text: '' };
    const isApproval = req.kind === 'approval';
    const denyIndex = isApproval ? req.options.length - 1 : -1;

    const switcherHtml = total > 1 ? `
      <div class="dk-switcher">
        <div class="dk-tabs" role="tablist" aria-label="并发待处理请求">
          ${state.requests.map((r) => {
            const d = state.drafts.get(r.id);
            const dirty = d && (d.selected !== 0 || d.text.trim().length > 0);
            return `<button type="button" class="dk-tab" role="tab" aria-selected="${r.id === req.id}" data-switch-req="${esc(r.id)}">
              <span class="dk-tab-label">${esc(r.tabLabel)}</span>
              ${dirty ? '<span class="dk-tab-dirty" title="已保留暂存选择"></span>' : ''}
            </button>`;
          }).join('')}
        </div>
        <div class="dk-pager">
          <button type="button" class="icon-btn" data-req-delta="-1" aria-label="上一条请求" ${idx === 0 ? 'disabled' : ''}>${ICONS.left}</button>
          <span>${idx + 1} / ${total}</span>
          <button type="button" class="icon-btn" data-req-delta="1" aria-label="下一条请求" ${idx === total - 1 ? 'disabled' : ''}>${ICONS.right}</button>
        </div>
      </div>
    ` : '';

    const bodyHtml = state.foldedCard ? '' : `
      ${req.code ? `<div class="qa-code">${esc(req.code)}</div>` : ''}
      ${req.info ? `<div class="qa-info-box">${req.info.map((row) => `<div><span>${esc(row.label)}：</span><b>${esc(row.value)}</b></div>`).join('')}</div>` : ''}
      <div class="qa-list">
        ${req.options.map((opt, i) => {
          if (i === denyIndex) return '';
          const boldTarget = req.targetBold && (i === 1 || i === 2) ? ` <b>「${esc(req.targetBold)}」</b>` : '';
          return `<button type="button" class="qa-row" data-pick="${i}" aria-pressed="${draft.selected === i}">
            <span class="qa-key">${i + 1}</span><span>${esc(opt)}${boldTarget}</span>
          </button>`;
        }).join('')}
      </div>
      <div class="qa-bottom">
        ${denyIndex >= 0 ? `<div class="qa-write${draft.selected === denyIndex ? ' is-active' : ''}" data-pick="${denyIndex}">
          <span class="qa-key">${denyIndex + 1}</span>
          <span>拒绝</span>
          <textarea rows="1" id="denyInput" placeholder="（告诉助手可以怎么做）" aria-label="拒绝说明">${esc(draft.text)}</textarea>
        </div>` : '<span></span>'}
        <div class="qa-actions">
          <button type="button" class="qa-skip" data-skip>跳过</button>
          <button type="button" class="qa-commit" data-commit>提交 ↵</button>
        </div>
      </div>
    `;

    host.innerHTML = `
      <form class="qa-card" tabindex="-1">
        ${switcherHtml}
        <div class="qa-source-bar">
          <span class="qa-source-left">${esc(req.sourceLabel)}</span>
          ${req.toolCallId ? `<button type="button" class="qa-locate-btn" data-locate-call>定位调用</button>` : ''}
        </div>
        <header class="qa-head">
          <span class="qa-symbol">${req.kind === 'usage_fallback' ? ICONS.alert : ICONS.terminal}</span>
          <h3>${esc(req.title)}</h3>
          <button type="button" class="icon-btn" data-fold aria-expanded="${!state.foldedCard}" title="${state.foldedCard ? '展开' : '收起'}">${ICONS.chevronDown}</button>
        </header>
        ${bodyHtml}
      </form>
    `;

    host.querySelectorAll('[data-switch-req]').forEach((btn) => {
      btn.addEventListener('click', () => { state.activeRequestId = btn.dataset.switchReq; state.foldedCard = false; render(); });
    });
    host.querySelectorAll('[data-req-delta]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = idx + Number(btn.dataset.reqDelta);
        if (next >= 0 && next < total) { state.activeRequestId = state.requests[next].id; state.foldedCard = false; render(); }
      });
    });
    host.querySelector('[data-locate-call]')?.addEventListener('click', () => locateCall(req.toolCallId, req.parentToolCallId));
    host.querySelector('[data-fold]')?.addEventListener('click', () => { state.foldedCard = !state.foldedCard; renderDock(); });
    host.querySelectorAll('[data-pick]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.id === 'denyInput') return;
        draft.selected = Number(el.dataset.pick);
        state.drafts.set(req.id, draft);
        renderDock();
      });
    });
    const denyInput = host.querySelector('#denyInput');
    if (denyInput) {
      denyInput.addEventListener('focus', () => {
        if (draft.selected !== denyIndex) {
          draft.selected = denyIndex;
          state.drafts.set(req.id, draft);
          host.querySelectorAll('[data-pick]').forEach((n) => n.setAttribute('aria-pressed', 'false'));
          denyInput.closest('.qa-write')?.classList.add('is-active');
        }
      });
      denyInput.addEventListener('input', () => {
        draft.selected = denyIndex;
        draft.text = denyInput.value;
        state.drafts.set(req.id, draft);
      });
    }
    host.querySelector('[data-skip]')?.addEventListener('click', () => settleRequest(req, draft.selected, true));
    host.querySelector('[data-commit]')?.addEventListener('click', () => settleRequest(req, draft.selected, false));
    host.querySelector('form')?.addEventListener('submit', (e) => { e.preventDefault(); settleRequest(req, draft.selected, false); });
  }

  function renderStatus() {
    document.getElementById('statusPending').textContent = state.requests.length ? `待审批 ${state.requests.length} 项` : '无待审批请求';
    const w = document.getElementById('statusWarming');
    w.hidden = !state.warming;
    document.getElementById('warmingToggle').setAttribute('aria-pressed', String(state.warming));
    document.querySelectorAll('.pill-btn').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.scene === sceneKey)));
  }

  function render() {
    renderSidebar();
    renderStream();
    renderDock();
    renderToast();
    renderStatus();
  }

  // 全局控制与快捷键
  document.querySelectorAll('.pill-btn').forEach((btn) => btn.addEventListener('click', () => loadScene(btn.dataset.scene)));
  document.getElementById('themeToggle').addEventListener('click', () => {
    const html = document.documentElement;
    html.dataset.theme = html.dataset.theme === 'dark' ? 'light' : 'dark';
  });
  document.getElementById('warmingToggle').addEventListener('click', () => { state.warming = !state.warming; renderStream(); renderStatus(); });
  document.getElementById('resetBtn').addEventListener('click', () => loadScene(sceneKey));
  document.getElementById('sidebarToggle').addEventListener('click', () => document.getElementById('appShell').classList.toggle('sidebar-collapsed'));
  document.getElementById('stopTurnBtn').addEventListener('click', () => {
    if (!state.requests.length) { showToast('当前没有未决请求', null); return; }
    const count = state.requests.length;
    const liveTurn = state.turns.find((t) => !t.finished);
    if (liveTurn) {
      liveTurn.receipts = (liveTurn.receipts || []).concat(state.requests.map((r) => ({ source: r.tabLabel, outcome: '未作答（已停止本轮）' })));
    }
    state.requests = [];
    state.activeRequestId = null;
    state.warming = false;
    const mainSess = state.sessions.find((s) => s.active);
    if (mainSess) mainSess.status = 'idle';
    render();
    showToast(`已停止本轮并撤回 ${count} 项未决请求`, null);
  });

  document.addEventListener('keydown', (e) => {
    const req = activeRequest();
    if (!req) return;
    const typing = document.activeElement?.tagName === 'TEXTAREA';
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && state.requests.length > 1) {
      e.preventDefault();
      const idx = state.requests.findIndex((r) => r.id === req.id);
      const next = idx + (e.key === 'ArrowRight' ? 1 : -1);
      if (next >= 0 && next < state.requests.length) { state.activeRequestId = state.requests[next].id; render(); }
      return;
    }
    if (typing) return;
    if (/^[1-9]$/.test(e.key)) {
      const i = Number(e.key) - 1;
      if (i < req.options.length) {
        const draft = state.drafts.get(req.id) || { selected: 0, text: '' };
        draft.selected = i;
        state.drafts.set(req.id, draft);
        renderDock();
      }
    }
  });

  if (params.get('theme') === 'light' || params.get('theme') === 'dark') {
    document.documentElement.dataset.theme = params.get('theme');
  }
  if (window.innerWidth <= 850) document.getElementById('appShell').classList.add('sidebar-collapsed');
  loadScene(sceneKey);
})();
