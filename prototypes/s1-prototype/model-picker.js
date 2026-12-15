/** 新建和会话共用的原型模型选择器。菜单只维护临时焦点，选择归当前会话所有。 */
window.createOmpModelPicker = function createOmpModelPicker({ state, engine, findSession }) {
  const $ = id => document.getElementById(id);
  const esc = window.OmpChatViews.esc;
  const levels = ['轻量思考','标准思考','深度思考','极深思考'];
  const short = ['低','中','高','极高'];
  const groups = [
    { provider: 'Anthropic', icon: '<path stroke="#e58456" stroke-width="2.1" d="M10 1v18M1 10h18M3.6 3.6l12.8 12.8m0-12.8L3.6 16.4M6.6 1.7l6.8 16.6M1.7 13.4l16.6-6.8M1.7 6.6l16.6 6.8M6.6 18.3l6.8-16.6"/>',
      models: [['claude-opus-4-7','Claude Opus 4.7',2],['claude-sonnet-4-6','Claude Sonnet 4.6',1]] },
    { provider: 'OpenAI', icon: '<g fill="none" stroke="currentColor" stroke-width="1.7"><path d="M10 1.8 17.1 6v8L10 18.2 2.9 14V6z"/><circle cx="10" cy="10" r="3.6"/><path d="M10 2v4.4M17 14l-4-2M3 14l4-2"/></g>',
      models: [['gpt-5.4','GPT-5.4',1],['gpt-6.3-astra','GPT-6.3 Astra',2]] },
    // 窄屏会隐藏整个侧栏，标记不能引用侧栏内的渐变定义。
    { provider: 'Google', icon: '<path fill="#5e97fa" d="M10 0Q11 9 20 10Q11 11 10 20L7 10Z"/><path fill="#e86854" d="M10 0Q9 9 0 10h10Z"/><path fill="#e9b645" d="M0 10h10v7Q8 11 0 10"/><path fill="#37b486" d="M5 11.4 10 10v10Q9 14 5 11.4"/>',
      models: [['gemini-4-neon','Gemini 4 Neon',2],['gemini-4-carbon','Gemini 4 Carbon',1],['gemini-4-hydrogen','Gemini 4 Hydrogen',1]] },
  ];
  const catalog = new Map();
  for (const { provider, icon, models } of groups) {
    for (const [id, name, level] of models) catalog.set(id, { id, name, provider, level,
      logo: `<svg class="model-logo" viewBox="0 0 20 20" aria-hidden="true">${icon}</svg>` });
  }
  const arrow = '<svg class="model-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m6 3 5 5-5 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const tick = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m3 8 3.3 3.5L13 4.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const current = () => state.navMode === 'new' ? state.welcomeModel : engine.getRuntime(state.activeSessionId);
  const preferences = new WeakMap();
  function levelFor(item) {
    const rt = current();
    return rt.model === item.id ? levels.indexOf(rt.thinking) : preferences.get(rt)?.get(item.id) ?? item.level;
  }
  let menu, fly, row, hover;
  function hideFly(restore = false) {
    clearTimeout(hover);
    if (!row) return;
    row.classList.remove('preview');
    row.querySelector('[data-expand]').setAttribute('aria-expanded','false');
    fly.hidden = true;
    if (restore) row.querySelector('button').focus({preventScroll:true});
    row = null;
  }
  function close(restore = false) {
    if (!menu) return;
    hideFly();
    menu.remove();
    menu = fly = null;
    $('modelTrigger').setAttribute('aria-expanded','false');
    if (restore) $('modelTrigger').focus({preventScroll:true});
  }
  function choose(item, level) {
    const rt = current();
    if (!preferences.has(rt)) preferences.set(rt,new Map());
    preferences.get(rt).set(item.id,level);
    rt.model = item.id;
    rt.thinking = levels[level];
    if (state.navMode === 'chat') Object.assign(findSession(state.activeSessionId).session, {model:rt.model, thinking:rt.thinking});
    close(true);
    update();
  }
  function place() {
    const rect = $('modelTrigger').getBoundingClientRect();
    const width = menu.offsetWidth;
    const end = innerWidth >= width+210 ? innerWidth-200 : innerWidth-10;
    menu.style.left = Math.max(10,Math.min(rect.right,end)-width)+'px';
    const above = rect.top > innerHeight-rect.bottom;
    menu.style[above ? 'bottom' : 'top'] = (above ? innerHeight-rect.top : rect.bottom)+7+'px';
    menu.style.maxHeight = Math.max(100,(above ? rect.top : innerHeight-rect.bottom)-18)+'px';
  }
  function expand(target, focus) {
    hideFly();
    row = target;
    row.classList.add('preview');
    row.querySelector('[data-expand]').setAttribute('aria-expanded','true');
    const item = catalog.get(row.dataset.row);
    const selected = levelFor(item);
    fly.innerHTML = `<div class="effort-heading"><button data-back aria-label="返回模型列表">${arrow}</button>思考强度</div>
      ${short.map((s,i) => `<button data-level="${i}" aria-pressed="${selected===i}">${s}${selected===i ? tick : ''}</button>`).join('')}`;
    fly.hidden = false;
    const rect = menu.getBoundingClientRect();
    const inline = innerWidth-rect.right < fly.offsetWidth+8;
    fly.classList.toggle('inset',inline);
    fly.style.left = (inline ? rect.right-fly.offsetWidth-6 : rect.right)+'px';
    fly.style.top = Math.max(8,Math.min(row.getBoundingClientRect().top-6,innerHeight-fly.offsetHeight-9))+'px';
    if (focus) fly.querySelector('[aria-pressed=true]').focus({preventScroll:true});
  }
  function list() {
    hideFly();
    const query = $('modelSearch').value.toLowerCase().trim();
    const selected = current().model;
    $('modelList').innerHTML = groups.map(({provider,models}) => {
      const rows = models.map(([id]) => catalog.get(id)).filter(m => `${provider} ${m.id} ${m.name}`.toLowerCase().includes(query));
      if (!rows.length) return '';
      return `<section aria-label="${provider}"><h4>${provider}</h4>${rows.map(item => `
        <div class="model-row" data-row="${item.id}">
          <button data-model="${item.id}" aria-pressed="${selected===item.id}">${item.logo}${item.name}<span class="dim">${short[levelFor(item)]}</span>${selected===item.id ? tick : ''}</button>
          <button data-expand aria-expanded="false" aria-label="设置 ${item.name} 思考强度">${arrow}</button>
        </div>`).join('')}</section>`;
    }).join('') || '<p class="dim">没有匹配的模型或提供商</p>';
  }
  function usage() {
    const tel = current().telemetry;
    const pct = tel ? Math.min(100,Math.round(tel.contextUsed/tel.contextMax*1000)/10) : 0;
    $('modelCost').textContent = `${pct}% · ${tel?.totalCost ?? '$0.00'}`;
    $('modelCost').classList.toggle('near-limit',pct>=75);
    $('usageDetails').innerHTML = tel ? `<div>上下文占用<strong>${(tel.contextUsed/1000).toFixed(1)}K / ${tel.contextMax/1000}K</strong></div>
      <div>缓存命中率<strong>${tel.cacheHitPct}%</strong></div><div>累计词元<strong>${esc(tel.totalTokens)}</strong></div>
      <div>累计花费<strong>${esc(tel.totalCost)}</strong></div>${tel.breakdown ? `<p>${esc(tel.breakdown)}</p>` : ''}` : '新会话尚未产生用量';
  }
  function keydown(e) {
    if (e.isComposing) return;
    const inFly = fly.contains(e.target);
    const target = e.target.closest('[data-row]');
    if (e.key === 'Escape') {
      if (row && inFly) hideFly(true);
      else close(true);
    } else if (e.key === 'ArrowRight' && target) expand(target,true);
    else if (e.key === 'ArrowLeft' && row) hideFly(true);
    else if (e.key === 'Enter' && e.target === $('modelSearch')) $('modelList').querySelector('[data-model]')?.click();
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!inFly) hideFly();
      const items = [...menu.querySelectorAll(inFly ? '[data-level]' : '#modelSearch,[data-model],#modelUsage')];
      const i = items.indexOf(target?.querySelector('[data-model]') || e.target);
      items[(i+items.length+(e.key==='ArrowUp' ? -1 : 1))%items.length].focus();
    } else return;
    e.preventDefault();
  }
  function open() {
    menu = document.createElement('div');
    menu.className = 'model-popup';
    menu.setAttribute('role','dialog');
    menu.setAttribute('aria-label','选择模型与思考强度');
    menu.innerHTML = `<input type="search" id="modelSearch" placeholder="搜索模型或提供商" aria-label="搜索模型或提供商" autocomplete="off">
      <div id="modelList"></div>
      <button id="modelUsage" aria-expanded="false"><svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M16 16H4a8 8 0 1 1 12 0ZM10 12l4-6"/></svg>查看用量<span id="modelCost" class="mono dim"></span>${arrow}</button>
      <div id="usageDetails" hidden></div><div class="effort-menu" hidden></div>`;
    document.body.append(menu);
    fly = menu.querySelector('.effort-menu');
    $('modelTrigger').setAttribute('aria-expanded','true');
    list(); usage(); place();
    $('modelSearch').oninput = list;
    $('modelSearch').onfocus = () => hideFly();
    $('modelSearch').focus({preventScroll:true});
    $('modelList').onscroll = () => hideFly();
    $('modelList').onpointerleave = () => clearTimeout(hover);
    $('modelList').onpointerover = e => {
      const target = e.target.closest('[data-row]');
      if (e.pointerType !== 'mouse' || target === row || menu.getBoundingClientRect().right+200>innerWidth) return;
      clearTimeout(hover);
      if (target) hover = setTimeout(() => expand(target,false),120);
    };
    fly.onpointerenter = () => clearTimeout(hover);
    menu.onclick = e => {
      const button = e.target.closest('button');
      if (!button) return;
      if (button.id === 'modelUsage') {
        hideFly();
        const details = $('usageDetails');
        details.hidden = !details.hidden;
        button.setAttribute('aria-expanded',String(!details.hidden));
      } else if (button.hasAttribute('data-back')) hideFly(true);
      else if (button.hasAttribute('data-expand')) expand(button.closest('[data-row]'),true);
      else if (button.hasAttribute('data-level')) choose(catalog.get(row.dataset.row),Number(button.dataset.level));
      else if (button.dataset.model) {
        const item = catalog.get(button.dataset.model);
        choose(item,levelFor(item));
      }
    };
    menu.onkeydown = keydown;
  }
  function update() {
    const trigger = $('modelTrigger');
    if (!trigger) return;
    const rt = current();
    if (menu) usage();
    if (trigger.dataset.modelId === rt.model && trigger.dataset.thinking === rt.thinking) return;
    const item = catalog.get(rt.model);
    trigger.dataset.modelId = rt.model;
    trigger.dataset.thinking = rt.thinking;
    trigger.innerHTML = `${item.logo}<span class="model-name">${item.name}</span><span class="dim">${short[levelFor(item)]}</span>${arrow}`;
    trigger.title = `选择模型 · ${item.provider} / ${item.name} · ${rt.thinking}`;
    trigger.setAttribute('aria-label',trigger.title);
    trigger.onclick = () => menu ? close(true) : open();
    trigger.onkeydown = e => {
      if (menu && e.key === 'Escape') { e.preventDefault(); close(true); }
    };
    if (menu) list();
  }
  function dismiss(e) {
    if (menu && !menu.contains(e.target) && !e.target.closest('#modelTrigger')) close();
  }
  window.addEventListener('resize',() => close());
  document.addEventListener('pointerdown',dismiss);
  document.addEventListener('focusin',dismiss);
  return { update, close };
};
