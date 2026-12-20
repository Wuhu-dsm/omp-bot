const modelCatalog = [
  // 原型坐标只用于比较布局，不代表供应商报价或基准测试。
  ['xai', 'Grok 4.7', 'grok-4.7', 35, 87, 1.8, 'smol', 'standard'],
  ['openai-codex', 'GPT-6.3 Astra', 'gpt-6.3-astra', 61, 33, 10.5, 'plan advisor', 'full'],
  ['gemini', 'Gemini Neon', 'gemini-neon', 62, 76, 4.8, 'vision', 'extended'],
  ['minimax', 'MiniMax M4', 'minimax-m4', 44, 89, 0.59, 'free', 'standard'],
  ['openai-codex', 'GPT-6.2 Sol', 'gpt-6.2-sol', 57, 37, 3.6, 'task', 'full'],
  ['deepseek', 'DeepSeek V4 Flash', 'deepseek-v4-flash', 40, 136, 0.36, 'free', 'standard'],
  ['anthropic', 'Claude Sonnet 4.5', 'claude-sonnet-4-5', 52, 65, 5.5, '', 'extended'],
  ['openai', 'GPT-4o', 'gpt-4o', 31, 119, 4.2, '', 'fixed'],
  ['moonshot', 'Kimi K2.6', 'kimi-k2.6', 42, 71, 1.15, '', 'standard'],
  ['openai', 'GPT-6.1 Terra', 'gpt-6.1-terra', 51, 68, 1.94, '', 'extended'],
  ['anthropic', 'Claude Haiku 5.5', 'claude-haiku-5-5', 37, 124, 0.21, '', 'standard'],
  ['anthropic', 'Claude Opus 4.7', 'claude-opus-4-7', 65, 43, 12.5, '', 'extended'],
  ['gemini', 'Gemini 2.5 Pro', 'gemini-2.5-pro', 49, 58, 2.9, '', 'standard'],
  ['openai', 'GPT-5 Codex', 'gpt-5-codex', 48, 61, 3.1, '', 'standard'],
  ['openai', 'o3-mini', 'o3-mini', 29, 107, 0.62, '', 'standard'],
  ['xai', 'Grok 4 Fast', 'grok-4-fast', 26, 163, 0.28, '', 'standard'],
  ['deepseek', 'DeepSeek V4 Pro', 'deepseek-v4-pro', 50, 83, 1.45, '', 'extended'],
  ['moonshot', 'Kimi K2', 'kimi-k2', 28, 96, 1.2, '', 'fixed'],
  ['gemini', 'Gemini Flash', 'gemini-flash', 33, 154, 0.32, '', 'standard'],
  ['minimax', 'MiniMax M2.7', 'minimax-m2.7', 31, 108, 0.76, '', 'standard'],
].map(([provider, name, id, score, speed, price, roles, ladder]) => ({provider, name, id, score, speed, price, roles, ladder}));

function modelIcon(provider) {
  return `<img class="model-logo ${provider}" alt="" src="../m2-2/logos/${provider}.svg">`;
}

