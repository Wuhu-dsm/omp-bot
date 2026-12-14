import reliefUrl from "./relief.png";

/** 月面三维视差、探照灯与点击月冕状态，仅在深色欢迎页启用。 */
export interface MoonState {
  /** 地形图是否已解码上传。 */
  readonly ready: boolean;
  /** 本帧是否为存在运行中任务的测绘扫描态。 */
  readonly running: boolean;
  /** 统一调整后的月面时钟秒数。 */
  readonly time: number;
  /** 指针视差横坐标（0..1）。 */
  readonly mouseX: number;
  /** 指针视差纵坐标（0..1）。 */
  readonly mouseY: number;
  /** 探照灯目标横坐标（0..1）。 */
  readonly probeX: number;
  /** 探照灯目标纵坐标（0..1）。 */
  readonly probeY: number;
  /** 悬停靠近强度（0..1）。 */
  readonly proximity: number;
  /** 编辑框聚焦后的静默衰减（0..1）。 */
  readonly focus: number;
  /** 点击冲击落点横坐标（0..1）。 */
  readonly hitX: number;
  /** 点击冲击落点纵坐标（0..1）。 */
  readonly hitY: number;
  /** 距离最近一次点击爆发的经过秒数。 */
  readonly hitElapsed: number;
  /** 主环形山在月缘的切点横坐标（0..1）。 */
  readonly anchorX: number;
  /** 主环形山在月缘的切点纵坐标（0..1）。 */
  readonly anchorY: number;
}

const defaultPalette = new Float32Array([
  0x20 / 255,
  0xe6 / 255,
  1,
  0x93 / 255,
  0x62 / 255,
  1,
  1,
  0x48 / 255,
  0xbd / 255,
]);

/** 管理月面地形纹理生命周期、指针命中与交互物理衰减。 */
export class MoonController {
  #ready = false;
  #running = false;
  #time = 1.25;
  #lastTimestamp: number | undefined;
  #hitTime = -10;
  #hitX = 0.862;
  #hitY = 0.453;
  #anchorX = 0.862;
  #anchorY = 0.453;
  #cx = 0;
  #cy = 0;
  #radius = 0;
  #aiming = false;
  #editing = false;
  #proximity = 0;
  #focus = 0;
  #x = 0.86;
  #y = 0.45;
  #targetX = 0.86;
  #targetY = 0.45;
  #mouseX = 0.68;
  #mouseY = 0.55;
  #pointerX = 0.68;
  #pointerY = 0.55;

