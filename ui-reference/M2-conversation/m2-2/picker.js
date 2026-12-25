(() => {
  const presets = [
    ['slash','/ 指令'], ['mention','@ 引用'], ['model','模型与思考'], ['ghost-full','整句预测'],
    ['ghost-word','单词预测'], ['empty','空态'], ['error','错误态'], ['disabled','禁用态'],
  ];
  const styles = {a:'A · 浮岛', b:'B · 标签', c:'C · 紧凑'};
  const url = new URL(location.href);
  const shell = OmpShell.mount({
    slice:'M2.2', title:'新建会话', sessionTitle:'新建会话',
    states:presets.map(([id,label]) => ({id,label})), onState:preset,
  });
  const {root, svg, models, cpEdge, composerField, chatInput:input, sendBtn, transcriptInner, toast} = shell;
  const $ = s => document.querySelector(s);
  const panel = document.createElement('div');
  panel.className = 'suggest';
  panel.id = 'suggest';
  cpEdge.append(panel);
  const ghost = document.createElement('div');
  ghost.className = 'ghost';
  ghost.setAttribute('aria-hidden','true');
  composerField.append(ghost);
  input.setAttribute('aria-label','消息');
  input.setAttribute('aria-autocomplete','both');
  input.setAttribute('aria-controls','options');
  $('.cp-space').insertAdjacentHTML('beforebegin',`<span class="ro-chip">${svg('lock','svg-ic-sm')}只读快照</span>`);
  $('.spec-note').innerHTML = `<button title="上一版">${svg('chevron-left')}</button><strong></strong><button title="下一版">${svg('chevron-right')}</button>`;
  $('.spec-note').setAttribute('aria-label','切换原型布局');
  $('.spec-bar-title > span').textContent = 'M2.2 交互稿';
  $('.spec-label').remove();
  const title = document.createElement('h1');
  title.innerHTML = '你想让我们在 <span>omp-bot</span> 中构建什么？';
  shell.stage.prepend(title);
  const sentence = '好，那就先把 2.0 同步到 dev2.0，然后从 M2.1 开始推进。能并行的尽量并行，已经验证过的部分不用重复检查。最后把宽屏和窄窗的截图放在一起，方便我对比。';
  const prefix = '请先检查 @composer.rs 中的';
  const word = '键盘导航';
  let view = null;
  let results = [];
  let selection = 0;
  let prediction = '';
  let pending;
  let composing = false;
  let preview = 'slash';
  const variantIds = Object.keys(styles);
  function variant(id) {
    root.dataset.variant = id;
    $('.spec-note strong').textContent = styles[id];
    if (location.protocol === 'file:') url.hash = `variant=${id}`;
    else url.searchParams.set('variant',id);
    history.replaceState(null,'',url.href);
    if (view) render();
  }
  function cycle(dir) {
    variant(variantIds[(variantIds.indexOf(root.dataset.variant) + dir + variantIds.length) % variantIds.length]);
  }
  const arrows = $('.spec-note').querySelectorAll('button');
  arrows[0].onclick = () => cycle(-1);
  arrows[1].onclick = () => cycle(1);
  document.addEventListener('keydown', e => {
    if (!e.target.matches('input,textarea,[contenteditable]') && !models.visible && !e.shiftKey && !e.altKey && !e.ctrlKey) {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') cycle(e.key === 'ArrowRight' ? 1 : -1);
    }
  });
  function markPreset(id) {
    preview = id;
    root.dataset.preview = id;
    document.querySelectorAll('.spec-bar [data-state]').forEach(b => b.setAttribute('aria-pressed', b.dataset.state === id));
  }
  function measure() {
    const area = shell.stage.getBoundingClientRect();
    const top = cpEdge.getBoundingClientRect().top - area.top;
    panel.style.setProperty('--room', `${Math.max(80, top - 16)}px`);
    const popupHeight = models.visible ? $('.model-sheet').offsetHeight : panel.offsetHeight;
    const free = top - popupHeight;
    title.hidden = !!transcriptInner.children.length || free < 78;
    title.style.top = `${Math.min(area.height * .32, free * .48)}px`;
  }
  const observer = new ResizeObserver(measure);
  for (const node of [cpEdge, shell.stage, panel, $('.model-sheet')]) observer.observe(node);
  function sync() {
    const disabled = input.disabled;
    cpEdge.classList.toggle('is-disabled',disabled);
    cpEdge.querySelectorAll('.cp-bar button').forEach(b => b.disabled = disabled);
    input.placeholder = disabled ? '当前会话只读，输入补全与预测已暂停' : prediction ? '' : '描述你的任务…';
    ghost.hidden = !prediction;
    if (prediction) {
      const spacer = document.createElement('span');
      spacer.textContent = input.value;
      ghost.replaceChildren(spacer, prediction);
    }
    input.style.height = 'auto';
    input.style.height = `${Math.min(140, Math.max(input.scrollHeight, ghost.offsetHeight))}px`;
    const text = input.value.trim();
    sendBtn.title = text || disabled ? '发送' : '语音对话';
    sendBtn.innerHTML = svg(text || disabled ? 'arrow-up' : 'wave','svg-ic-lg');
    sendBtn.classList.toggle('is-ready',!!text && !disabled);
    measure();
  }
  function close() {
    clearTimeout(pending);
    view = null;
    panel.hidden = true;
    panel.replaceChildren();
    input.removeAttribute('aria-activedescendant');
    input.setAttribute('aria-expanded','false');
    sync();
  }
  cpEdge.addEventListener('models-open', () => { prediction = ''; close(); markPreset('model'); });
  function put(value, start, end, space = true) {
    input.setRangeText(value + (space && !/^\s/.test(input.value.slice(end)) ? ' ' : ''), start, end, 'end');
    input.focus({preventScroll:true});
  }
  function previewModel(query, start, end) {
    models.open(query, (m,level) => {
      put(`^${m.id}${['off','auto'].includes(level) ? '' : ':' + level}`, start, end);
      sync();
    });
  }
  function preset(id) {
    models.close(false);
    prediction = '';
    close();
    markPreset(id);
    transcriptInner.replaceChildren();
    input.disabled = id === 'disabled';
    input.value = ({slash:'/',mention:'@',model:'请用 ^','ghost-word':prefix,empty:'请查看 @zzz_missing',error:'请引用 @c'})[id] || '';
    if (id === 'ghost-full') prediction = sentence;
    if (id === 'ghost-word') prediction = word;
    if (!input.disabled) {
      input.focus({preventScroll:true});
      input.setSelectionRange(input.value.length,input.value.length);
    }
    sync();
    if (id === 'error') {
      view = {kind:'error'};
      render();
    } else if (['slash','mention','model','empty'].includes(id)) detect();
  }
  function detect() {
    clearTimeout(pending);
    const end = input.selectionStart;
    const before = input.value.slice(0,end);
    const token = before.match(/(?:^|\s|[\u3400-\u9fff])(\/@|@|\/|\^)([^\s@^]*)$/u);
    const sub = before.match(/(?:^|\s)\/([\w:-]+) ([\w -]*)$/);
    const parent = sub && commands.find(c => c.children && (c.value === sub[1] || c.alias === sub[1]));
    selection = 0;
    if (parent) {
      view = {kind:'slash',parent,query:sub[2],group:'',start:end-sub[2].length-sub[1].length-2,end};
    } else if (token) {
      const [,trigger,q] = token;
      const start = end-trigger.length-q.length;
      if (trigger === '^') { previewModel(q,start,end); return; }
      if (trigger === '/') view = {kind:'slash',query:q,group:'',start,end};
      else {
        const scope = scopes.find(s => s.ns && q.startsWith(s.ns + ':')) || scopes[0];
        view = {kind:'mention',scope,query:scope.ns ? q.slice(scope.ns.length+1) : q,start,end};
      }
    } else { close(); return; }
    render();
  }
  const childNames = {
    add:'添加', list:'查看列表', remove:'移除', test:'测试连接', reauth:'重新授权', unauth:'取消授权', enable:'启用', disable:'停用', reconnect:'重新连接', reload:'重新加载', resources:'资源', prompts:'提示词', notifications:'通知', help:'帮助',
    show:'查看详情', reset:'重置', on:'开启', off:'关闭', minimal:'最低', low:'低', medium:'中', high:'高', xhigh:'极高', max:'最大', persistent:'持续', auto:'自动',
    set:'设置', pause:'暂停', resume:'继续', drop:'移除', budget:'调整预算', status:'查看状态', save:'保存', switch:'切换', clear:'清除', delete:'删除', configure:'配置', search:'搜索', install:'安装', update:'更新', info:'会话详情',
  };
  function match(item,q) {
    return !q || [item.value,item.alias,item.label,item.detail,item.state].some(t => t?.toLowerCase().includes(q));
  }
  function candidates() {
    const q = view.query.trim().toLowerCase();
    if (view.kind === 'mention') return mentions[scopes.indexOf(view.scope)].filter(m => match(m,q));
    if (view.parent) {
      const p = view.parent;
      return p.children.map(arg => ({icon:p.icon,label:childNames[arg] || arg,detail:`/${p.value} ${arg}`,value:`${p.value} ${arg}`})).filter(c => !q || c.label.includes(q) || c.value.split(' ').slice(1).join(' ').includes(q));
    }
    const items = view.group ? commands.filter(c => c.group === view.group) : commands;
    if (!q) return items;
    const rank = c => [c.value,c.alias].includes(q) ? 0 : c.value.startsWith(q) || c.alias?.startsWith(q) ? 1 : 2;
    return items.filter(c => match(c,q)).sort((a,b) => rank(a)-rank(b));
  }
  function highlighted(label) {
    const q = view.query.trim();
    if (!q) return label;
    const index = label.toLowerCase().indexOf(q.toLowerCase());
    return index < 0 ? label : `${label.slice(0,index)}<mark>${label.slice(index,index+q.length)}</mark>${label.slice(index+q.length)}`;
  }
  function header() {
    if (view.parent) return `<button class="back" data-back>${svg('chevron-left')}${view.parent.label}<small>/${view.parent.value}</small></button>`;
    if (view.kind === 'mention') {
      return `<div class="scopes" aria-label="引用分类">
        <div class="summary"></div>${scopes.map(s => `<button data-scope="${s.ns}" title="${s.label} ${s.prefix}" aria-label="${s.label} ${s.prefix}" aria-pressed="${s === view.scope}">${svg(s.icon)}<span>${s.label}</span></button>`).join('')}
      </div>`;
    }
    if (root.dataset.variant === 'a') return '';
    return `<div class="categories">${['',...Object.keys(commandGroups)].map(g => `<button data-group="${g}" aria-pressed="${g === view.group}">${g || '全部'}</button>`).join('')}</div>`;
  }
  function row(item,i) {
    const command = view.kind === 'slash';
    const group = !command && root.dataset.variant !== 'c' && item.group !== results[i-1]?.group;
    const alias = command && item.alias && view.query && item.alias.startsWith(view.query) ? item.alias : item.value;
    const cmd = command && !view.parent ? `<small class="command-id">${highlighted('/'+alias)}</small>` : '';
    const arrow = item.children ? `<button tabindex="-1" data-next="${i}" title="${item.label}的子命令">${svg('chevron-right')}</button>` : '';
    return `${group ? `<div class="section-label">${item.group}</div>` : ''}
      <div class="choice" role="option" aria-disabled="${!!item.disabled}" id="opt-${i}" data-index="${i}" title="${command ? '/' + item.value : item.label} · ${item.detail}">
        ${item.provider ? modelIcon(item.provider) : svg(item.icon,'svg-ic-lg')}
        <span class="item-name">${highlighted(item.label)}</span><span class="description">${highlighted(item.detail)}</span>${cmd}
        ${item.state ? `<small>${item.state}</small>` : ''}${arrow}
      </div>`;
  }
  function select(index, scroll = false) {
    if (!results[index] || results[index].disabled) return;
    panel.querySelector('[aria-selected=true]')?.setAttribute('aria-selected','false');
    selection = index;
    const el = $(`#opt-${index}`);
    el.setAttribute('aria-selected','true');
    input.setAttribute('aria-activedescendant',el.id);
    if (scroll) el.scrollIntoView({block:'nearest'});
    const summary = panel.querySelector('.summary');
    const it = results[index];
    if (summary) summary.innerHTML = `${it.provider ? modelIcon(it.provider) : svg(it.icon)}<span>${it.label}</span><small>${it.state || view.scope.label}</small>`;
  }
  function render() {
    panel.hidden = false;
    panel.className = `suggest ${view.kind}${view.query ? ' filtered' : ''}`;
    input.setAttribute('aria-expanded','true');
    input.removeAttribute('aria-activedescendant');
    results = view.kind === 'error' ? [] : candidates();
    if (!results.length) {
      const error = view.kind === 'error';
      markPreset(error ? 'error' : 'empty');
      panel.innerHTML = `<div class="message" role="status">${error ? '未能加载候选项<button data-retry>重试</button>' : '没有匹配的结果'}</div>`;
    } else {
      markPreset(view.kind);
      panel.innerHTML = `${header()}<div class="choices" id="options" role="listbox">${results.map(row).join('')}</div>`;
      select(results[selection] && !results[selection].disabled ? selection : results.findIndex(it => !it.disabled), selection > 0);
    }
    sync();
  }
  function changeScope(scope) {
    const token = scope.prefix + view.query;
    put(token,view.start,view.end,false);
    view.scope = scope;
    view.end = view.start + token.length;
    selection = 0;
    render();
  }
  function drill(i) {
    const item = results[i];
    if (!item?.children) return;
    clearTimeout(pending);
    view.parent = item;
    view.query = '';
    selection = 0;
    render();
    input.focus();
  }
  function back() {
    const parent = view.parent;
    view.parent = null;
    view.query = '';
    selection = candidates().indexOf(parent);
    render();
    input.focus();
  }
  function pick(i,run = false) {
    const item = results[i];
    if (!view || !item || item.disabled || input.disabled) return;
    const {kind,start,end,scope} = view;
    if (kind === 'mention') {
      const path = item.value.includes(' ') ? `"${item.value}"` : item.value;
      put(scope.prefix + path,start,end);
    } else if (run) {
      put('',start,end,false);
      close();
      if (['model','switch','effort'].includes(item.value)) models.open();
      else toast(`命令预览 · /${item.value}`);
      return;
    } else put('/' + item.value,start,end);
    close();
  }
  panel.addEventListener('mousedown',e => e.preventDefault());
  panel.addEventListener('pointermove',e => {
    const opt = e.target.closest('[data-index]');
    if (opt && e.pointerType !== 'touch' && Number(opt.dataset.index) !== selection) select(Number(opt.dataset.index));
  });
  panel.onclick = e => {
    clearTimeout(pending);
    const btn = e.target.closest('button');
    if (btn) {
      const d = btn.dataset;
      if ('scope' in d) changeScope(scopes.find(s => s.ns === d.scope));
      if ('group' in d) { view.group = d.group; selection = 0; render(); input.focus(); }
      if ('next' in d) drill(Number(d.next));
      if ('back' in d) back();
      if ('retry' in d) { input.focus(); detect(); }
      return;
    }
    const opt = e.target.closest('[data-index]');
    if (!opt) return;
    const i = Number(opt.dataset.index);
    if (view.kind === 'mention') pick(i);
    else if (e.detail === 2) pick(i,true);
    else pending = setTimeout(() => pick(i), 300);
  };
  function send() {
    if (input.disabled) return;
    if (!input.value.trim()) { toast('语音对话预览，不会打开麦克风'); return; }
    const msg = document.createElement('div');
    msg.className = 'msg-user';
    msg.textContent = input.value;
    transcriptInner.append(msg);
    input.value = prediction = '';
    close();
    input.focus();
  }
  sendBtn.onclick = send;
  $('.cp-attach[title="添加附件"]').onclick = () => { if (!input.disabled) location.href = '../m2-3/index.html'; };
  input.oncompositionstart = () => { composing = true; prediction = ''; close(); };
  input.oncompositionend = () => { composing = false; detect(); };
  input.oninput = e => {
    if (composing || e.isComposing) return;
    prediction = input.value === prefix ? word : '';
    detect();
  };
  input.onclick = () => { if (!input.disabled && !composing && !prediction) detect(); };
  input.onkeydown = e => {
    if (composing || e.isComposing || e.keyCode === 229 || input.disabled || e.ctrlKey || e.metaKey || e.altKey) return;
    clearTimeout(pending);
    const k = e.key;
    if (k === 'Escape') {
      if (view?.parent) back();
      else { prediction = ''; close(); }
    } else if (prediction && !e.shiftKey && (k === 'Tab' || k === 'ArrowRight') && input.selectionStart === input.value.length) {
      put(prediction,input.value.length,input.value.length,false);
      prediction = ''; sync();
    } else if (view?.kind === 'mention' && k === 'Tab') {
      const idx = scopes.indexOf(view.scope);
      changeScope(scopes[(idx + (e.shiftKey ? -1 : 1) + scopes.length) % scopes.length]);
    } else if (view && ['ArrowUp','ArrowDown'].includes(k) && !e.shiftKey) {
      let i = selection;
      for (let n = 0; n < results.length; n++) {
        i = (i + (k === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
        if (!results[i].disabled) { select(i,true); break; }
      }
    } else if (view?.kind === 'slash' && k === 'ArrowRight' && !e.shiftKey && results[selection]?.children) drill(selection);
    else if (view?.parent && k === 'ArrowLeft' && !e.shiftKey) back();
    else if (view?.kind === 'slash' && k === 'Tab' && !e.shiftKey) pick(selection);
    else if (k === 'Enter' && !e.shiftKey) {
      if (view) pick(selection,true);
      else if (input.value.trim()) send();
    } else {
      if (['ArrowLeft','ArrowRight','Home','End'].includes(k)) { prediction = ''; close(); }
      return;
    }
    e.preventDefault();
  };
  document.addEventListener('pointerdown',e => {
    if (e.target.closest('#specTheme,#specNarrow,#specMotion,.spec-note') && document.activeElement === input) e.preventDefault();
    if (!cpEdge.contains(e.target) && !e.target.closest('.spec-bar,.spec-note')) close();
  });
  $('.tb-left button[title="收起左侧栏"]').onclick = () => $('.sidebar').toggleAttribute('hidden');
  if (url.searchParams.get('theme') === 'dark') $('#specTheme').click();
  const requested = new URLSearchParams(url.hash.slice(1)).get('variant') || url.searchParams.get('variant');
  variant(variantIds.includes(requested) ? requested : 'a');
  const initial = url.searchParams.get('state');
  preset(presets.some(([id]) => id === initial) ? initial : preview);
})();
