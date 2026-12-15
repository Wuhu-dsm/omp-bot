/** 离线调色与导出控制。使用工作台同一个月面渲染器，不单独实现背景。 */
window.OmpMoonLab = (() => {
  const $ = id => document.getElementById(id);
  const bar = $('moonBar');
  const studio = $('moonStudio');
  const hints = {
    idle: '悬停打开探照灯 · 点击月面触发月冕爆发',
    running: '悬停探测地形 · 点击发出扫描波',
  };
  const params = new URLSearchParams(location.search);
  const requested = new URLSearchParams(location.hash.slice(1)).get('variant') || params.get('variant');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let paused = reduced.matches;
  let state;
  let uiHidden = false;
  let download = false;
  const redraw = () => window.OmpParticles?.redraw();
  let intensity = 1, relief = 1, rate = 1, seed = 1960;
  const palette = new Float32Array(9);
  const template = $('moonPause').innerHTML;

  function readSettings() {
    intensity = $('bloom').valueAsNumber/100;
    relief = $('relief').valueAsNumber/100;
    rate = $('rate').valueAsNumber/100;
    seed = Math.min(999999, Math.max(1,Math.round($('moonSeed').valueAsNumber || 1)));
    studio.querySelectorAll('[type=range]').forEach(el => el.nextElementSibling.value=el.value+'%');
    studio.querySelectorAll('[type=color]').forEach((el,k) => {
      for (let i=0; i<3; i++) palette[k*3+i] = parseInt(el.value.slice(1+i*2,3+i*2),16)/255;
    });
    redraw();
  }
  studio.oninput = readSettings;
  $('moonSeed').onchange = () => $('moonSeed').value=seed;
  $('moonReset').onclick = () => {
    studio.querySelectorAll('input').forEach(el => el.value=el.defaultValue);
    readSettings();
  };
  studio.querySelectorAll('[data-seed]').forEach(el => el.onclick=() => {
    const delta = Number(el.dataset.seed);
    $('moonSeed').value = delta ? Math.min(999999,Math.max(1,seed+delta)) : 1+Math.floor(Math.random()*999999);
    readSettings();
  });
  readSettings();

  function showState(next) {
    if (next===state) return;
    state = next;
    redraw();
    for (const button of bar.querySelectorAll('[data-state]')) {
      button.setAttribute('aria-pressed',String(button.dataset.state===state));
    }
    bar.querySelector('.moon-hint').textContent = hints[state];
    $('moonDemo').textContent = state==='idle' ? '触发月冕爆发' : '触发扫描波';
    const url = new URL(location.href);
    url.searchParams.set('variant',state);
    url.hash = '';
    try { history.replaceState(null,'',url); }
    catch { location.replace('#variant='+state); }
  }
  function setPaused(value) {
    paused = value;
    document.documentElement.toggleAttribute('data-frozen',value);
    const label = value ? '播放月面' : '暂停月面';
    $('moonPause').title = label+'（空格）';
    $('moonPause').setAttribute('aria-label',label);
    $('moonPause').innerHTML = value ? '<svg viewBox="0 0 20 20"><path d="M6 4v12l10-6z"/></svg>' : template;
    redraw();
  }
  function hide(value) {
    uiHidden = value;
    bar.hidden = value;
    $('moonRestore').hidden = !value;
    if (value) studio.hidePopover();
  }
  bar.querySelectorAll('[data-state]').forEach(el => el.onclick=()=>showState(el.dataset.state));
  $('moonPause').onclick = () => setPaused(!paused);
  $('moonHide').onclick = () => hide(true);
  $('moonRestore').onclick = () => hide(false);
  $('moonSave').onclick = () => { download=true; redraw(); };
  $('moonDemo').onclick = () => { studio.hidePopover(); setPaused(false); window.OmpParticles.impact(); };
  reduced.onchange = () => setPaused(reduced.matches);
  setPaused(paused);
  showState(requested==='running' ? 'running' : 'idle');

  function isVisible() {
    return document.documentElement.dataset.theme==='dark' && $('welcomeInput') &&
      document.documentElement.dataset.particles!=='off' && $('modalBackdrop').classList.contains('hidden');
  }
  document.addEventListener('keydown',e=>{
    if (bar.dataset.ready !== 'true' || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || !isVisible() ||
      e.target.closest('textarea,input,select,[contenteditable]') || studio.matches(':popover-open')) return;
    if (e.key==='ArrowLeft' || e.key==='ArrowRight') showState(state==='idle' ? 'running' : 'idle');
    else if (e.key.toLowerCase()==='h') hide(!uiHidden);
    else if (e.code==='Space' && !e.target.closest('button')) setPaused(!paused);
    else if (e.key==='1' || e.key==='2') showState(e.key==='1' ? 'idle' : 'running');
    else return;
    e.preventDefault();
  });

  return {
    get active() { return Boolean($('welcomeInput')); },
    get paused() { return paused; },
    get running() { return state==='running'; },
    get intensity() { return intensity; },
    get relief() { return relief; },
    get rate() { return rate; },
    get seed() { return seed; },
    palette,
    ready(available) {
      bar.dataset.ready = String(available);
      if (!available) {
        bar.querySelector('.moon-hint').textContent = '静态月面预览 · 启用图形加速并重新加载以调节月面';
        for (const button of bar.querySelectorAll('button')) button.disabled = true;
      }
    },
    afterFrame(canvas) {
      if (!download) return;
      download = false;
      const link = document.createElement('a');
      link.download = `omp-bot-月面-${state==='idle' ? '空闲' : '运行中'}-${seed}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
    },
  };
})();
