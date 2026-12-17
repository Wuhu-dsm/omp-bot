(() => {
  const data = window.M3_S2_DATA;
  const state = {
    scene: 'review',
    planEnabled: true,
    drawerOpen: true,
    drawerExpanded: false,
    drawerTab: 'preview',
    refineOpen: false,
    popover: null,
    slashIndex: 0,
    tierRole: 'default',
    strategyId: 'compact',
    markdown: data.planMarkdown,
    edited: false,
  };

  const $ = (id) => document.getElementById(id);
  const icons = {
    bulb: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6M10 22h4"/></svg>',
    pin: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>',
    doc: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4M8 13h8M8 17h5"/></svg>',
    fork: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><path d="M18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9M12 12v3"/></svg>',
    ring: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.22-8.56"/></svg>',
    gear: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  };

  function showToast(text) {
    const el = $('toast');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  function escapeHtml(text) {
    return text.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  }

  function renderInline(text) {
    return escapeHtml(text).replace(/`([^`]+)`/g, '<code>$1</code>');
  }

  function renderMarkdown(md) {
    const lines = md.split('\n');
    const toc = [];
    let html = '';
    let inList = false;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) {
        if (inList) { html += '</ul>'; inList = false; }
        continue;
      }
      const heading = /^#{1,3}\s+(.+)$/.exec(line);
      if (heading) {
        if (inList) { html += '</ul>'; inList = false; }
        const id = `sec-${toc.length + 1}`;
        toc.push({ id, text: heading[1] });
        html += `<h3 id="${id}">${renderInline(heading[1])}</h3>`;
        continue;
      }
      const bullet = /^-\s+(.+)$/.exec(line);
      if (bullet) {
        if (!inList) { html += '<ul>'; inList = true; }
        html += `<li>${renderInline(bullet[1])}</li>`;
        continue;
      }
      if (inList) { html += '</ul>'; inList = false; }
      html += `<p>${renderInline(line)}</p>`;
    }
    if (inList) html += '</ul>';
    return { html, toc };
  }

  function slashMatches(raw) {
    const m = /^\s*\/([^\s/]*)$/.exec(raw);
    if (!m) return null;
    const q = m[1].toLowerCase();
    return data.slashCommands.filter((item) => !q || item.name.startsWith(q) || item.title.includes(q));
  }

  function renderSlashMenu() {
    const input = $('composerInput');
    const matches = slashMatches(input.value);
    const menu = $('slashMenu');
    if (!matches || !matches.length) {
      menu.hidden = true;
      return;
    }
    const planIdx = matches.findIndex((m) => m.name === 'plan');
    if (state.slashIndex >= matches.length) state.slashIndex = planIdx >= 0 ? planIdx : 0;
    menu.hidden = false;
    menu.innerHTML = matches.map((item, idx) => {
      const desc = item.name === 'plan' ? (state.planEnabled ? item.descOff : item.descOn) : item.desc;
      return `<button type="button" role="option" class="slash-row" aria-selected="${idx === state.slashIndex}" data-slash="${item.name}">` +
        `${icons[item.icon] || icons.bulb}` +
        `<span class="slash-title">${escapeHtml(item.title)}</span>` +
        `<span class="slash-desc">${escapeHtml(desc)}</span>` +
        `<span class="slash-cmd">/${escapeHtml(item.name)}</span></button>`;
    }).join('');
    menu.querySelectorAll('[data-slash]').forEach((btn) => {
      btn.addEventListener('click', () => runSlash(btn.dataset.slash));
    });
  }

  function runSlash(name) {
    $('composerInput').value = '';
    if (name === 'plan') {
      state.planEnabled = !state.planEnabled;
      if (!state.planEnabled) state.drawerOpen = false;
      state.popover = null;
      showToast(state.planEnabled ? '已开启计划模式（@plan 临时模型就绪）' : '已退出计划模式并还原原模型');
    } else if (name === 'plan-review') {
      state.drawerOpen = !state.drawerOpen;
    } else {
      showToast(`已触发本机命令：/${name}`);
    }
    render();
  }

  function renderStream(sceneCfg) {
    const wrap = $('streamArea');
    const blocks = sceneCfg.stream.map((item) => {
      if (item.role === 'user') return `<div class="user-bubble">${escapeHtml(item.text)}</div>`;
      if (item.role === 'assistant') return `<div class="assistant-text">${renderInline(item.text)}</div>`;
      if (item.role === 'tools') {
        const rows = item.items.map((row) => (
          `<div class="tool-line"><span class="verb">${escapeHtml(row.verb)}</span>` +
          `<span class="${row.status === 'blocked' ? 'blocked' : 'file'}">${escapeHtml(row.target)}</span>` +
          `${row.status === 'ok' ? '<span class="ok">✓</span>' : ''}</div>`
        )).join('');
        return `<div><div class="tool-group-title">${escapeHtml(item.summary)} ›</div>${rows}</div>`;
      }
      if (item.role === 'plan-card') {
        return `<div class="plan-submit-card">` +
          `<div class="plan-submit-info">` +
          `<div class="plan-submit-title">${icons.bulb}<span>${escapeHtml(item.title)}</span></div>` +
          `<div class="plan-submit-sub">${escapeHtml(item.sub)}</div>` +
          `</div>` +
          `<button type="button" class="plan-submit-btn" data-open-plan="">${escapeHtml(item.action)}</button>` +
          `</div>`;
      }
      return '';
    }).join('');
    wrap.innerHTML = `<div class="turn-wrap">${blocks}</div>`;
    wrap.querySelectorAll('[data-open-plan]').forEach((btn) => {
      btn.addEventListener('click', () => { state.drawerOpen = true; render(); });
    });
  }

  function render() {
    const sceneCfg = data.scenes[state.scene];
    document.querySelectorAll('[data-scene]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.scene === state.scene);
    });

    $('bodyGrid').classList.toggle('drawer-closed', !state.drawerOpen);
    $('bodyGrid').classList.toggle('drawer-expanded', state.drawerOpen && state.drawerExpanded);
    $('activeLamp').className = `lamp ${state.planEnabled ? 'lamp-plan' : 'lamp-idle'}`;

    const input = $('composerInput');
    input.placeholder = state.planEnabled ? '描述你的任务以生成计划…' : '描述你的任务…';
    $('planDivider').hidden = !state.planEnabled;
    $('planInlineWrap').hidden = !state.planEnabled;
    $('planInlineDot').hidden = sceneCfg.approved || state.scene === 'plan-active';
    $('planInlineBtn').setAttribute('aria-expanded', String(state.popover === 'plan'));
    $('planPopover').hidden = state.popover !== 'plan';
    $('sendBtn').classList.toggle('is-ready', Boolean(input.value.trim()));
    $('sbPlanFlag').hidden = !state.planEnabled;
    $('modelChipText').textContent = state.planEnabled ? 'claude-opus-4' : 'claude-sonnet-4 · 高';
    $('modelPlanTag').hidden = !state.planEnabled;

    $('drawerTitle').textContent = data.planTitle;
    $('drawerPath').textContent = data.planPath;
    $('drawerStatus').textContent = sceneCfg.status;
    $('drawerStatus').dataset.tone = sceneCfg.approved ? 'approved' : 'plan';
    $('drawerSync').hidden = !state.edited;

    const preview = state.drawerTab === 'preview';
    $('tabPreview').setAttribute('aria-selected', String(preview));
    $('tabSource').setAttribute('aria-selected', String(!preview));
    $('tocAnchor').hidden = !preview;
    $('planPreview').hidden = !preview;
    $('planEditor').hidden = preview;

    const rendered = renderMarkdown(state.markdown);
    $('planPreview').innerHTML = rendered.html;
    if ($('planEditor').value !== state.markdown) $('planEditor').value = state.markdown;

    $('tocCountLabel').textContent = `目录 · ${rendered.toc.length} 节`;
    $('tocToggleBtn').setAttribute('aria-expanded', String(state.popover === 'toc'));
    const tocMenu = $('tocMenu');
    tocMenu.hidden = !preview || state.popover !== 'toc';
    tocMenu.innerHTML = rendered.toc.map((h) => (
      `<button type="button" class="pop-item" data-jump="${h.id}"><span>${escapeHtml(h.text)}</span></button>`
    )).join('');
    tocMenu.querySelectorAll('[data-jump]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.popover = null;
        render();
        document.getElementById(btn.dataset.jump)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    $('drawerFooter').hidden = sceneCfg.approved;
    const currentTier = data.tiers.find((t) => t.role === state.tierRole) || data.tiers[0];
    $('tierBtnText').textContent = `${currentTier.label} · ${currentTier.model}`;
    $('tierBtn').setAttribute('aria-expanded', String(state.popover === 'tier'));
    const tierMenu = $('tierMenu');
    tierMenu.hidden = state.popover !== 'tier';
    tierMenu.innerHTML = data.tiers.map((tier) => (
      `<button type="button" role="menuitem" class="pop-item" data-tier="${tier.role}" data-selected="${tier.role === state.tierRole}">` +
      `<strong>${escapeHtml(tier.label)} · ${escapeHtml(tier.model)}</strong>` +
      `<small>${escapeHtml(tier.keepDisabledReason ? `保留上下文不可用（${tier.usage}）` : `窗口余量充足（${tier.usage}）`)}</small></button>`
    )).join('');
    tierMenu.querySelectorAll('[data-tier]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.tierRole = btn.dataset.tier;
        if (state.strategyId === 'keep' && data.tiers.find((t) => t.role === state.tierRole)?.keepDisabledReason) {
          state.strategyId = 'compact';
        }
        state.popover = null;
        render();
      });
    });

    $('refineBox').hidden = !state.refineOpen;
    const activeStrategy = data.strategies.find((s) => s.id === state.strategyId) || data.strategies[0];
    $('executeMainBtn').textContent = activeStrategy.label;
    $('strategyMenuBtn').setAttribute('aria-expanded', String(state.popover === 'strategy'));
    const stratMenu = $('strategyMenu');
    stratMenu.hidden = state.popover !== 'strategy';
    stratMenu.innerHTML = data.strategies.map((item) => {
      const disabled = item.id === 'keep' && Boolean(currentTier.keepDisabledReason);
      const desc = disabled
        ? currentTier.keepDisabledReason
        : item.id === 'keep' ? `${item.desc}（${currentTier.usage}）` : item.desc;
      return `<button type="button" role="menuitem" class="pop-item" data-strategy="${item.id}" data-selected="${item.id === state.strategyId}" ${disabled ? 'disabled' : ''}>` +
        `<strong>${escapeHtml(item.label)}</strong><small>${escapeHtml(desc)}</small></button>`;
    }).join('');
    stratMenu.querySelectorAll('[data-strategy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.strategyId = btn.dataset.strategy;
        state.popover = null;
        render();
        showToast(`已切换策略：${data.strategies.find((s) => s.id === state.strategyId).label}`);
      });
    });

    renderStream(sceneCfg);
    renderSlashMenu();
  }

  function applyScene(name) {
    const cfg = data.scenes[name];
    if (!cfg) return;
    state.scene = name;
    state.planEnabled = cfg.planEnabled;
    state.drawerOpen = cfg.drawerOpen;
    state.drawerExpanded = false;
    state.drawerTab = cfg.drawerTab;
    state.refineOpen = cfg.refineOpen;
    state.popover = null;
    state.slashIndex = name === 'slash' ? 1 : 0;
    $('composerInput').value = cfg.composerText || '';
    if (cfg.refineText) $('refineInput').value = cfg.refineText;
    render();
  }

  function togglePopover(kind) {
    state.popover = state.popover === kind ? null : kind;
    render();
  }

  document.querySelectorAll('[data-scene]').forEach((btn) => {
    btn.addEventListener('click', () => applyScene(btn.dataset.scene));
  });
  $('themeBtn').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    $('themeBtn').textContent = next === 'dark' ? '浅色' : '深色';
  });
  $('composerInput').addEventListener('input', () => {
    state.slashIndex = 0;
    render();
  });
  $('composerInput').addEventListener('keydown', (event) => {
    if (event.shiftKey && event.key === 'Tab') {
      event.preventDefault();
      runSlash('plan');
      return;
    }
    const matches = slashMatches(event.currentTarget.value);
    if (!matches?.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      state.slashIndex = (state.slashIndex + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
      renderSlashMenu();
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      runSlash(matches[state.slashIndex].name);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      $('slashMenu').hidden = true;
    }
  });
  $('planInlineBtn').addEventListener('click', () => togglePopover('plan'));
  $('popOpenDrawer').addEventListener('click', () => { state.popover = null; state.drawerOpen = true; render(); });
  $('popExitPlan').addEventListener('click', () => runSlash('plan'));
  $('tocToggleBtn').addEventListener('click', () => togglePopover('toc'));
  $('tierBtn').addEventListener('click', () => togglePopover('tier'));
  $('strategyMenuBtn').addEventListener('click', () => togglePopover('strategy'));
  $('expandDrawerBtn').addEventListener('click', () => { state.drawerExpanded = !state.drawerExpanded; render(); });
  $('closeDrawerBtn').addEventListener('click', () => { state.drawerOpen = false; state.drawerExpanded = false; render(); });
  $('tabPreview').addEventListener('click', () => { state.drawerTab = 'preview'; state.popover = null; render(); });
  $('tabSource').addEventListener('click', () => { state.drawerTab = 'source'; state.popover = null; render(); });
  $('planEditor').addEventListener('input', (event) => {
    state.markdown = event.currentTarget.value;
    state.edited = true;
    $('drawerSync').hidden = false;
  });
  $('refineBtn').addEventListener('click', () => { state.refineOpen = !state.refineOpen; render(); });
  $('cancelRefineBtn').addEventListener('click', () => { state.refineOpen = false; render(); });
  $('submitRefineBtn').addEventListener('click', () => {
    state.refineOpen = false;
    showToast('已将修订意见与源码修改打回继续规划');
    render();
  });
  $('saveBtn').addEventListener('click', () => showToast('已另存计划至 cold-index-refactor.md（审阅保持打开）'));
  $('executeMainBtn').addEventListener('click', () => {
    const label = data.strategies.find((s) => s.id === state.strategyId)?.label || '压缩上下文并执行';
    applyScene('executing');
    showToast(`已批准计划：${label}`);
  });

  const params = new URLSearchParams(location.search);
  if (params.get('theme') === 'light') {
    document.documentElement.dataset.theme = 'light';
    $('themeBtn').textContent = '深色';
  }
  applyScene(params.get('scene') || 'review');
  const pop = params.get('popover');
  if (pop) {
    state.popover = pop;
    render();
  }
})();
