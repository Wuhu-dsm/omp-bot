/** 模型面板复用输入器草稿，按提供商和模型 ID 隔离等级。 */
window.createOmpModels = function createOmpModels(summaries) {
  const { icon, esc, label, check, search, open } = window.OmpPickers;
  const levels = ['低', '中', '高', '极高'];
  const models = summaries.map(m => ({ ...m, key: JSON.stringify([m.provider, m.id]) }));
  function mark(m) {
    const id = m.id.toLowerCase();
    if (id.includes('claude')) return icon('spark');
    if (id.includes('gemini')) return icon('star');
    return icon('model');
  }
  const get = draft => models.find(m => m.key === draft.key);
  const effort = (draft, m) => draft.levels.get(m.key) ?? m.defaultLevel ?? 1;
  function display(draft) {
    const m = get(draft);
    if (!m) return label('无可用模型');
    return mark(m) + label(m.name) +
      (m.reasoning ? `<span class="cp-detail">${levels[effort(draft, m)]}</span>` : '') + icon('down');
  }
  /** 进入时直接修改当前模型。原生滑杆负责拖动和键盘，视觉刻度同步同一份值。 */
  function show(anchor, draft, refresh) {
    const menu = open(anchor, '', 'models');
    if (!menu) return;
    const providers = [...new Set(models.map(m => m.provider))];

    function tune(fromList = false) {
      const model = get(draft);
      menu.classList.remove('is-list');
      if (!model) {
        menu.innerHTML = '<p class="cp-no-effort">没有可用模型</p>';
        return;
      }
      menu.innerHTML = `
        <button type="button" id="currentModel" title="${esc(model.provider)} · ${esc(model.name)}"
          aria-label="切换模型，当前为 ${esc(model.name)}">
          ${mark(model)}${label(model.name)}<span class="cp-provider">${esc(model.provider)}</span>${icon('next')}
        </button>
        ${model.reasoning ? `
          <div class="cp-level">
            <div class="cp-level-head">
              <span id="effortTitle">思考等级</span>
              <button type="button" id="resetEffort" aria-label="恢复默认等级" title="恢复默认等级">${icon('reset')}</button>
            </div>
            <div class="cp-scale">
              <div class="cp-track" aria-hidden="true">
                <div class="cp-fill"></div>
                <div class="cp-points">${levels.map(() => '<i></i>').join('')}</div>
                <div class="cp-knob"></div>
              </div>
              <input type="range" id="effortSlider" min="0" max="${levels.length - 1}" step="1" aria-labelledby="effortTitle">
              <div class="cp-stops">${levels.map((level, i) =>
                `<button type="button" tabindex="-1" data-level="${i}">${level}</button>`).join('')}</div>
            </div>
          </div>` : '<p class="cp-no-effort">当前模型不支持调整思考等级</p>'}`;

      const current = menu.querySelector('#currentModel');
      current.onclick = choose;
      if (fromList || !model.reasoning) current.focus({ preventScroll: true });
      if (!model.reasoning) return;
      const input = menu.querySelector('#effortSlider');
      const reset = menu.querySelector('#resetEffort');
      const track = menu.querySelector('.cp-track');
      const stops = menu.querySelectorAll('[data-level]');
      const dots = menu.querySelectorAll('.cp-points i');

      function paint() {
        const index = effort(draft, model);
        input.value = index;
        input.setAttribute('aria-valuetext', levels[index]);
        track.style.setProperty('--ratio', index / (levels.length - 1));
        track.classList.toggle('has-flow', index >= 2);
        // 保持光点当前位置，切换高档时只变速，避免重算动画进度导致跳动。
        if (index >= 2) {
          for (const animation of track.getAnimations({ subtree: true })) {
            if (animation.animationName === 'cp-flow') animation.updatePlaybackRate(index === 3 ? 1.5 : 1);
          }
        }
        stops.forEach((stop, i) => {
          stop.setAttribute('aria-pressed', i === index);
          dots[i].classList.toggle('filled', i < index);
        });
        reset.disabled = index === (model.defaultLevel ?? 1);
      }
      function set(index) {
        draft.levels.set(model.key, index);
        paint();
        refresh();
      }
      input.oninput = () => set(input.valueAsNumber);
      reset.onclick = () => {
        set(model.defaultLevel ?? 1);
        input.focus({ preventScroll: true });
      };
      stops.forEach((stop, i) => {
        stop.onclick = () => {
          set(i);
          input.focus({ preventScroll: true });
        };
      });
      paint();
      if (!fromList) input.focus({ preventScroll: true });
    }

    /** 在同一锚点替换面板内容，不创建悬停子菜单。 */
    function choose() {
      menu.classList.add('is-list');
      menu.innerHTML = `
        <div class="cp-model-nav">
          <button type="button" id="backToEffort" aria-label="返回当前模型" title="返回当前模型">${icon('back')}</button>
          <div class="cp-providers" role="tablist" aria-label="模型提供商">
            ${['全部', ...providers].map((name, i) =>
              `<button type="button" role="tab" id="provider-${i}" aria-controls="modelList" title="${esc(name)}">${esc(name)}</button>`).join('')}
          </div>
        </div>
        ${search('modelSearch', '搜索模型或提供商')}
        <div class="cp-list" id="modelList" role="tabpanel"></div>`;
      const tabs = [...menu.querySelectorAll('[role=tab]')];
      const input = menu.querySelector('#modelSearch');
      const list = menu.querySelector('#modelList');
      let selected = 0;
      function filter() {
        const query = input.value.trim().toLowerCase();
        const provider = providers[selected - 1];
        list.innerHTML = models.map((m, index) => {
          if (selected && provider !== m.provider) return '';
          if (!`${m.provider} ${m.name} ${m.id}`.toLowerCase().includes(query)) return '';
          const active = draft.key === m.key;
          const hint = !selected && providers.length > 1 ? `<span class="cp-provider">${esc(m.provider)}</span>` : '';
          return `<button type="button" data-model="${esc(m.id)}" data-index="${index}"
            title="${esc(m.provider)} · ${esc(m.id)}" aria-pressed="${active}">
            ${mark(m)}${label(m.name)}${hint}${check(active)}</button>`;
        }).join('') || '<p role="status">没有匹配的模型</p>';
        list.scrollTop = 0;
      }
      function select(index, focus = true) {
        selected = index;
        tabs.forEach((tab, i) => {
          tab.setAttribute('aria-selected', i === index);
          tab.tabIndex = i === index ? 0 : -1;
        });
        list.setAttribute('aria-labelledby', tabs[index].id);
        if (focus) tabs[index].focus({ preventScroll: true });
        tabs[index].scrollIntoView({ block: 'nearest', inline: 'nearest' });
        filter();
        list.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
      }
      tabs.forEach((tab, i) => {
        tab.onclick = () => select(i);
        tab.onkeydown = e => {
          const dest = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabs.length - 1 }[e.key];
          if (dest == null) return;
          e.preventDefault();
          select((dest + tabs.length) % tabs.length);
        };
      });
      menu.querySelector('#backToEffort').onclick = () => tune(true);
      list.onclick = e => {
        const row = e.target.closest('[data-model]');
        if (!row) return;
        draft.key = models[Number(row.dataset.index)].key;
        refresh();
        tune(true);
      };
      input.oninput = filter;
      select(0, false);
      // 浮层从触发器向上展开，过滤不得移动标签、搜索框与鼠标下的目标。
      list.style.height = `${list.offsetHeight}px`;
      input.focus({ preventScroll: true });
    }
    menu.addEventListener('keydown', e => {
      if (e.key === 'Escape' && menu.classList.contains('is-list') && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        tune(true);
      }
    });
    tune();
  }
  function initial(session) {
    const current = models.find(m => m.id === session?.model && (!session.provider || session.provider === m.provider));
    const choices = new Map();
    if (current && session.thinking != null) choices.set(current.key, session.thinking);
    return { key: (current ?? models[0])?.key, levels: choices };
  }
  return { get, display, show, effort, initial };
};
