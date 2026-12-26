// 同一画布处理风景、猫脸和编辑框。轮换两张风景纹理，切换时复用着色器程序。
window.makeLandscape = function (themes) {
  const root = document.documentElement;
  const el = id => document.getElementById(id);
  const canvas = el('land');
  const desk = canvas.parentElement;
  const chat = el('chat');
  const still = el('still');
  const gl = canvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power'
  });
  const programs = new Map();
  let parallel = gl?.getExtension('KHR_parallel_shader_compile');
  let pending = false;
  const samplers = [];
  const mouse = { x: .5, y: .5, targetX: .5, targetY: .5, active: 0, strength: 0 };
  const pointer = [.5,.5], click = [.5,.5,100];
  const targets = ['tray','editor','mascot'].map(el);
  const rects = [[],[],[]];
  let box, crop, aspect, theme, scene, current, revision = 0, panTarget = 0;
  let time = 0, egg = 100, pat = 100, pulse = 100, focus = 0, fade = 1;
  let frame, last, dirty = true, paused = false, sleeping = !document.hasFocus(), lost = false;
  const vs = `#version 300 es
    void main() {
      vec2 xy=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
      gl_Position=vec4(xy*2.-1.,0.,1.);
    }`;
  function compile(type, source) {
    const s = gl.createShader(type);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    return s;
  }
  function link(id) {
    const key = gameScenes[id].classic == null ? id : 'classic';
    if (programs.has(key)) return programs.get(key);
    const index = key==='classic' ? 4 : themes.findIndex(t => t.id === id);
    const program = gl.createProgram();
    const frag = compile(gl.FRAGMENT_SHADER,makeFragment(gameScenes[id],index));
    const vertex = compile(gl.VERTEX_SHADER,vs);
    for (const shader of [vertex,frag]) {
      gl.attachShader(program,shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    const bundle = {program,frag,vertex,key};
    programs.set(key,bundle);
    return bundle;
  }
  async function programFor(id) {
    const bundle=link(id);
    if (bundle.loc) return bundle;
    const {program,frag,vertex,key}=bundle;
    while (parallel && !lost && programs.get(key)===bundle &&
           !gl.getProgramParameter(program,parallel.COMPLETION_STATUS_KHR)) {
      await new Promise(resolve=>setTimeout(resolve,16));
    }
    if (lost || programs.get(key)!==bundle) return null;
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) {
      throw new Error(gl.getShaderInfoLog(frag)||gl.getShaderInfoLog(vertex)||gl.getProgramInfoLog(program));
    }
    const loc = {};
    for (let i=0; i<gl.getProgramParameter(program,gl.ACTIVE_UNIFORMS); i++) {
      const {name} = gl.getActiveUniform(program,i);
      loc[name] = gl.getUniformLocation(program,name);
    }
    bundle.loc=loc;
    return bundle;
  }
  function texture(image, index) {
    samplers[index] ??= gl.createTexture();
    const target = gl.TEXTURE_2D;
    gl.activeTexture(gl.TEXTURE0+index);
    gl.bindTexture(target,samplers[index]);
    // 平移取景时只在抽屉的磨砂层下补足纹理边缘，避免拖出纯色长条。
    gl.texParameteri(target,gl.TEXTURE_WRAP_S,index===0 ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(target,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texImage2D(target,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
    gl.generateMipmap(target);
  }
  function rgb(hex) {
    return hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255);
  }
  function fallback(msg) {
    current = null; pending=false;
    measure();
    canvas.classList.remove('ready','hot');
    root.classList.remove('gpu','lit','cinema');
    el('renderInfo').textContent = msg;
    setAvailability(false);
  }
  function setAvailability(value) {
    document.querySelectorAll('[data-action="play"], [data-action="pet"], [data-action="egg"], #motion').forEach(b=>{
      b.disabled=!value;
    });
  }
  async function load(next) {
    const seq = ++revision;
    theme = next;
    scene = gameScenes[theme.id];
    root.classList.remove('lit','cinema');
    click[2] = egg = pat = pulse = 100;
    still.src = textures[theme.id];
    const cat = el('mascot').querySelector('img');
    cat.src = textures[theme.mode];
    if (!gl || lost) return fallback('WebGL 2 不可用，已显示静态原画。');
    const priorCrop=crop;
    let blend=!!current && !!crop && !paused;
    current=null; pending=true; dirty=true;
    if (frame) cancelAnimationFrame(frame);
    frame=0;
    // 驱动首次编译耗时不定。长等待时先显示新原画，交互从首个可绘制帧开始计时。
    const timer=setTimeout(()=>{
      if (seq!==revision || !pending) return;
      blend=false;
      measure();
      canvas.classList.remove('ready');
      root.classList.remove('gpu');
    },95);
    try {
      const [bundle] = await Promise.all([programFor(next.id),still.decode(),cat.decode()]);
      if (seq !== revision || lost || !bundle) return;
      aspect = still.naturalWidth/still.naturalHeight;
      fade = blend ? 0 : 1;
      current = bundle; pending=false;
      gl.useProgram(current.program);
      // 只混合风景，文字与交互命中区从切景的第一帧起使用新布局。
      [samplers[0],samplers[2]]=[samplers[2],samplers[0]];
      texture(still,0);
      texture(cat,1);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D,samplers[2]||samplers[0]);
      const u = current.loc;
      if (u.classic) gl.uniform1i(u.classic,theme.classic);
      gl.uniform1i(u.dark,theme.mode==='dark');
      gl.uniform1i(u.landscape,0);
      gl.uniform1i(u.mark,1);
      gl.uniform1i(u.previous,2);
      gl.uniform4fv(u.oldCrop,priorCrop||[1,1,0,0]);
      gl.uniform1f(u.aspect,aspect);
      const [warm,tint,cool] = theme.welcomePrism;
      for (const [key,hex] of Object.entries({warm,tint,cool,paper:theme.stock,chrome:theme.chrome})) {
        gl.uniform3fv(u[key],rgb(hex));
      }
      if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL 纹理上传失败');
      el('renderInfo').textContent = 'WebGL 2 · ' + still.naturalWidth + ' × ' + still.naturalHeight;
      root.classList.add('gpu');
      setAvailability(true);
      canvas.classList.add('ready');
      if (frame) cancelAnimationFrame(frame);
      dirty=true; last=0; crop=null;
      render(performance.now());
      if (parallel && programs.size<5) {
        // 首帧完成后，每次空闲只预热一个程序。原七景共用一份。
        const queue=[...gameThemes,classicThemes[0]];
        const whenIdle=window.requestIdleCallback || requestAnimationFrame;
        const warmNext=()=>{
          if (lost || seq!==revision || !queue.length) return;
          link(queue.shift().id);
          if (queue.length) whenIdle(warmNext);
        };
        whenIdle(warmNext);
      }
    } catch (error) {
      if (seq !== revision || lost) return;
      console.error(theme.id,error);
      fallback('着色器载入失败，已显示静态原画。');
    } finally {clearTimeout(timer);}
  }
  function measure() {
    box = canvas.getBoundingClientRect();
    const w = Math.max(1,box.width), h = Math.max(1,box.height);
    const ratio = Math.min(devicePixelRatio,2,Math.sqrt(4300000/(w*h)));
    const width = Math.round(w*ratio), height = Math.round(h*ratio);
    if (current && (canvas.width!==width || canvas.height!==height)) {
      canvas.width=width; canvas.height=height;
      gl.viewport(0,0,width,height);
    }
    // 超窄窗向地标靠拢，超宽窗保住地平线。交互坐标与着色器共用同一次变换。
    const ratioArt=aspect||1672/941;
    const sx = Math.min(1,w/h/ratioArt), sy = Math.min(1,h/w*ratioArt);
    const landmark=scene.hotspot[0];
    const paris=theme.id==='unity';
    // 巴黎在左侧留出圣母院双塔，窄窗优先保住木梁和干草车。
    const beamX=.79+.12*Math.min(1,Math.max(0,(sx-.67)/.19));
    const x = paris
      ? Math.min(1-sx,Math.max(0,landmark-beamX*sx))
      : Math.max((1-sx)*.5,Math.min(1-sx,landmark-.84*sx));
    const right=el('workspace').getBoundingClientRect().right/w;
    const dual=right>0 && right<1 && !paris && theme.game;
    panTarget=dual ? Math.max(x,landmark-sx*(right-.091)) : x;
    const from=crop && crop[0]===sx && crop[1]===sy ? crop[2] : panTarget;
    const y = (1-sy)*.46;
    crop = [sx,sy,Math.min(from,dual ? panTarget : 1-sx),y];
    if (!current) {
      // 驱动初次编译期间和无 WebGL 模式也保留相同的地标取景。
      still.style.objectPosition=`${-panTarget*w/sx}px ${-y*h/sy}px`;
      return;
    }
    for (let i=0;i<targets.length;i++) {
      const b = targets[i].getBoundingClientRect();
      rects[i] = [b.left-box.left,b.top-box.top,b.width,b.height];
    }
    const u = current.loc;
    gl.uniform2f(u.resolution,width,height);
    gl.uniform2f(u.viewport,w,h);
    gl.uniform4fv(u.crop,crop);
    gl.uniform4fv(u.tray,rects[0]);
    gl.uniform4fv(u.card,rects[1]);
    gl.uniform4fv(u.cat,rects[2]);
    // 最后一行文字下方渐隐。滚动时文字铺满视口，取消息区下沿。
    const reading = !chat.hidden && chat.getBoundingClientRect();
    if (reading && reading.width && chat.lastElementChild) {
      const bottom = chat.scrollHeight>chat.clientHeight ? reading.bottom : chat.lastElementChild.getBoundingClientRect().bottom;
      gl.uniform3f(u.reading,reading.left-box.left,reading.width,bottom-box.top);
    } else gl.uniform3f(u.reading,0,0,0);
    gl.uniform1i(u.plain,root.classList.contains('plain'));
    gl.uniform1i(u.solid,root.classList.contains('solid'));
    dirty=false;
  }
  function render(now) {
    frame = 0;
    if (!current || lost || document.hidden) return;
    const running = !sleeping && !paused;
    const dt = last && running ? Math.min(.1,(now-last)/1000) : 0;
    // 静置时约 30 帧，交互时最高 60 帧。停钟时仅在布局改变后重绘。
    const active = fade<.32 || egg<7.4 || click[2]<2.8 || pat<1.5 || pulse<1 ||
      (crop && crop[2]!==panTarget) ||
      Math.abs(mouse.x-mouse.targetX)+Math.abs(mouse.y-mouse.targetY)>.001;
    if (running) schedule();
    if (!dirty && last && dt < (active ? .015 : .032)) return;
    last = now;
    time += dt;
    fade = paused ? 1 : fade+dt;
    click[2] += dt; egg += dt; pat += dt; pulse += dt;
    const end = {toussaint:6.5,commonwealth:5.3,wulin:2.32,unity:5.3}[theme.id] ?? 4.8;
    const lit = egg<end && !root.classList.contains('plain');
    if (lit!==root.classList.contains('lit')) root.classList.toggle('lit',lit);
    if (egg>=end && root.classList.contains('cinema')) root.classList.remove('cinema');
    if (dirty) measure();
    const follow = 1-Math.exp(-dt*14);
    const ease = (v,to) => v+(to-v)*follow;
    if (crop[2]!==panTarget) {
      crop[2]=!running || Math.abs(crop[2]-panTarget)<.0001 ? panTarget : ease(crop[2],panTarget);
      gl.uniform4fv(current.loc.crop,crop);
    }
    mouse.x = ease(mouse.x,mouse.targetX);
    mouse.y = ease(mouse.y,mouse.targetY);
    mouse.strength = ease(mouse.strength,mouse.active);
    focus = ease(focus,document.activeElement===el('field') ? 1 : 0);
    pointer[0] = mouse.x*crop[0]+crop[2];
    pointer[1] = mouse.y*crop[1]+crop[3];
    const u = current.loc;
    gl.uniform2fv(u.pointer,pointer);
    gl.uniform3fv(u.click,click);
    gl.uniform1f(u.hover,mouse.strength);
    gl.uniform1f(u.time,time);
    gl.uniform1f(u.fade,fade);
    gl.uniform1f(u.egg,egg);
    gl.uniform1f(u.pulse,pulse);
    gl.uniform1f(u.focus,focus);
    gl.uniform1f(u.pat,pat);
    gl.drawArrays(gl.TRIANGLES,0,3);
  }
  function schedule() {
    if (!frame && current && !document.hidden) frame = requestAnimationFrame(render);
  }
  function drawOnce() {
    dirty=true;
    if (!current && scene && !pending) measure();
    schedule();
  }
  function syncClock(event) {
    sleeping = event?.type==='blur' || document.hidden || !document.hasFocus();
    root.classList.toggle('sleep',sleeping);
    if (frame) cancelAnimationFrame(frame);
    frame=0; last=0;
    if (!sleeping) drawOnce();
  }
  const layout = new ResizeObserver(drawOnce);
  for (const node of [...targets,chat,canvas,el('workspace')]) layout.observe(node);
  el('workspace').addEventListener('scroll',drawOnce,{passive:true});
  document.addEventListener('visibilitychange',syncClock);
  window.addEventListener('focus',syncClock);
  window.addEventListener('blur',syncClock);
  window.addEventListener('resize',drawOnce);
  canvas.addEventListener('webglcontextlost',e=>{
    e.preventDefault();
    lost=true;
    fallback('图形上下文暂时不可用，已显示静态原画。');
  });
  canvas.addEventListener('webglcontextrestored',()=>{
    lost=false;
    parallel=gl.getExtension('KHR_parallel_shader_compile');
    programs.clear();
    samplers.length=0;
    load(theme);
  });
  function track(event) {
    if (!current && !pending) return false;
    if (dirty) measure();
    mouse.targetX = (event.clientX-box.left)/box.width;
    mouse.targetY = (event.clientY-box.top)/box.height;
    mouse.active=1;
    const [x,y,r] = scene.hotspot;
    const dx = (mouse.targetX*crop[0]+crop[2]-x)*aspect;
    const dy = mouse.targetY*crop[1]+crop[3]-y;
    const hot = Math.hypot(dx,dy)<r && !root.classList.contains('plain');
    canvas.classList.toggle('hot',hot);
    return hot;
  }
  desk.addEventListener('pointermove',track,{passive:true});
  desk.addEventListener('pointerleave',()=>{mouse.active=0;});
  function stopEgg() {
    egg=click[2]=pulse=100;
    root.classList.remove('cinema','lit');
    drawOnce();
  }
  function reveal() {
    if (!current && !pending) return;
    if (theme.id==='unity' && !root.classList.contains('zen')) {
      root.classList.add('cinema');
      document.activeElement.blur();
    }
    egg=pulse=click[2]=0;
    [click[0], click[1]]=scene.hotspot;
  }
  desk.addEventListener('click',event=>{
    if (event.target!==canvas && event.target!==chat) return;
    if (root.classList.contains('cinema') || !window.getSelection().isCollapsed) return;
    if ((!current && !pending) || paused || root.classList.contains('plain')) return;
    if (track(event)) reveal();
    else {
      click[0]=mouse.targetX*crop[0]+crop[2];
      click[1]=mouse.targetY*crop[1]+crop[3];
      click[2]=pulse=0;
    }
  });
  return {
    load, drawOnce, reveal, stopEgg,
    get available() {return !!current || pending;},
    pause(value) {paused=value;syncClock();},
    glint() {pulse=0;},
    pet() {pat=pulse=0;}
  };
};
