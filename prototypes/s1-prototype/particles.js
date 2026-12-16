/** 工作台和离线调色台共用的月面。首帧之前、图形加速不可用时保留静态月面。 */
(function initMoon() {
  const canvas = document.getElementById('particleCanvas');
  const root = document.documentElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const lab = window.OmpMoonLab;
  const palette = new Float32Array([32/255,230/255,1, 147/255,98/255,1, 1,72/255,189/255]);
  const count = 28000;
  let ready = false, frame = 0, last = 0, time = 1.25;
  let hero = false, running = false, task = 'idle', hitTime = -10;
  let cx, cy, radius, scale, anchorX = .86, anchorY = .45, dpr;
  let mouseX = .68, mouseY = .55, pointerX = mouseX, pointerY = mouseY;
  let x = .86, y = .45, targetX = x, targetY = y, hitX = x, hitY = y;
  let aiming = false, proximity = 0, focus = 0;
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false });
  const visible = () => root.dataset.theme === 'dark' && root.dataset.particles !== 'off' && !document.hidden;
  function redraw() {
    if (ready && !frame && visible()) frame = requestAnimationFrame(draw);
  }
  function impact(u = anchorX, v = anchorY) {
    hitX = u; hitY = v; hitTime = time;
    redraw();
  }
  window.OmpParticles = {
    get backend() { return ready ? 'webgl2-moon-28k' : 'moon-poster'; },
    get time() { return time; },
    setMode(mode) { hero = mode === 'hero'; redraw(); },
    setRunState(next) { task = next; },
    redraw, impact,
  };
  if (!gl) { lab?.ready(false); return; }

  const vertex = `#version 300 es
  void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    gl_Position = vec4(p*2.-1.,0.,1.);
  }`;
  const fragment = `#version 300 es
  precision highp float;
  precision highp int;
  out vec4 fragColor;
  uniform vec4 uViewport;
  uniform float uTime, uShimmer;
  uniform vec2 uMouse;
  #define uRes uViewport.xy
  uint hashU(uint x) {
    x = ((x >> 16u) ^ x) * 0x7feb352du;
    x = ((x >> 15u) ^ x) * 0x846ca68bu;
    return (x >> 16u) ^ x;
  }
  float hashF(uvec2 p, uint salt) {
    return float(hashU(p.x * 1664525u ^ p.y * 1013904223u ^ salt)) / 4294967296.;
  }
  ${window.OmpMoonShaders.surface}
  void main() {
    vec2 px = vec2(gl_FragCoord.x,uViewport.y-gl_FragCoord.y);
    fragColor = vec4(lunar(px)*uViewport.w,uViewport.w);
  }`;
  const dustVertex = `#version 300 es
  in vec4 aSeed;
  out float vAlpha, vHue;
  uniform vec4 uViewport, uArc;
  uniform float uTime, uMaxReach;
  uniform bool uCorona;
  uniform vec2 uAnchor;
  uniform vec3 uImpact;
  #define uRes uViewport.xy
  #define uIntensity uViewport.w
  #define uDpr uViewport.z
  ${window.OmpMoonShaders.ejecta}
  void main() {
    if (uCorona) { eject(uArc.xy,uArc.z); return; }
    float drift = (aSeed.w-.5)*.025*sin(uTime*.35+aSeed.x*18.);
    float theta = mix(-2.85,-1.62,aSeed.x)+drift;
    float base = max((1.-pow(max(.0001,aSeed.y),.3333))*uMaxReach,10.*uArc.w);
    float outward = mod(aSeed.w+uTime*(.012+aSeed.z*.018),1.);
    float h = base*(.35+.65*outward);
    if (aSeed.z>.90) h = uMaxReach*(.3+aSeed.y*1.45);
    vec2 pos = uArc.xy+vec2(cos(theta),sin(theta))*(uArc.z+h);
    gl_Position = vec4(pos/uRes*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
    float twinkle = .58+.42*sin(uTime*(1.4+aSeed.z*2.4)+aSeed.w*42.);
    float fade = clamp(1.-h/(uMaxReach*1.18),.10,1.);
    float offset = (theta-(-2.42+mod(uTime*.14,1.35)))/.18;
    float sweep = exp(-offset*offset);
    vAlpha = fade*twinkle*(.48+aSeed.z*.62+sweep*.55)*uIntensity*1.06;
    vHue = clamp(aSeed.z*.82+sweep*.35,0.,1.);
    gl_PointSize = (1.12+aSeed.z*1.52+sweep*.95)*uDpr;
  }`;
  const dustFragment = `#version 300 es
  precision highp float;
  in float vAlpha, vHue;
  out vec4 fragColor;
  void main() {
    float d = length(gl_PointCoord-.5);
    if (d>.5) discard;
    vec3 cyan = vec3(.06,.86,.92), violet = vec3(.58,.38,.96), pink = vec3(.97,.31,.80);
    vec3 col = vHue<.48 ? mix(vec3(.96,.98,1.),cyan,vHue/.48)
      : vHue<.76 ? mix(cyan,violet,(vHue-.48)/.28) : mix(violet,pink,(vHue-.76)/.24);
    float a = clamp(vAlpha*(1.-smoothstep(.08,.5,d)),0.,1.);
    fragColor = vec4(col*a,a);
  }`;

  function program(vs, fs, uniforms) {
    const id = gl.createProgram();
    for (const [kind, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const shader = gl.createShader(kind);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(id, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(id);
    if (!gl.getProgramParameter(id, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(id));
    const result = { id };
    for (const key of ['Viewport','Time','Anchor','Impact',...uniforms]) result[key] = gl.getUniformLocation(id, 'u'+key);
    return result;
  }
  function resize() {
    dpr = Math.min(devicePixelRatio,2);
    const w = canvas.width = Math.round(innerWidth*dpr);
    const h = canvas.height = Math.round(innerHeight*dpr);
    gl.viewport(0,0,w,h);
    scale = Math.min(1.85,Math.max(.55,Math.sqrt(w*h/2073600)));
    cx = w*1.18+740*scale;
    cy = h*1.38+1060*scale;
    radius = Math.hypot(cx-.58*w,cy-.68*h);
    // 让主坑留在对话列右侧，窄长窗口沿月缘下移，避免被标题栏遮住。
    const tall = Math.min(1,Math.max(0,(1.3-w/h)/.8));
    const gutter = Math.min(.14,Math.max(.079,(innerWidth-990)/innerWidth*.25));
    const dx = w*(1-gutter-.16*tall)-cx, dy = h*(.45+.34*tall)-cy;
    const k = Math.min(1,(radius-128*Math.sqrt(w*h/1320000))/Math.hypot(dx,dy));
    anchorX = (cx+dx*k)/w; anchorY = (cy+dy*k)/h;
    redraw();
  }
  function onSurface(event, margin = 0) {
    const el = event.target;
    if (!visible() || !el.closest('.main-stage') || el.closest('button,a,select,textarea,input,.composer-wrap,.new-session-controls,.shared-warn-bar,.overview-popover,.playback-pill,.pinned-card,.card,.turn-user,.thinking-box,.tool-stream-card,.assistant-prose,.plan-doc-card,.subagent-inline-group,.pause-card-cool,.artifact-card,.ttsr-card,.retry-live-card,.goal-card,.aborted-card,.turn-diff-bar')) return false;
    return Math.hypot(cx-event.clientX*dpr,cy-event.clientY*dpr)<radius+margin*dpr;
  }
  function leave() { aiming = false; }
  function move(e) {
    pointerX = e.clientX/innerWidth; pointerY = e.clientY/innerHeight;
    aiming = onSurface(e,28);
    if (aiming) { targetX = pointerX; targetY = pointerY; }
  }
  function advance(now, moving) {
    const dt = last ? Math.min((now-last)/1000,.1) : 0;
    last = moving ? now : 0;
    if (!moving) return;
    const k = 1-Math.exp(-dt*8);
    const editing = Boolean(document.activeElement.closest('.composer-wrap textarea, .composer-shell textarea'));
    focus += (Number(editing)-focus)*k;
    proximity += (Number(aiming && !editing)-proximity)*k;
    x += (targetX-x)*k; y += (targetY-y)*k;
    mouseX += (pointerX-mouseX)*.05; mouseY += (pointerY-mouseY)*.05;
    time += dt*(lab?.rate ?? 1)*(1-.35*focus);
  }
  let surface, dust;
  function use(p, intensity) {
    gl.useProgram(p.id);
    gl.uniform4f(p.Viewport,canvas.width,canvas.height,dpr,intensity);
    gl.uniform1f(p.Time,time);
    gl.uniform2f(p.Anchor,anchorX,anchorY);
    gl.uniform3f(p.Impact,hitX,hitY,time-hitTime);
  }
  function draw(now) {
    frame = 0;
    if (!ready || !visible()) return;
    const studio = lab?.active ? lab : null;
    const moving = studio ? !studio.paused : root.dataset.shimmer !== 'off' && !reduced.matches;
    const scan = studio ? studio.running : task === 'running';
    if (scan !== running) { running = scan; hitTime = -10; }
    advance(now,moving);
    // 聊天页月面保持清晰通透，编辑输入框时仅轻微柔暗（16%），避免暗沉。
    const intensity = root.dataset.particles === 'subtle' ? .55 : hero ? 1.08 : 1.04;
    gl.disable(gl.BLEND);
    use(surface,intensity);
    gl.uniform1i(surface.Running,running);
    gl.uniform2f(surface.Mouse,mouseX,mouseY);
    gl.uniform1f(surface.Shimmer,moving ? 1 : 0);
    gl.uniform4f(surface.Probe,x,y,proximity,focus);
    gl.uniform3f(surface.Studio,studio?.seed ?? 1960,(studio?.intensity ?? 1)*(1-.16*focus),studio?.relief ?? 1);
    gl.uniform3fv(surface.Dyes,studio?.palette ?? palette);
    gl.drawArrays(gl.TRIANGLES,0,3);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE,gl.ONE);
    use(dust,intensity);
    const ox = cx+(mouseX-.5)*26*scale, oy = cy+(mouseY-.5)*18*scale;
    gl.uniform4f(dust.Arc,ox,oy,Math.hypot(ox-.58*canvas.width,oy-.68*canvas.height),scale);
    gl.uniform1f(dust.MaxReach,(hero ? 1040 : 1220)*scale);
    gl.uniform1i(dust.Corona,0);
    gl.drawArrays(gl.POINTS,0,count);
    if (!running && time-hitTime>.36 && time-hitTime<4.15) {
      gl.uniform1i(dust.Corona,1);
      gl.drawArrays(gl.POINTS,0,count);
    }
    if (!canvas.hasAttribute('data-live')) canvas.setAttribute('data-live','');
    studio?.afterFrame(canvas);
    if (moving) redraw();
  }

  const relief = new Image();
  // 两版原型共用脚本，纹理路径以脚本目录为准。
  relief.src = new URL('./moon/relief.png', document.currentScript.src || document.baseURI).href;
  async function initialize() {
    await relief.decode();
    surface = program(vertex,fragment,['Running','Mouse','Shimmer','Probe','Studio','Dyes']);
    dust = program(dustVertex,dustFragment,['Arc','MaxReach','Corona']);
    const seeds = new Float32Array(count*4);
    let seed = 196020261;
    for (let i=0; i<seeds.length; i++) {
      seed = (Math.imul(seed,1664525)+1013904223)>>>0;
      seeds[i] = seed/4294967296;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER,seeds,gl.STATIC_DRAW);
    const location = gl.getAttribLocation(dust.id,'aSeed');
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location,4,gl.FLOAT,false,0,0);
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,gl.RED,gl.UNSIGNED_BYTE,relief);
    gl.generateMipmap(gl.TEXTURE_2D);
    if (gl.getError() !== gl.NO_ERROR) throw Error('月面地形纹理上传失败');
    ready = true;
    lab?.ready(true);
    resize();
  }
  function start() {
    initialize().catch(error => {
      console.warn('保留静态月面：',error);
      lab?.ready(false);
    });
  }
  canvas.addEventListener('webglcontextlost',e => {
    e.preventDefault(); ready = false; canvas.removeAttribute('data-live');
  });
  canvas.addEventListener('webglcontextrestored',start);
  window.addEventListener('resize',resize);
  document.addEventListener('visibilitychange',redraw);
  reduced.addEventListener('change',redraw);
  document.addEventListener('pointermove',move);
  root.addEventListener('pointerleave',leave);
  document.addEventListener('pointerdown',e => {
    if (e.button !== 0 || !onSurface(e)) return;
    move(e); impact(targetX,targetY);
  });
  document.addEventListener('pointerup',e => { if (e.pointerType === 'touch') leave(); });
  document.addEventListener('pointercancel',leave);
  document.addEventListener('focusin',leave);
  start();
})();