function mountModels(edge, input, initial) {
  const {svg} = OmpShell;
  const trigger = edge.querySelector('.model-trigger');
  const providers = { 'openai-codex': 'Codex', openai: 'OpenAI', anthropic: 'Claude', gemini: 'Gemini', deepseek: 'DeepSeek', xai: 'Grok', minimax: 'MiniMax', moonshot: 'Kimi' };
  const family = { 'openai-codex': 'GPT', openai: 'GPT', ...Object.fromEntries(Object.entries(providers).slice(2)) };
  const colors = { Claude: '#9969b5', GPT: '#427ec0', Gemini: '#cf9024', Grok: '#397a65', DeepSeek: '#6977d3', MiniMax: '#e17769', Kimi: '#bf536f' };
  const levels = { auto: '自动', off: '关闭', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最大', persistent: '持续' };
  const ladders = {
    full: Object.keys(levels), extended: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
    standard: ['auto', 'low', 'medium', 'high'], fixed: ['off'],
  };
  const rail = ['', ...Object.keys(providers)];
  const picker = document.createElement('div');
  picker.className = 'model-sheet';
  picker.hidden = true;
  picker.innerHTML = `
    <section class="model-box" aria-label="模型与思考档位">
      <div class="model-head">
        <button class="provider" data-provider="" title="全部模型">${svg('group','svg-ic-lg')}</button>
        <label>${svg('search')}<input type="search" aria-label="搜索模型或角色" placeholder="搜索模型，输入 @ 查找角色" spellcheck="false"></label>
        <button class="metric" data-sort="score" title="按智能指数排序">Int</button>
        <button class="metric" data-sort="speed" title="按输出速度排序">t/s</button>
        <button class="toggle-plot" title="切换模型对比图" aria-pressed="false">${svg('chart')}</button>
      </div>
      <div class="model-body">
        <nav class="providers" aria-label="按供应商筛选">${rail.slice(1).map(p => `<button class="provider" data-provider="${p}" title="${providers[p]}">${modelIcon(p)}</button>`).join('')}</nav>
        <div class="model-list" role="listbox" aria-label="模型"></div>
      </div>
      <footer class="effort">
        <button title="恢复自动档" class="reset-level">${svg('brain','svg-ic-lg')}</button>
        <div class="track">
          <div class="current"><div class="plasma"></div><div class="embers"></div></div>
          <div class="ticks"></div><output></output>
          <input type="range" aria-label="思考档位" min="0" step="1">
        </div>
      </footer>
    </section>
    <section class="frontier" aria-label="模型对比图">
      <header><strong>Frontier</strong><span>示例数据</span></header>
      <div class="plot" aria-label="横轴为每百万词元的美元价格，纵轴为智能指数"></div>
      <div class="legend">${Object.entries(colors).map(([name, color]) => `<span style="--dot:${color}">${name}</span>`).join('')}</div>
    </section>`;
  edge.append(picker);
  const $ = selector => picker.querySelector(selector);
  const search = $('input[type=search]');
  const range = $('input[type=range]');
  const track = $('.track');
  const list = $('.model-list');
  const plot = $('.plot');
  const toggle = $('.toggle-plot');
  const session = {model: modelCatalog.find(m => m.id === initial), level: 'high'};
  let provider, sort, rows, current, level, insert;
  const previewLevels = new Map();
  const x = m => 5 + 90 * Math.log10(m.price / 0.2) / Math.log10(80);
  const y = m => (74 - m.score) / 64 * 100;
  let best = 0;
  const frontier = modelCatalog.slice().sort((a,b) => a.price - b.price).filter(m => {
    if (m.score <= best) return false;
    best = m.score;
    return true;
  });
  plot.innerHTML = `<span class="axis-int">Int</span><span class="axis-price">$/M</span>
    ${[20,40,60].map(n => `<i class="grid-y" style="top:${y({score:n})}%"><b>${n}</b></i>`).join('')}
    ${[.5,1,5,10].map(n => `<i class="grid-x" style="left:${x({price:n})}%"><b>$${n}</b></i>`).join('')}
    <svg viewBox="0 0 100 100" preserveAspectRatio="none"><polyline points="${frontier.map(m => `${x(m)},${y(m)}`).join(' ')}" fill="none" stroke="currentColor" stroke-width="1.3" vector-effect="non-scaling-stroke"/></svg>
    ${modelCatalog.map(m => `<button class="point" data-point="${m.id}" style="--dot:${colors[family[m.provider]]};left:${x(m)}%;top:${y(m)}%" title="${m.name} · Int ${m.score} · $${m.price}/M · ${m.speed} t/s"></button>`).join('')}
    ${frontier.filter((m,i) => i === 0 || i === Math.floor(frontier.length / 2) || i === frontier.length - 2).map(m => `<span class="landmark ${x(m) < 25 ? 'at-start' : ''}" data-at="${m.id}" style="left:${x(m)}%;top:${y(m)}%">${m.name}</span>`).join('')}
    <span class="plot-label"></span>`;
  const points = [...plot.querySelectorAll('.point')];
  const landmarks = [...plot.querySelectorAll('.landmark')].map(el => ({el, model:modelCatalog.find(m => m.id === el.dataset.at)}));
  const tag = $('.plot-label');
  const sparks = Array.from({length: 23}, (_, i) => `<i style="left:${(i * 37) % 100}%;--life:${0.7 + (i % 7) / 7}s;--delay:-${i * 0.34}s"></i>`);
  $('.embers').innerHTML = sparks.join('');
  $('.plasma').innerHTML = `<svg viewBox="0 0 500 36" preserveAspectRatio="none">${[0,1,2].map(i => `<path style="--delay:-${i * 1.3}s" d="M-20 20 Q25 -3 50 17 T120 16 T190 19 T260 18 T330 16 T400 17 T470 15 T540 20"/>`).join('')}</svg>`;

  function syncTrigger() {
    trigger.querySelector('.label-ink').textContent = session.model.name;
    trigger.querySelector('.level-name').textContent = levels[session.level];
  }
  function showLevel(next) {
    const steps = ladders[current.ladder];
    const index = Math.min(steps.length - 1, Math.max(0, next));
    level = steps[index];
    previewLevels.set(current, level);
    range.value = index;
    range.setAttribute('aria-valuetext', `${levels[level]} · ${level}`);
    track.dataset.level = level;
    track.style.setProperty('--fill', `${steps.length === 1 ? 0 : (index + 1) / steps.length * 100}%`);
    const icon = level === 'persistent' ? 'cycle' : level === 'max' ? 'flame' : 'spark';
    $('output').innerHTML = `${svg(icon,'svg-ic-sm')}<b>${level}</b><span>· ${current.provider}/${current.id}</span>`;
    track.title = `思考档位 · ${levels[level]} (${level})`;
  }
  function highlight(m, scroll = false) {
    current = m;
    for (const row of list.querySelectorAll('[data-model]')) {
      const active = row.dataset.model === m.id;
      row.setAttribute('aria-selected', active);
      if (active && scroll) row.scrollIntoView({block:'nearest'});
    }
    search.setAttribute('aria-activedescendant', `m-${m.id}`);
    for (const dot of points) dot.classList.toggle('active', dot.dataset.point === m.id);
    tag.textContent = m.name;
    tag.style.left = `${x(m)}%`;
    tag.style.top = `${y(m)}%`;
    tag.classList.toggle('leftward', x(m) > 52);
    tag.classList.toggle('at-top', x(m) > 76 && y(m) < 25);
    for (const {el,model} of landmarks) {
      el.hidden = !rows.includes(model) || model === m || (Math.abs(y(m) - y(model) + 7) < 8 && Math.abs(x(m) - x(model)) < 35);
    }
    const steps = ladders[m.ladder];
    range.disabled = $('.reset-level').disabled = steps.length === 1;
    range.max = steps.length - 1;
    $('.ticks').innerHTML = steps.map((s,i) => `<i style="left:${(i + .5) / steps.length * 100}%"></i>`).join('');
    showLevel(steps.indexOf(previewLevels.get(m) || 'high'));
  }
  function filter() {
    const q = search.value.trim().toLowerCase();
    rows = modelCatalog.filter(m => (!provider || m.provider === provider) && (q.startsWith('@')
      ? m.roles && m.roles.split(' ').some(role => role.startsWith(q.slice(1)))
      : `${m.name} ${m.provider}/${m.id} ${m.roles}`.toLowerCase().includes(q)));
    if (sort) rows.sort((a,b) => b[sort] - a[sort]);
    for (const btn of picker.querySelectorAll('[data-provider]')) btn.setAttribute('aria-pressed', btn.dataset.provider === provider);
    for (const btn of picker.querySelectorAll('[data-sort]')) btn.setAttribute('aria-pressed', btn.dataset.sort === sort);
    const recent = !q && !provider && !sort;
    const heading = recent ? '最近使用' : sort === 'score' ? '智能指数' : sort === 'speed' ? '输出速度' : providers[provider] || '搜索结果';
    list.innerHTML = rows.length ? `<div class="model-group">${heading}<small>${recent ? 9 : rows.length}</small></div>` + rows.map((m,i) => `
      ${recent && i === 9 ? '<div class="model-group">更多模型</div>' : ''}
      <button tabindex="-1" role="option" class="model-row" id="m-${m.id}" data-model="${m.id}">
        ${modelIcon(m.provider)}<span class="model-title">${m.name}</span>
        <span class="roles">${m.roles.split(' ').filter(Boolean).map(r => `<em class="role-${r}">${r}</em>`).join('')}</span>
        <span class="score">${m.score}</span><span class="speed">${m.speed}</span><span>${session.model === m ? svg('check') : ''}</span>
      </button>`).join('') : '<div class="no-models">没有匹配的模型</div>';
    list.scrollTop = 0;
    points.forEach((dot, i) => { dot.disabled = !rows.includes(modelCatalog[i]); });
    if (!rows.length) for (const {el} of landmarks) el.hidden = true;
    tag.hidden = track.hidden = !rows.length;
    $('.reset-level').disabled = !rows.length;
    if (rows.length) highlight(rows.includes(current) ? current : rows[0], true);
    else {
      current = null;
      search.removeAttribute('aria-activedescendant');
    }
  }
  function position() {
    const area = edge.closest('.stage').getBoundingClientRect();
    picker.style.width = `${Math.min(1160, area.width - 28)}px`;
    picker.style.setProperty('--sheet-height', `${Math.min(370, edge.getBoundingClientRect().top - area.top - 16)}px`);
  }
  const resize = new ResizeObserver(position);
  function open(query = '', onInsert = null) {
    if (input.disabled) return;
    edge.dispatchEvent(new Event('models-open'));
    insert = onInsert;
    provider = sort = '';
    current = session.model;
    previewLevels.clear();
    previewLevels.set(current, current.ladder === 'full' && insert ? 'xhigh' : session.level);
    search.value = query;
    picker.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-pressed','false');
    position();
    resize.observe(edge.closest('.stage'));
    resize.observe(edge);
    filter();
    search.focus({preventScroll:true});
  }
  function close(focus = true) {
    if (picker.hidden) return;
    resize.disconnect();
    picker.hidden = true;
    trigger.setAttribute('aria-expanded','false');
    if (focus) input.focus({preventScroll:true});
  }
  function choose() {
    if (!current || input.disabled) return;
    close();
    if (insert) insert(current, level);
    else {
      session.model = current;
      session.level = level;
      syncTrigger();
    }
  }
  function selectProvider(value) {
    provider = value;
    filter();
    search.focus({preventScroll:true});
  }
  function switchPlot(show) { toggle.setAttribute('aria-pressed', show); }
  toggle.onclick = () => switchPlot(toggle.getAttribute('aria-pressed') !== 'true');
  trigger.onclick = () => picker.hidden ? open() : close();
  search.oninput = filter;
  range.oninput = () => showLevel(range.valueAsNumber);
  $('.reset-level').onclick = () => showLevel(0);
  picker.addEventListener('pointermove', e => {
    if (e.pointerType === 'touch') return;
    const row = e.target.closest('[data-model], [data-point]');
    if (!row || row.disabled) return;
    const model = rows.find(m => m.id === (row.dataset.model || row.dataset.point));
    if (model !== current) highlight(model, !!row.dataset.point);
  });
  picker.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button) return;
    const d = button.dataset;
    if (d.provider !== undefined) selectProvider(provider === d.provider ? '' : d.provider);
    if (d.sort) { sort = d.sort === sort ? '' : d.sort; filter(); search.focus(); }
    if (d.point) { highlight(rows.find(m => m.id === d.point), true); switchPlot(false); search.focus(); }
    if (d.model) { highlight(rows.find(m => m.id === d.model)); choose(); }
  });
  document.addEventListener('pointerdown', e => {
    if (e.target.closest('#specTheme,#specNarrow,#specMotion,#tbThemeBtn,.spec-note')) {
      if (!picker.hidden) e.preventDefault();
      return;
    }
    if (!picker.contains(e.target) && !trigger.contains(e.target)) close(false);
  });
  document.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229 || input.disabled) return;
    if (e.altKey && e.key.toLowerCase() === 'p' && edge.closest('.stage').contains(e.target)) {
      e.preventDefault(); e.stopPropagation(); picker.hidden ? open() : close(); return;
    }
    if (picker.hidden || !picker.contains(e.target)) return;
    const key = e.key;
    const delta = ['ArrowDown','ArrowRight','PageDown'].includes(key) ? 1 : -1;
    if (key === 'Escape') {
      if (search.value) { search.value = ''; filter(); search.focus(); } else close();
    } else if (key === 'Tab') {
      selectProvider(rail[(rail.indexOf(provider) + (e.shiftKey ? -1 : 1) + rail.length) % rail.length]);
    } else if (key === 'Enter') choose();
    else if (['ArrowDown','ArrowUp','PageUp','PageDown'].includes(key) && current) {
      const move = key.startsWith('Page') ? 7 : 1;
      highlight(rows[Math.max(0, Math.min(rows.length - 1, rows.indexOf(current) + delta * move))], true);
    } else if (['ArrowLeft','ArrowRight'].includes(key) && current && (e.shiftKey || !search.value || e.target === range)) {
      showLevel(range.valueAsNumber + delta);
    } else return;
    e.preventDefault(); e.stopPropagation();
  }, true);
  syncTrigger();
  return {open, close, get visible() { return !picker.hidden; }};
}
