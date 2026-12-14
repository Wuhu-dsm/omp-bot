/**
 * omp-bot 全工作台月面 + 棱镜弧线双态 GPU 渲染引擎
 * 严格对齐 dev 分支 apps/web/src/visual/（moon-scene.ts + moon-shaders.ts + prism-shaders.ts）：
 * - 深色主题：基于 ./moon/relief.png 呈现 3D 月面地形浮雕与 28,000 颗星尘；
 *   - idle 空闲态：鼠标悬停探照灯 + 点击触发月冕喷发与冲击波
 *   - running 运行态：测绘扫描脉冲态（随流式任务执行自动切换）
 * - 浅色主题：纯静高斯光晕无颗粒（方案 E）
 * - 支持 WebGL2 不可用时的 2D 回退渲染与 prefers-reduced-motion
 */
(function initOmpMoonAndPrismBackdrop() {
  const canvas = document.getElementById("particleCanvas");
  if (!canvas) return;

  const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");
  let viewMode = "workbench"; // "hero" | "workbench"
  let runState = "idle"; // "idle" | "running" | "pause" | "pending" | "unknown"

  const defaultPalette = new Float32Array([
    0x20 / 255, 0xe6 / 255, 1,
    0x93 / 255, 0x62 / 255, 1,
    1, 0x48 / 255, 0xbd / 255,
  ]);

  function seededRandom(seed) {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  class MoonController {
    constructor() {
      this.ready = false;
      this.running = false;
      this.time = 1.25;
      this.lastTimestamp = undefined;
      this.hitTime = -10;
      this.hitX = 0.862;
      this.hitY = 0.453;
      this.anchorX = 0.862;
      this.anchorY = 0.453;
      this.cx = 0;
      this.cy = 0;
      this.radius = 0;
      this.aiming = false;
      this.editing = false;
      this.proximity = 0;
      this.focus = 0;
      this.x = 0.86;
      this.y = 0.45;
      this.targetX = 0.86;
      this.targetY = 0.45;
      this.mouseX = 0.68;
      this.mouseY = 0.55;
      this.pointerX = 0.68;
      this.pointerY = 0.55;
    }

    resize(width, height, dpr) {
      const scale = Math.min(1.85, Math.max(0.55, Math.sqrt((width * height) / 2073600) * dpr)) / dpr;
      this.cx = width * 1.18 + 740 * scale;
      this.cy = height * 1.38 + 1060 * scale;
      this.radius = Math.hypot(this.cx - 0.58 * width, this.cy - 0.68 * height);
      const tall = Math.min(1, Math.max(0, (1.4 - width / Math.max(1, height)) / 0.85));
      const dx = width * (0.862 - 0.193 * tall) - this.cx;
      const dy = height * (0.453 + 0.343 * tall) - this.cy;
      const k = Math.min(1, (this.radius - 119 * Math.sqrt((width * height) / 1320000)) / Math.hypot(dx, dy));
      this.anchorX = (this.cx + dx * k) / Math.max(1, width);
      this.anchorY = (this.cy + dy * k) / Math.max(1, height);
    }

    onSurface(target, clientX, clientY, margin = 0) {
      if (!(target instanceof Element)) return false;
      if (!target.closest(".main-stage")) return false;
      if (
        target.closest(
          "button,a,select,textarea,input,.composer-wrap,.new-session-controls,.shared-warn-bar,.overview-popover,.playback-pill,.pinned-card,.card,.turn-user,.thinking-box,.tool-stream-card,.assistant-prose,.plan-doc-card,.subagent-inline-group,.pause-card-cool,.artifact-card,.ttsr-card,.retry-live-card,.goal-card,.aborted-card,.turn-diff-bar,.modal-backdrop:not(.hidden)",
        )
      ) {
        return false;
      }
      return Math.hypot(this.cx - clientX, this.cy - clientY) < this.radius + margin;
    }

    move(target, clientX, clientY, width, height) {
      this.pointerX = clientX / Math.max(1, width);
      this.pointerY = clientY / Math.max(1, height);
      this.aiming = this.onSurface(target, clientX, clientY, 28);
      if (this.aiming) {
        this.targetX = this.pointerX;
        this.targetY = this.pointerY;
      }
    }

    leave() {
      this.aiming = false;
    }

    setEditing(editing) {
      this.editing = editing;
      if (editing) this.aiming = false;
    }

    impact(target, clientX, clientY, width, height) {
      if (!this.onSurface(target, clientX, clientY)) return false;
      this.targetX = clientX / Math.max(1, width);
      this.targetY = clientY / Math.max(1, height);
      this.aiming = true;
      this.hitTime = this.time;
      this.hitX = this.targetX;
      this.hitY = this.targetY;
      return true;
    }

    setRunning(running) {
      if (this.running === running) return;
      this.running = running;
      this.hitTime = -10;
    }

    markReady() {
      this.ready = true;
    }

    step(moving) {
      const now = performance.now();
      const dt = this.lastTimestamp === undefined ? 0 : Math.max(0, Math.min((now - this.lastTimestamp) / 1000, 0.1));
      this.lastTimestamp = moving ? now : undefined;
      if (moving) {
        const k = 1 - Math.exp(-dt * 8);
        this.focus += (Number(this.editing) - this.focus) * k;
        this.proximity += (Number(this.aiming && !this.editing) - this.proximity) * k;
        this.x += (this.targetX - this.x) * k;
        this.y += (this.targetY - this.y) * k;
        this.mouseX += (this.pointerX - this.mouseX) * 0.05;
        this.mouseY += (this.pointerY - this.mouseY) * 0.05;
        this.time += dt * (1 - 0.71 * this.focus);
      } else {
        this.mouseX = 0.68;
        this.mouseY = 0.55;
        this.focus = Number(this.editing);
      }
      return {
        ready: this.ready,
        running: this.running,
        time: this.time,
        mouseX: this.mouseX,
        mouseY: this.mouseY,
        probeX: this.x,
        probeY: this.y,
        proximity: this.proximity,
        focus: this.focus,
        hitX: this.hitX,
        hitY: this.hitY,
        hitElapsed: this.time - this.hitTime,
        anchorX: this.anchorX,
        anchorY: this.anchorY,
      };
    }
  }

  class PrismArc {
    constructor() {
      this.x = 0;
      this.y = 0;
      this.radius = 0;
      this.scale = 1;
    }

    update(width, height, welcome, pointerX, pointerY, lunar = false) {
      const hero = welcome || lunar;
      this.scale = Math.min(1.85, Math.max(0.55, Math.sqrt((width * height) / (1920 * 1080))));
      this.x = width * (hero ? 1.18 : 1.24) + (740 + (pointerX - 0.5) * 26) * this.scale;
      this.y = height * (hero ? 1.38 : 1.44) + (1060 + (pointerY - 0.5) * 18) * this.scale;
      this.radius = Math.hypot(
        this.x - width * (hero ? 0.58 : 0.64),
        this.y - height * (hero ? 0.68 : 0.72),
      );
    }
  }

  const moonLightingGlsl = `
vec2 lampOrigin() {
  return uRes * vec2(0.44 + 0.27 * uProbe.x, -0.17);
}
vec3 lightShaft(vec2 px, float unit, float mote) {
  vec2 origin = lampOrigin();
  vec2 direction = uProbe.xy * uRes - origin;
  vec2 axis = normalize(direction);
  vec2 ray = px - origin;
  float travel = dot(ray, axis) / length(direction);
  float span = max(0.065, travel);
  float u = dot(ray, vec2(axis.y, -axis.x)) / (unit * 92.0 * span);
  if (abs(u) > 2.1 || travel > 1.23) return vec3(0.0);
  float plume = smoothstep(0.05, 0.44, travel) * (1.0 - smoothstep(0.90, 1.20, travel));
  float mist = 0.081 + 0.051 * valueAt(15.0 * u) + 0.027 * valueAt(64.0 * u);
  float motes = smoothstep(0.933, 1.0, mote) * (0.17 + 0.14 * sin(uTime * 2.6 + mote * 683.0));
  float aperture = (1.0 - smoothstep(0.68, 1.16, abs(u))) * (0.58 + 0.42 * bell(u / 0.50));
  float haze = 0.037 * bell(u / 1.20) + 0.023 * bell((abs(u) - 0.87) / 0.08);
  return vec3(0.49, 0.79, 1.0) * plume * ((mist + motes) * aperture + haze);
}

vec3 landingLight(vec2 px, vec2 q, vec2 uv, float z, vec2 gradient, float meridian,
                  float unit, float grain, float fleck) {
  vec2 radial = normalize(q), tangent = vec2(-radial.y, radial.x);
  vec2 delta = (px - uRes * uProbe.xy) / unit;
  vec2 axis = normalize(lampOrigin() - uRes * uProbe.xy);
  vec2 dir = vec2(dot(axis, tangent), -dot(axis, radial));
  vec2 local = vec2(dot(delta, tangent), -dot(delta, radial));
  local.y *= mix(1.54, 1.0, sat(meridian));
  local += dir * z * 0.43;
  float r = length(local) / 103.0;
  if (r > 2.35) return vec3(0.0);
  float falloff = 0.5 * bell(r / 0.51) + 0.46 * (1.0 - smoothstep(0.60, 1.04, r)) + 0.24 * bell(r / 1.25);
  float shadow = eclipse(uv, dir, z, 0.59);
  vec3 normal = normalize(vec3(-gradient, 1.0));
  float diffuse = sat(dot(normal, normalize(vec3(dir, 0.72))));
  float reflectance = (0.21 + 0.86 * diffuse) * (1.0 - 0.81 * shadow);
  vec3 white = vec3(0.75, 0.93, 1.0);
  vec3 cool = mix(uDyes[0], vec3(0.28, 0.54, 1.0), 0.56);
  vec3 color = mix(white, cool, smoothstep(0.19, 1.08, r));
  vec3 spot = color * falloff * reflectance * (0.35 + 0.81 * grain + 0.66 * fleck);
  return spot + cool * (0.058 * bell(r / 1.36) + 0.038 * bell((r - 0.83) / 0.085));
}

vec3 corona(vec2 q, vec2 pole, float radius, float unit, float depth, float mote) {
  float t = uImpact.z;
  vec2 n = normalize(pole);
  vec2 tangent = vec2(-n.y, n.x);
  float along = dot(q, tangent) / unit;
  float age = t - 0.36 - 0.00086 * abs(along);
  float release = smoothstep(0.0, 0.46, age) * (1.0 - smoothstep(1.44, 3.12, age));
  float dawn = smoothstep(0.24, 0.84, t) * (1.0 - smoothstep(0.93, 2.47, t));
  float front = 330.0 * (1.0 - exp(-max(0.0, age) * 0.91));
  float scatter = 0.65 + 0.35 * valueAt(along * 0.035);
  float dust = 0.58 + 1.2 * mote * mote + 1.8 * step(0.978, mote);
  vec3 ice = mix(uDyes[0], vec3(1.0), 0.36);
  vec3 violet = uDyes[1];
  vec3 rose = uDyes[2];
  float inner = 1.0 - 0.74 * smoothstep(-6.0, 54.0, depth);
  vec3 light = (ice * 0.32 + violet * 0.18) * exp(-abs(depth) * 0.022) * release;
  light += mix(ice, rose, 0.55) * 0.125 * release * exp(-abs(depth) * 0.005);
  if (depth < 0.0) {
    float d = -depth - front;
    float sheet = (0.19 * bell(d / 32.0) + 0.092 * bell((d + 28.0) / 76.0)) * scatter;
    float filigree = 0.21 * bell((d + 2.0 * sin(along * 0.016)) / 2.3) + 0.06 * bell((d + 21.0) / 1.35);
    light += release * dust * (sheet * mix(violet, rose, 0.42) + filigree * ice);
  }
  vec2 star = (q - n * radius) / unit - tangent * (t - 0.84) * 68.0;
  float rr = length(star);
  float flash = bell((t - 0.89) / 0.34);
  vec3 bloom = ice * (0.57 * bell(rr / 35.0) + 0.16 * bell(rr / 132.0));
  bloom += rose * 0.084 * bell(rr / 234.0);
  bloom += vec3(1.0, 0.96, 0.99) * (0.87 + flash) * bell(rr / 12.0);
  bloom += vec3(0.44, 0.79, 1.0) * (0.41 + 0.56 * flash) * bell(star.y / 1.52) * bell(star.x / 236.0);
  bloom += vec3(0.36, 0.62, 1.0) * 0.17 * bell(star.y / 8.0) * bell(star.x / 305.0);
  return inner * (light + dawn * bloom);
}

vec3 impactWave(vec2 offset, float shade, float grain, float hash, float fleck) {
  float t = uImpact.z;
  float r = length(offset);
  float life = smoothstep(0.0, 0.18, t) * (1.0 - smoothstep(1.85, 3.85, t));
  float sweep = r - 645.0 * t;
  float front = bell(sweep / 43.0) + 0.38 * bell((sweep + 126.0) / 15.0);
  float afterglow = smoothstep(-1600.0, -245.0, sweep) * (1.0 - smoothstep(-55.0, 28.0, sweep));
  float streaks = filaments(offset, hash) * smoothstep(65.0, 157.0, r) * exp(-r * 0.00195);
  float rays = streaks * (0.96 * afterglow + 0.35 * bell(sweep / 154.0));
  float rim = bell((r - 148.0) / 20.0) * (1.0 - smoothstep(0.46, 1.54, t));
  float onset = bell((t - 0.29) / 0.25) * bell(r / 195.0);
  vec3 silver = mix(uDyes[0], vec3(1.0), 0.62);
  vec3 wave = mix(uDyes[2], silver, smoothstep(-110.0, 43.0, sweep));
  vec3 emission = wave * front * 0.78 + mix(uDyes[2], silver, 0.26) * rays;
  emission += vec3(1.0, 0.52, 0.92) * rim * 0.74 + vec3(1.0, 0.82, 1.0) * onset * 0.54;
  emission += mix(uDyes[1], uDyes[2], 0.49) * afterglow * 0.18;
  return emission * life * (0.32 + 0.64 * shade) * (0.24 + 0.81 * grain + 0.43 * fleck);
}
`;

  const moonSurfaceGlsl = `
#define uRes uViewport.xy
uniform highp sampler2D uRelief;
uniform bool uMoon;
uniform bool uRunning;
uniform vec2 uMouse;
uniform float uShimmer;
uniform vec4 uProbe;
uniform vec3 uImpact;
uniform vec3 uStudio;
uniform vec3 uDyes[3];
uniform vec2 uAnchor;

float sat(float x) { return clamp(x, 0.0, 1.0); }
float field(vec2 p) {
  vec2 uv = (p + vec2(1200.0, 1024.0)) / vec2(1920.0, 2048.0);
  return textureLod(uRelief, uv, 0.0).r * 68.0 - 45.0;
}
float salt(vec2 xy, uint id) { return hashF(uvec2(floor(xy + 4096.0)), id + uint(uStudio.x)); }
float valueAt(float t) {
  float a = floor(t);
  return mix(salt(vec2(a, 0.0), 7u), salt(vec2(a + 1.0, 0.0), 7u), smoothstep(0.0, 1.0, fract(t)));
}
vec2 projectMoon(vec2 delta, float r, vec2 pole) {
  float a = atan(delta.y, delta.x) - atan(pole.y, pole.x);
  return vec2(a * length(pole), (acos(min(1.0, length(delta) / r)) - acos(length(pole) / r)) * r);
}
vec2 displace(vec2 uv, float grazing) {
  float end = -38.0;
  float h = 17.0;
  float oldDiff = 0.0;
  float previous = h;
  for (int i = 0; i < 12; i++) {
    float delta = h - field(uv + vec2(0.0, grazing * h));
    if (delta <= 0.0) {
      h = mix(h, previous, delta / (delta - oldDiff - 0.0001));
      break;
    }
    previous = h;
    oldDiff = delta;
    h -= max(1.8, delta * 0.65);
    if (h < end) break;
  }
  return uv + vec2(0.0, grazing * h);
}
vec2 slope(vec2 p, float stepLength) {
  vec2 d = vec2(stepLength, 0.0);
  return vec2(field(p + d) - field(p - d), field(p + d.yx) - field(p - d.yx)) / (2.0 * stepLength);
}
float eclipse(vec2 p, vec2 source, float z, float sun) {
  float horizon = -0.4;
  float r = 4.0;
  for (int i = 0; i < 8; i++) {
    float blocker = field(p + source * r);
    horizon = max(horizon, (blocker - z - 0.46) / r);
    r *= 1.74;
  }
  return smoothstep(sun - 0.105, sun + 0.08, horizon);
}
float filaments(vec2 p, float grit) {
  float a = atan(p.y, p.x) + 3.15;
  float r = length(p);
  float f = a + 0.018 * sin(r * 0.012 + a * 6.0) + 0.006 * (grit - 0.5);
  float coarse = valueAt(7.64 * f);
  float fine = valueAt(71.3 * f);
  float split = valueAt(188.9 * f);
  return (0.25 * coarse + 1.55 * pow(coarse, 3.0) + 0.8 * pow(fine, 5.0)) * (0.45 + fine * 0.55 + split * 0.67);
}

${moonLightingGlsl}

vec3 lunar(vec2 px) {
  vec2 res = uViewport.xy;
  float s = clamp(sqrt(res.x * res.y / 2073600.0), 0.55, 1.85);
  float unit = sqrt(res.x * res.y / 1320000.0);
  vec2 center = res * vec2(1.18, 1.38) + vec2(740.0, 1060.0) * s + (uMouse - 0.5) * vec2(26.0, 18.0) * s;
  float radius = length(center - vec2(0.58, 0.68) * res);
  vec2 q = px - center;
  float theta = atan(q.y, q.x);
  float depth = (radius - length(q)) / unit;
  float t = uTime;
  bool scan = uRunning;
  bool burst = !scan && uImpact.z < 4.15;
  float lamp = scan ? 0.0 : uProbe.z;
  if (burst) lamp *= 0.28 + 0.72 * smoothstep(0.42, 1.58, uImpact.z);
  vec3 cyan = uDyes[0], violet = uDyes[1], pink = uDyes[2];
  vec3 sky = vec3(0.0275, 0.0275, 0.0314);
  float edge = depth + 0.94 * sin(31.0 * theta - 0.54 * t) + 0.58 * cos(67.0 * theta + t * 0.32)
               + 0.55 * sin(256.0 * theta) + 0.26 * cos(471.0 * theta) + 0.23 * sin(1551.0 * theta);
  float glint = uShimmer * bell((theta + 2.26 - 0.22 * sin(0.44 * t)) / 0.063);
  float mote = salt(px, 3163u);
  float spark = 0.72 + 0.28 * cos(t * 1.8 + 62.0 * mote);
  vec3 frost = mix(cyan, vec3(1.0), 0.54);
  vec3 rimTint = mix(cyan, violet, 0.1);
  vec3 air = rimTint * (0.145 * exp(-abs(edge) * 0.037) + 0.18 * exp(-abs(edge) * 0.14)) * (0.68 + glint);
  air += violet * 0.045 * exp(-abs(edge) * 0.012);
  air += mix(frost, vec3(1.0), glint) * bell((edge - 0.64) / 1.27) * (0.88 + 0.52 * glint);
  sky += (mote > 0.989 ? 0.064 * spark : 0.0) * mix(cyan, vec3(1.0), mote);
  vec2 pole = res * uAnchor - center;
  if (lamp > 0.002) air += lamp * lightShaft(px, unit, mote);
  if (burst) air += corona(q, pole, radius, unit, depth, mote);
  if (edge < 0.0) return sky + air * uStudio.y;

  vec2 plane = projectMoon(q, radius, pole) / unit;
  vec2 probe = scan ? projectMoon(uProbe.xy * res - center, radius, pole) / unit : vec2(0.0);
  vec2 hit = projectMoon(uImpact.xy * res - center, radius, pole) / unit;
  float elapsed = uImpact.z;
  float front = length(plane - hit);
  float wake = front - elapsed * 360.0;
  float fade = scan ? 1.0 - smoothstep(0.32, 2.1, elapsed) : 0.0;
  float echo = fade * (bell(wake / 10.0) + 0.33 * bell((wake + 39.0) / 5.0));
  float plume = fade * bell(front / (35.0 + elapsed * 140.0)) * exp(-elapsed * 2.5);
  float lens = scan ? uProbe.z * bell(length(plane - probe) / 195.0) : 0.0;
  float meridian = sqrt(max(1.0, depth) * 2.0 * unit / radius);
  float parallax = min(2.1, 0.59 / meridian) * smoothstep(1.0, 76.0, depth);
  vec2 drift = vec2(14.0 * sin(t * 0.11), 12.0 * sin(t * 0.155)) + (uMouse - 0.5) * vec2(19.0, 28.0);
  vec2 uv = plane + drift;
  uv += normalize(plane - hit + 0.0001) * fade * bell(wake / 46.0) * sin(wake * 0.059) * 7.0;
  uv = displace(uv, parallax * uStudio.z);
  float z = field(uv);
  vec2 gradient = mix(slope(uv, 1.35), slope(uv, 4.2), 0.48) * uStudio.z;
  vec2 source = vec2(-0.67 + 0.25 * sin(t * 0.17), -1.0);
  if (scan) source += uProbe.z * (uProbe.xy - vec2(0.85, 0.45)) * vec2(5.0, 1.6);
  source = normalize(source);
  float sun = 0.221 + 0.043 * sin(0.27 * t) + 0.19 * lens;
  float occ = eclipse(uv, source, z, sun);
  float lambert = dot(normalize(vec3(-gradient, 1.0)), normalize(vec3(source, sun)));
  float light = (1.0 - occ) * sat(lambert * 1.87);
  float slopeLight = smoothstep(0.12, 0.81, length(gradient));
  float floorFill = smoothstep(-25.0, -2.0, z);
  float shade = 0.10 + 0.18 * floorFill + 0.80 * light;
  float crest = smoothstep(3.8, 13.0, z);
  float cyanEdge = exp(-depth * 0.041);
  float slopeFade = 0.14 + 0.99 * exp(-depth * 0.0042);
  float roll = 0.91 + 0.09 * cos(uv.x * 0.014 + t * 0.76);
  float hash = salt(px / max(1.0, unit * 1.23), 6799u);
  float pixel = salt(px, 883u);
  float grain = 0.06 + 1.60 * pow(hash, 2.3) + 0.27 * pixel;
  float fleck = step(0.968, pixel) * spark;
  float highlight = (light * 0.72 + crest * 0.72 + slopeLight * 0.25) * (1.0 - 0.74 * occ);
  float blink = 0.89 + 0.11 * cos(t * 2.05 + hash * 81.0);
  float pulse = 0.5 + 0.5 * cos(t * 1.06 + 0.013 * uv.x - 0.011 * uv.y);
  vec3 hue = mix(pink, violet, 0.075 + 0.27 * (1.0 - light) + 0.13 * cos(0.011 * uv.x - 0.005 * uv.y));
  vec3 body;
  if (!scan) {
    float basin = 1.0 - smoothstep(-25.0, -2.0, z);
    float bounce = sat(dot(normalize(vec3(-gradient, 1.0)), vec3(0.56, 0.71, 0.43)));
    float reflectance = 0.086 + 0.79 * shade + 0.19 * crest;
    vec3 dust = mix(hue, mix(frost, vec3(1.0, 0.73, 0.97), 0.72), sat((highlight - 0.79) * 1.36));
    dust = mix(dust, cyan, cyanEdge * 0.83);
    body = dust * reflectance * roll * (0.14 + 0.93 * grain * blink) * slopeFade;
    body += (0.42 * fleck + 0.046) * highlight * frost;
    float veil = smoothstep(-18.0, -0.3, z) * (0.83 - 0.34 * occ);
    body += pink * (0.08 + 0.27 * grain + 0.07 * pulse * light) * slopeFade * veil;
    float fill = mix(0.34, 1.0, smoothstep(100.0, 148.0, length(uv)));
    float ambient = 0.066 + 0.029 * occ + basin * (0.032 + 0.205 * bounce);
    body += mix(pink, violet, 0.29 + 0.52 * basin) * ambient * fill * (0.26 + 0.85 * grain * blink) * (0.61 + 0.53 * slopeFade);
    body += frost * basin * (0.052 + 0.26 * fleck) * bounce * fill;
    if (lamp > 0.002) body += lamp * landingLight(px, q, uv, z, gradient, meridian, unit, grain, fleck);
    if (burst) body += impactWave(uv - drift - hit, shade, grain, hash, fleck);
  } else {
    vec2 texel = (uv + vec2(1200.0, 1024.0)) / vec2(1920.0, 2048.0);
    float low = textureLod(uRelief, texel, 2.7).r * 68.0 - 45.0;
    float v = plane.y + drift.y - low * 2.65 * uStudio.z;
    float stripe = fract(v / 16.0);
    float row = bell((stripe - 0.5) / 0.105);
    float points = bell((fract((uv.x + 0.1 * v) / 3.8) - 0.5) / 0.235);
    float contour = bell((fract(low * 0.16 + 0.48) - 0.5) / 0.088);
    float sweep = v - 660.0 + mod(t * 137.0 + 458.0, 1610.0);
    float band = bell(sweep / 89.0) + 0.73 * lens;
    float line = bell(sweep / 4.8) + 0.31 * bell((sweep - 20.0) / 3.0);
    float ink = sat(0.39 + 0.41 * sin(0.008 * uv.x - 0.005 * uv.y + t * 0.26) + 0.18 * light);
    vec3 base = mix(violet, pink, ink);
    vec3 beam = mix(cyan, vec3(0.81, 1.0, 1.0), sat(band * 0.28 + highlight * 0.26));
    float mapping = row * (0.28 + 0.94 * points) + contour * 0.51 * slopeLight;
    body = (0.27 + 0.56 * light) * base * (0.57 * grain + 0.64 * mapping) * slopeFade;
    body += mix(violet, cyan, 0.78) * shade * (mapping * 0.81 + grain * 0.185 * highlight);
    body += beam * band * (0.08 + shade * (mapping * 0.7 + grain * 0.28));
    body += beam * line * 0.75 * (0.36 + shade) + mix(cyan, pink, 0.3 + 0.28 * sin(0.12 * wake)) * echo * (0.45 + 0.67 * shade);
    body += mix(cyan, pink, hash) * fleck * (0.08 + 0.42 * highlight);
  }
  body += plume * vec3(1.0, 0.65, 1.0) * (0.18 + 0.69 * grain);
  body = mix(body, mix(violet, cyan, 0.82) * (0.27 + 0.53 * grain * blink + 0.21 * glint), 0.91 * exp(-depth * 0.077));
  body += (pink * 0.068 + violet * 0.04) * exp(-depth * 0.012);
  float peak = max(body.r, max(body.g, body.b));
  body /= 1.0 + 0.71 * max(0.0, peak - 0.88);
  float edgeFade = 1.0 - 0.34 * smoothstep(0.78, 1.19, length(px / res - vec2(0.38, 0.24)));
  return sky + (body * edgeFade + air) * uStudio.y;
}
`;

  const moonEjectGlsl = `
uniform bool uCorona;
uniform vec2 uAnchor;
uniform vec3 uImpact;

void eject(vec2 center, float radius) {
  vec2 res = uViewport.xy;
  float unit = sqrt(res.x * res.y / 1320000.0);
  vec2 pole = res * uAnchor - center;
  float angle = (aSeed.x - 0.5) * 0.92;
  float along = radius * sin(angle) / unit;
  float age = uImpact.z - 0.36 - 0.00086 * abs(along) - 0.17 * aSeed.w;
  if (age <= 0.0 || age > 3.16) {
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    return;
  }
  float front = 330.0 * (1.0 - exp(-age * 0.91));
  float ray = 0.5 + 0.5 * cos(61.0 * angle + 1.2 * sin(117.0 * angle));
  float extent = mix(0.22, 1.03, pow(aSeed.y, 0.56));
  float distance = front * (extent + 0.12 * ray * aSeed.w);
  if (aSeed.z > 0.94) distance *= 1.16 + 0.46 * aSeed.w;
  float theta = atan(pole.y, pole.x) + angle + age * (aSeed.w - 0.5) * 0.035;
  vec2 pos = center + vec2(cos(theta), sin(theta)) * (radius + distance * unit);
  gl_Position = vec4(pos / res * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
  float envelope = smoothstep(0.02, 0.31, age) * (1.0 - smoothstep(0.74, 3.16, age));
  vHue = mix(0.95, 0.36, aSeed.y);
  vAlpha = uViewport.w * envelope * (0.31 + 0.62 * aSeed.z) * (0.64 + 0.35 * ray);
  gl_PointSize = uViewport.z * (0.95 + 1.76 * aSeed.z + 0.63 * envelope);
}
`;

  const cloudVS = `#version 300 es
void main() {
  vec2 vertex = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(vertex * 2.0 - 1.0, 0.0, 1.0);
}`;

  const cloudFS = `#version 300 es
precision highp float;
precision highp int;
out vec4 fragColor;
uniform vec4 uViewport;
uniform vec4 uArc;
uniform float uTime;

uint hashU(uint x) {
  x = ((x >> 16u) ^ x) * 0x7feb352du;
  x = ((x >> 15u) ^ x) * 0x846ca68bu;
  return (x >> 16u) ^ x;
}
float hashF(uvec2 p, uint salt) {
  return float(hashU(p.x * 1664525u ^ p.y * 1013904223u ^ salt)) / 4294967296.0;
}
float bell(float x) { return exp(-x * x); }

${moonSurfaceGlsl}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uViewport.y - gl_FragCoord.y);
  if (uMoon) {
    fragColor = vec4(lunar(px) * uViewport.w, uViewport.w);
    return;
  }
  uvec2 cell = uvec2(floor(px * 0.5));
  vec2 cPos = vec2(cell) * 2.0 + 1.0;
  vec2 rel = cPos - uArc.xy;
  float scale = uArc.w;
  float theta = atan(rel.y, rel.x);
  float wave = (sin(theta * 32.0 - uTime * 0.95) * 3.8 + cos(theta * 64.0 + uTime * 0.55) * 1.6) * scale;
  float dist = uArc.z - length(rel) + wave;
  float sweepAngle = -2.42 + mod(uTime * 0.14, 1.35);
  float sweep = bell((theta - sweepAngle) / 0.16);

  vec3 colCyan = vec3(0.06, 0.88, 0.96);
  vec3 colPink = vec3(0.98, 0.28, 0.78);
  vec3 colViolet = vec3(0.58, 0.38, 0.96);
  vec3 colPlum = vec3(0.46, 0.08, 0.34);
  float vig = clamp(1.0 - pow(length(cPos - uViewport.xy * 0.52) / (1520.0 * scale), 3.0), 0.24, 1.0);
  vec3 outCol = vec3(0.0);
  float outAlpha = 0.0;

  if (dist >= 0.0) {
    float pCyan = exp(-dist / (16.0 * scale));
    float pPink = exp(-dist / (135.0 * scale)) * min(1.0, dist / (9.0 * scale)) * 0.90;
    float pPlum = exp(-dist / (620.0 * scale)) * min(1.0, dist / (26.0 * scale)) * 0.76;
    float pTotal = min(1.0, pCyan + pPink + pPlum);
    float h = hashF(cell, 539363090u);
    float flicker = 0.86 + 0.14 * sin(uTime * 2.2 + h * 40.0);
    if (dist < 4.5 * scale) {
      float rimBoost = 1.0 + 0.24 * sin(theta * 46.0 - uTime * 1.4) + sweep * 0.65;
      outCol = mix(colCyan, vec3(1.0), 0.35 + sweep * 0.45) * rimBoost;
      outAlpha = 0.96 * vig;
    } else if (pTotal > 0.004 && h < pTotal) {
      if (h < pCyan) {
        outCol = mix(colCyan, colViolet, 0.26 + sweep * 0.35);
        outAlpha = 0.92 * flicker * vig;
      } else if (h < pCyan + pPink) {
        outCol = mix(colPink, colViolet, hashF(cell, 982451653u) * 0.45);
        outCol += vec3(0.18, 0.12, 0.24) * sweep;
        outAlpha = 0.88 * flicker * vig;
      } else {
        outCol = colPlum;
        outAlpha = 0.78 * vig;
      }
    }
    float aura = exp(-dist / (165.0 * scale)) * 0.22;
    vec3 auraCol = mix(colPink, colCyan, exp(-dist / (42.0 * scale))) + vec3(0.22) * sweep * exp(-dist / (50.0 * scale));
    outCol = mix(auraCol, outCol, clamp(outAlpha, 0.0, 1.0));
    outAlpha = max(outAlpha, aura);
  } else {
    outCol = mix(colCyan, colViolet, 0.35) + vec3(0.25) * sweep;
    outAlpha = exp(dist / (48.0 * scale)) * 0.20;
  }

  float finalAlpha = clamp(outAlpha * uViewport.w, 0.0, 1.0);
  fragColor = vec4(outCol * finalAlpha, finalAlpha);
}`;

  const dustVS = `#version 300 es
in vec4 aSeed;
out float vAlpha;
out float vHue;
uniform vec4 uViewport;
uniform vec4 uArc;
uniform float uTime;
uniform float uMaxReach;

${moonEjectGlsl}

void main() {
  if (uCorona) {
    eject(uArc.xy, uArc.z);
    return;
  }
  float driftAngle = (aSeed.w - 0.5) * 0.025 * sin(uTime * 0.35 + aSeed.x * 18.0);
  float theta = mix(-2.85, -1.62, aSeed.x) + driftAngle;
  float radialBase = max((1.0 - pow(max(0.0001, aSeed.y), 0.3333)) * uMaxReach, 10.0 * uArc.w);
  float outwardDrift = mod(aSeed.w + uTime * (0.012 + aSeed.z * 0.018), 1.0);
  float hOut = radialBase * (0.35 + 0.65 * outwardDrift);
  if (aSeed.z > 0.90) hOut = uMaxReach * (0.3 + aSeed.y * 1.45);
  vec2 pos = uArc.xy + vec2(cos(theta), sin(theta)) * (uArc.z + hOut);
  gl_Position = vec4(pos.x / uViewport.x * 2.0 - 1.0, 1.0 - pos.y / uViewport.y * 2.0, 0.0, 1.0);

  float twinkle = 0.58 + 0.42 * sin(uTime * (1.4 + aSeed.z * 2.4) + aSeed.w * 42.0);
  float distFade = clamp(1.0 - hOut / (uMaxReach * 1.18), 0.10, 1.0);
  float sweepOffset = (theta - (-2.42 + mod(uTime * 0.14, 1.35))) / 0.18;
  float sweep = exp(-sweepOffset * sweepOffset);
  vAlpha = distFade * twinkle * (0.42 + aSeed.z * 0.58 + sweep * 0.45) * uViewport.w * 0.96;
  vHue = clamp(aSeed.z * 0.75 + sweep * 0.4, 0.0, 1.0);
  gl_PointSize = (1.05 + aSeed.z * 1.45 + sweep * 0.9) * uViewport.z;
}`;

  const dustFS = `#version 300 es
precision highp float;
in float vAlpha;
in float vHue;
out vec4 fragColor;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  float shape = 1.0 - smoothstep(0.08, 0.5, d);
  vec3 white = vec3(0.98, 0.98, 1.0);
  vec3 cyan = vec3(0.22, 0.90, 0.98);
  vec3 pink = vec3(0.98, 0.35, 0.82);
  vec3 col = vHue < 0.55 ? mix(white, cyan, vHue / 0.55) : mix(cyan, pink, (vHue - 0.55) / 0.45);
  float a = clamp(vAlpha * shape, 0.0, 1.0);
  fragColor = vec4(col * a, a);
}`;

  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: true });
  if (gl) {
    function compile(kind, src) {
      const sh = gl.createShader(kind);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (gl.getShaderParameter(sh, gl.COMPILE_STATUS)) return sh;
      console.error("Moon shader compile error:", gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    function link(vsSrc, fsSrc) {
      const vs = compile(gl.VERTEX_SHADER, vsSrc);
      const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
      if (!vs || !fs) return null;
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.detachShader(prog, vs);
      gl.detachShader(prog, fs);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (gl.getProgramParameter(prog, gl.LINK_STATUS)) return prog;
      gl.deleteProgram(prog);
      return null;
    }

    const cloud = link(cloudVS, cloudFS);
    const dust = link(dustVS, dustFS);
    if (cloud && dust) {
      const PARTICLE_COUNT = 28000;
      const seeds = new Float32Array(PARTICLE_COUNT * 4);
      const rnd = seededRandom(196020261);
      for (let i = 0; i < seeds.length; i++) seeds[i] = rnd();
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);
      const seedLoc = gl.getAttribLocation(dust, "aSeed");
      gl.enableVertexAttribArray(seedLoc);
      gl.vertexAttribPointer(seedLoc, 4, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);

      // 加载月面浮雕纹理 ./moon/relief.png
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([168]));

      const moon = new MoonController();
      const arc = new PrismArc();

      const surfaceImg = new Image();
      surfaceImg.src = "./moon/relief.png";
      surfaceImg.decode().then(() => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, surfaceImg);
        gl.generateMipmap(gl.TEXTURE_2D);
        moon.markReady();
      }).catch(() => {});

      const loc = (p, n) => gl.getUniformLocation(p, n);
      const uCloud = {
        viewport: loc(cloud, "uViewport"),
        arc: loc(cloud, "uArc"),
        time: loc(cloud, "uTime"),
        moon: loc(cloud, "uMoon"),
        running: loc(cloud, "uRunning"),
        mouse: loc(cloud, "uMouse"),
        shimmer: loc(cloud, "uShimmer"),
        probe: loc(cloud, "uProbe"),
        impact: loc(cloud, "uImpact"),
        studio: loc(cloud, "uStudio"),
        dyes: loc(cloud, "uDyes[0]"),
        anchor: loc(cloud, "uAnchor"),
        relief: loc(cloud, "uRelief"),
      };
      const uDust = {
        viewport: loc(dust, "uViewport"),
        arc: loc(dust, "uArc"),
        time: loc(dust, "uTime"),
        reach: loc(dust, "uMaxReach"),
        corona: loc(dust, "uCorona"),
        anchor: loc(dust, "uAnchor"),
        impact: loc(dust, "uImpact"),
      };

      let dpr = 1;
      let width = 1;
      let height = 1;
      let cssW = 1;
      let cssH = 1;

      function resizeGL() {
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        cssW = Math.max(1, window.innerWidth);
        cssH = Math.max(1, window.innerHeight);
        width = Math.max(1, Math.floor(cssW * dpr));
        height = Math.max(1, Math.floor(cssH * dpr));
        canvas.width = width;
        canvas.height = height;
        gl.viewport(0, 0, width, height);
        moon.resize(cssW, cssH, dpr);
      }

      window.addEventListener("resize", resizeGL);
      window.addEventListener("pointermove", (e) => moon.move(e.target, e.clientX, e.clientY, window.innerWidth, window.innerHeight));
      document.documentElement.addEventListener("pointerleave", () => moon.leave());
      document.addEventListener("pointerdown", (e) => {
        if (e.button === 0) moon.impact(e.target, e.clientX, e.clientY, window.innerWidth, window.innerHeight);
      });
      document.addEventListener("pointerup", (e) => { if (e.pointerType === "touch") moon.leave(); });
      document.addEventListener("pointercancel", () => moon.leave());
      const syncFocus = () => moon.setEditing(Boolean(document.activeElement?.closest(".composer-shell textarea")));
      document.addEventListener("focusin", syncFocus);
      document.addEventListener("focusout", syncFocus);

      const startTs = performance.now();

      function renderGL(now) {
        const theme = document.documentElement.getAttribute("data-theme") || "dark";
        const level = document.documentElement.getAttribute("data-particles") || "vivid";
        const shimmerOn = document.documentElement.getAttribute("data-shimmer") !== "off" && !(reducedMotion && reducedMotion.matches);
        const isLight = theme === "light";

        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        if (level === "off" || isLight) return;

        const isHero = viewMode === "hero";
        const moving = shimmerOn;
        moon.setRunning(runState === "running" || runState === "pause");
        const m = moon.step(moving);
        arc.update(width, height, isHero, m.mouseX, m.mouseY, m.ready);

        const baseInt = (level === "vivid" ? (isHero ? 1.0 : 0.86) : 0.45);
        const clock = m.time || ((now - startTs) * 0.001);

        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(cloud);
        gl.uniform4f(uCloud.arc, arc.x, arc.y, arc.radius, arc.scale);
        gl.uniform1f(uCloud.time, clock);
        gl.uniform4f(uCloud.viewport, width, height, dpr, baseInt);
        gl.uniform1i(uCloud.moon, m.ready ? 1 : 0);
        gl.uniform1i(uCloud.running, m.running ? 1 : 0);
        gl.uniform2f(uCloud.mouse, m.mouseX, m.mouseY);
        gl.uniform1f(uCloud.shimmer, shimmerOn ? 1.0 : 0.0);
        gl.uniform4f(uCloud.probe, m.probeX, m.probeY, m.proximity, m.focus);
        gl.uniform3f(uCloud.impact, m.hitX, m.hitY, m.hitElapsed);
        gl.uniform3f(uCloud.studio, 1960, 1.0 - 0.44 * m.focus, 1.0);
        gl.uniform3fv(uCloud.dyes, defaultPalette);
        gl.uniform2f(uCloud.anchor, m.anchorX, m.anchorY);
        gl.uniform1i(uCloud.relief, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        gl.blendFunc(gl.ONE, gl.ONE);
        gl.useProgram(dust);
        gl.uniform4f(uDust.arc, arc.x, arc.y, arc.radius, arc.scale);
        gl.uniform1f(uDust.time, clock);
        gl.uniform4f(uDust.viewport, width, height, dpr, baseInt);
        gl.uniform1f(uDust.reach, (isHero ? 920 : 1080) * arc.scale);
        gl.uniform1i(uDust.corona, 0);
        gl.drawArrays(gl.POINTS, 0, PARTICLE_COUNT);

        if (m.ready && !m.running && m.hitElapsed > 0.36 && m.hitElapsed < 4.15) {
          gl.uniform1i(uDust.corona, 1);
          gl.uniform2f(uDust.anchor, m.anchorX, m.anchorY);
          gl.uniform3f(uDust.impact, m.hitX, m.hitY, m.hitElapsed);
          gl.drawArrays(gl.POINTS, 0, PARTICLE_COUNT);
          gl.uniform1i(uDust.corona, 0);
        }
      }

      function tick(now) {
        renderGL(now);
        requestAnimationFrame(tick);
      }

      resizeGL();
      renderGL(performance.now());
      requestAnimationFrame(tick);

      window.OmpParticles = {
        backend: "webgl2-moon-28k",
        setMode(next) {
          viewMode = next === "hero" ? "hero" : "workbench";
          renderGL(performance.now());
        },
        setRunState(next) {
          runState = next || "idle";
        },
        redraw() {
          resizeGL();
          renderGL(performance.now());
        },
      };
      return;
    }
  }

  // 2D 兜底渲染（与浅色方案 E 一致）
  const ctx = canvas.getContext("2d");
  function renderFallback2D() {
    const w = Math.max(320, Math.floor(window.innerWidth * 0.5));
    const h = Math.max(240, Math.floor(window.innerHeight * 0.5));
    canvas.width = w;
    canvas.height = h;
    ctx.clearRect(0, 0, w, h);
    const isLight = (document.documentElement.getAttribute("data-theme") || "dark") === "light";
    if (isLight) return;
    const g = ctx.createRadialGradient(w * 0.85, h * 0.85, 10, w * 0.85, h * 0.85, w * 0.65);
    g.addColorStop(0, "rgba(147,98,244,0.22)");
    g.addColorStop(0.55, "rgba(0,219,228,0.08)");
    g.addColorStop(1, "rgba(7,7,8,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
  window.addEventListener("resize", renderFallback2D);
  renderFallback2D();
  window.OmpParticles = { backend: "2d-fallback", setMode() { renderFallback2D(); }, setRunState() {}, redraw: renderFallback2D };
})();