  /** 重新计算与渲染器一致的 CSS 像素月缘球心和主坑切点。 */
  resize(width: number, height: number, dpr: number) {
    const scale = Math.min(1.85, Math.max(0.55, Math.sqrt((width * height) / 2073600) * dpr)) / dpr;
    this.#cx = width * 1.18 + 740 * scale;
    this.#cy = height * 1.38 + 1060 * scale;
    this.#radius = Math.hypot(this.#cx - 0.58 * width, this.#cy - 0.68 * height);
    const tall = Math.min(1, Math.max(0, (1.4 - width / Math.max(1, height)) / 0.85));
    const dx = width * (0.862 - 0.193 * tall) - this.#cx;
    const dy = height * (0.453 + 0.343 * tall) - this.#cy;
    const k = Math.min(
      1,
      (this.#radius - 119 * Math.sqrt((width * height) / 1320000)) / Math.hypot(dx, dy),
    );
    this.#anchorX = (this.#cx + dx * k) / Math.max(1, width);
    this.#anchorY = (this.#cy + dy * k) / Math.max(1, height);
  }

  /** 判断事件是否落在舞台（欢迎页或对话页）的空白月面区域内。 */
  onSurface(target: EventTarget | null, clientX: number, clientY: number, margin = 0): boolean {
    if (!(target instanceof Element)) return false;
    if (!target.closest(".stage")) return false;
    if (
      target.closest(
        "button,a,select,textarea,input,.composer,.project-picker,.directory-warning,.work-cards,.overview,.detail-rail,.shared-dialog,.work-popover,.omp-chat-message,.omp-tool,.omp-chat-status,.omp-queue,.locked-card,.unknown-card",
      )
    ) {
      return false;
    }
    return Math.hypot(this.#cx - clientX, this.#cy - clientY) < this.#radius + margin;
  }

  /** 同步指针移动、离开与编辑框聚焦状态。 */
  move(
    target: EventTarget | null,
    clientX: number,
    clientY: number,
    width: number,
    height: number,
  ) {
    this.#pointerX = clientX / Math.max(1, width);
    this.#pointerY = clientY / Math.max(1, height);
    this.#aiming = this.onSurface(target, clientX, clientY, 28);
    if (this.#aiming) {
      this.#targetX = this.#pointerX;
      this.#targetY = this.#pointerY;
    }
  }

  /** 离开窗口或进入编辑时释放局部探照灯。 */
  leave() {
    this.#aiming = false;
  }

  /** 欢迎页输入框聚焦时柔化月面亮度并放慢流速。 */
  setEditing(editing: boolean) {
    this.#editing = editing;
    if (editing) this.#aiming = false;
  }

  /** 仅在欢迎页左键点击空白月面时触发月冕或扫描波。 */
  impact(
    target: EventTarget | null,
    clientX: number,
    clientY: number,
    width: number,
    height: number,
  ) {
    if (!this.onSurface(target, clientX, clientY)) return false;
    this.#targetX = clientX / Math.max(1, width);
    this.#targetY = clientY / Math.max(1, height);
    this.#aiming = true;
    this.#hitTime = this.#time;
    this.#hitX = this.#targetX;
    this.#hitY = this.#targetY;
    return true;
  }

  /** 切离欢迎页时重置一次性点击爆发和悬停探照。 */
  resetInteraction() {
    this.#aiming = false;
    this.#hitTime = -10;
    this.#lastTimestamp = undefined;
  }

  /** 更新是否处于任务运行态；切换态时清除上一材质的残留脉冲。 */
  setRunning(running: boolean) {
    if (this.#running === running) return;
    this.#running = running;
    this.#hitTime = -10;
  }

  /** 标记贴图就绪状态。 */
  markReady() {
    this.#ready = true;
  }

  /** 推进一帧月面时钟并返回最新只读快照。 */
  step(moving: boolean): MoonState {
    const now = performance.now();
    const dt =
      this.#lastTimestamp === undefined
        ? 0
        : Math.max(0, Math.min((now - this.#lastTimestamp) / 1000, 0.1));
    this.#lastTimestamp = moving ? now : undefined;
    if (moving) {
      const k = 1 - Math.exp(-dt * 8);
      this.#focus += (Number(this.#editing) - this.#focus) * k;
      this.#proximity += (Number(this.#aiming && !this.#editing) - this.#proximity) * k;
      this.#x += (this.#targetX - this.#x) * k;
      this.#y += (this.#targetY - this.#y) * k;
      this.#mouseX += (this.#pointerX - this.#mouseX) * 0.05;
      this.#mouseY += (this.#pointerY - this.#mouseY) * 0.05;
      this.#time += dt * (1 - 0.71 * this.#focus);
    } else {
      this.#mouseX = 0.68;
      this.#mouseY = 0.55;
      this.#focus = Number(this.#editing);
    }
    return {
      ready: this.#ready,
      running: this.#running,
      time: this.#time,
      mouseX: this.#mouseX,
      mouseY: this.#mouseY,
      probeX: this.#x,
      probeY: this.#y,
      proximity: this.#proximity,
      focus: this.#focus,
      hitX: this.#hitX,
      hitY: this.#hitY,
      hitElapsed: this.#time - this.#hitTime,
      anchorX: this.#anchorX,
      anchorY: this.#anchorY,
    };
  }
}

/** 绑定月面 relief.png 纹理并向两道着色器提供统一参数。 */
export function attachMoonResources(
  gl: WebGL2RenderingContext,
  cloud: WebGLProgram,
  dust: WebGLProgram,
  onReady: () => void,
) {
  let disposed = false;
  const tex = gl.createTexture();
  if (tex) {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.R8,
      1,
      1,
      0,
      gl.RED,
      gl.UNSIGNED_BYTE,
      new Uint8Array([168]),
    );

    const surface = new Image();
    surface.src = reliefUrl;
    void surface
      .decode()
      .then(() => {
        if (disposed) return;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, surface);
        gl.generateMipmap(gl.TEXTURE_2D);
        onReady();
      })
      .catch(() => {
        // 测试或无图像解码环境保持灰底回退，不影响基础粒子弧渲染。
      });
  }

  const loc = (program: WebGLProgram, name: string) => gl.getUniformLocation(program, name);
  const bg = {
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
  const pt = {
    corona: loc(dust, "uCorona"),
    anchor: loc(dust, "uAnchor"),
    impact: loc(dust, "uImpact"),
  };

  return {
    /** 绑定月面纹理时同步高亮切面；无论欢迎页还是对话页，只要纹理就绪即显示月面。 */
    feedCloud(active: boolean, moon: MoonState) {
      gl.uniform1i(bg.moon, active && moon.ready ? 1 : 0);
      gl.uniform1i(bg.running, moon.running ? 1 : 0);
      gl.uniform2f(bg.mouse, moon.mouseX, moon.mouseY);
      gl.uniform1f(bg.shimmer, 1);
      gl.uniform4f(bg.probe, moon.probeX, moon.probeY, moon.proximity, moon.focus);
      gl.uniform3f(bg.impact, moon.hitX, moon.hitY, moon.hitElapsed);
      gl.uniform3f(bg.studio, 1960, 1 - 0.44 * moon.focus, 1);
      gl.uniform3fv(bg.dyes, defaultPalette);
      gl.uniform2f(bg.anchor, moon.anchorX, moon.anchorY);
      gl.uniform1i(bg.relief, 0);
    },
    shouldDrawCorona(active: boolean, moon: MoonState) {
      return (
        active && moon.ready && !moon.running && moon.hitElapsed > 0.36 && moon.hitElapsed < 4.15
      );
    },
    feedCorona(enabled: boolean, moon: MoonState) {
      gl.uniform1i(pt.corona, enabled ? 1 : 0);
      if (enabled) {
        gl.uniform2f(pt.anchor, moon.anchorX, moon.anchorY);
        gl.uniform3f(pt.impact, moon.hitX, moon.hitY, moon.hitElapsed);
      }
    },
    dispose() {
      disposed = true;
      if (tex) gl.deleteTexture(tex);
    },
  };
}
