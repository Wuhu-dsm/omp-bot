/** 深色欢迎页月面实验，仅打包进 moon-lab.html，不影响原始工作台。 */
const Moon = (() => {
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
  let ready = false;
  let dirty = true;
  let uiHidden = false;
  let download = false;
  let t = 1.25, last = performance.now();
  let hitTime = -10, hitX = .862, hitY = .453;
  let anchorX = .862, anchorY = .453;
  let x = .86, y = .45, aiming = false, proximity = 0, focus = 0;
  let targetX = x, targetY = y;
  let intensity = 1, relief = 1, rate = 1, seed = 1960;
  const palette = new Float32Array(9);
  const template = $('moonPause').innerHTML;
  const surface = new Image();
  surface.src = 'data:image/png;base64,{{RELIEF}}';

  function readSettings() {
    intensity = $('bloom').valueAsNumber/100;
    relief = $('relief').valueAsNumber/100;
    rate = $('rate').valueAsNumber/100;
    seed = Math.min(999999, Math.max(1,Math.round($('moonSeed').valueAsNumber || 1)));
    studio.querySelectorAll('[type=range]').forEach(el => el.nextElementSibling.value=el.value+'%');
    studio.querySelectorAll('[type=color]').forEach((el,k) => {
      for (let i=0; i<3; i++) palette[k*3+i] = parseInt(el.value.slice(1+i*2,3+i*2),16)/255;
    });
    dirty = true;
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
    // 切换任务状态时清除上一种材质的脉冲，不把扫描波误当成点击爆发。
    hitTime = -10;
    dirty = true;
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
    if (value && reduced.matches) { hitTime=-10; proximity=0; }
    const label = value ? '播放月面' : '暂停月面';
    $('moonPause').title = label+'（空格）';
    $('moonPause').setAttribute('aria-label',label);
    $('moonPause').innerHTML = value ? '<svg viewBox="0 0 20 20"><path d="M6 4v12l10-6z"/></svg>' : template;
    dirty = true;
  }
  function hide(value) {
    uiHidden = value;
    bar.hidden = value;
    $('moonRestore').hidden = !value;
    if (value) studio.hidePopover();
  }
  function impact(px,py) {
    hitTime = t-(paused ? (state==='idle' ? 1.12 : .42) : 0);
    dirty = true;
    hitX = px;
    hitY = py;
  }
  bar.querySelectorAll('[data-state]').forEach(el => el.onclick=()=>showState(el.dataset.state));
  $('moonPause').onclick = () => setPaused(!paused);
  $('moonHide').onclick = () => hide(true);
  $('moonRestore').onclick = () => hide(false);
  $('moonSave').onclick = () => {download = true; dirty = true;};
  $('moonDemo').onclick = () => {studio.hidePopover(); setPaused(false); impact(anchorX,anchorY);};
  reduced.onchange = () => setPaused(reduced.matches);
  setPaused(paused);
  showState(requested==='running' ? 'running' : 'idle');

  function isVisible() {
    return document.documentElement.dataset.theme==='dark' && $('welcomeInput') &&
      document.documentElement.dataset.particles!=='off' && $('modalBackdrop').classList.contains('hidden');
  }
  document.addEventListener('keydown',e=>{
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey || !isVisible() ||
      e.target.closest('textarea,input,select,[contenteditable]') || studio.matches(':popover-open')) return;
    if (e.key==='ArrowLeft' || e.key==='ArrowRight') showState(state==='idle' ? 'running' : 'idle');
    else if (e.key.toLowerCase()==='h') hide(!uiHidden);
    else if (e.code==='Space' && !e.target.closest('button')) setPaused(!paused);
    else if (e.key==='1' || e.key==='2') showState(e.key==='1' ? 'idle' : 'running');
    else return;
    e.preventDefault();
  });

  let cx, cy, radius;
  // 窄屏将主坑沿月缘向下移，保持主坑、交互落点和月冕光源重合。
  function resize() {
    dirty = true;
    const w = innerWidth, h = innerHeight, dpr = Math.min(2,devicePixelRatio);
    const scale = Math.min(1.85,Math.max(.55,Math.sqrt(w*h/2073600)*dpr))/dpr;
    cx = w*1.18+740*scale;
    cy = h*1.38+1060*scale;
    radius = Math.hypot(cx-.58*w,cy-.68*h);
    const tall = Math.min(1,Math.max(0,(1.4-w/h)/.85));
    const dx = w*(.862-.193*tall)-cx, dy = h*(.453+.343*tall)-cy;
    const k = Math.min(1,(radius-119*Math.sqrt(w*h/1320000))/Math.hypot(dx,dy));
    anchorX = (cx+dx*k)/w;
    anchorY = (cy+dy*k)/h;
  }
  // 命中测试使用同一球心，避免点到输入框、项目切换、π、深空时误触发。
  function onSurface(e,margin=0) {
    if (!e.target.closest('.welcome-stage') || e.target.closest('button,select,textarea,.composer-wrap,.new-session-controls,.shared-warn-bar') || !isVisible()) return false;
    return Math.hypot(cx-e.clientX,cy-e.clientY)<radius+margin;
  }
  window.addEventListener('pointermove',e=>{
    aiming = onSurface(e,28);
    if (aiming) { targetX=e.clientX/innerWidth; targetY=e.clientY/innerHeight; }
  });
  document.documentElement.addEventListener('pointerleave',()=>aiming=false);
  document.addEventListener('pointerdown',e=>{
    if (e.button!==0 || !onSurface(e) || studio.matches(':popover-open')) return;
    targetX=e.clientX/innerWidth;
    targetY=e.clientY/innerHeight;
    aiming=true;
    impact(targetX,targetY);
  });
  document.addEventListener('pointerup',e=>{ if (e.pointerType==='touch') aiming=false; });
  document.addEventListener('pointercancel',()=>aiming=false);
  // 鼠标不变时，切出月面或打开输入框也要释放局部探照光。
  document.addEventListener('focusin',e=>{ if (e.target.id==='welcomeInput') aiming=false; });
  function clock(now) {
    const dt = Math.max(0, Math.min((now-last)/1000,.10));
    last = now;
    dirty = false;
    if (paused) return t;
    const k = 1-Math.exp(-dt*8);
    const editing = document.activeElement.id==='welcomeInput';
    focus += (Number(editing)-focus)*k;
    proximity += (Number(aiming && !editing)-proximity)*k;
    x += (targetX-x)*k;
    y += (targetY-y)*k;
    t += dt * rate * (1-.71*focus);
    return t;
  }
  function bind(gl,bg,pt) {
    const loc = (program,name) => gl.getUniformLocation(program,name);
    const lab = loc(bg,'uStudio'), colors = loc(bg,'uDyes[0]'), corona = loc(pt,'uCorona');
    const moon = loc(bg,'uMoon'), running = loc(bg,'uRunning'), probe = loc(bg,'uProbe');
    const sampler = loc(bg,'uRelief');
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,1,1,0,gl.RED,gl.UNSIGNED_BYTE,new Uint8Array([168]));
    surface.decode().then(()=>{
      gl.bindTexture(gl.TEXTURE_2D,tex);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,gl.RED,gl.UNSIGNED_BYTE,surface);
      gl.generateMipmap(gl.TEXTURE_2D);
      ready = dirty = true;
      bar.dataset.ready = 'true';
    });
    function feeds(program) {
      const anchor = loc(program,'uAnchor'), hit = loc(program,'uImpact');
      return () => {
        gl.uniform2f(anchor,anchorX,anchorY);
        gl.uniform3f(hit,hitX,hitY,t-hitTime);
      };
    }
    const feedTerrain = feeds(bg), feedDust = feeds(pt);
    return {
      terrain(hero) {
        if (!hero) { aiming=false; hitTime=-10; }
        feedTerrain();
        gl.uniform1i(moon,hero && ready);
        gl.uniform1i(running,state==='running');
        gl.uniform4f(probe,x,y,proximity,focus);
        gl.uniform1i(sampler,0);
        gl.uniform3fv(colors,palette);
        gl.uniform3f(lab,seed,intensity*(1-.44*focus),relief);
      },
      dust(hero,count) {
        if (hero && ready && state==='idle' && t-hitTime>.36 && t-hitTime<4.15) {
          feedDust();
          gl.uniform1i(corona,1);
          gl.drawArrays(gl.POINTS,0,count);
          gl.uniform1i(corona,0);
        }
        if (download) {
          download=false;
          const link = document.createElement('a');
          link.download=`omp-bot-月面-${state==='idle' ? '空闲' : '运行中'}-${seed}.png`;
          link.href=gl.canvas.toDataURL('image/png');
          link.click();
        }
      },
    };
  }
  return { bind, clock, time:()=>t, tick:()=>!paused || dirty, resize };
})();
