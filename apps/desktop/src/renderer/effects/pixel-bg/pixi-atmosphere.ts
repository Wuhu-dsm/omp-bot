/** PixiJS v8 GPU 体积光晕与粒子大气层：为 4 套像素场景叠加硬件加速的泛光灯池、萤火/星尘与点击冲击波。 */
import { CanvasSource, Container, Sprite, Texture } from 'pixi.js';
import type { BackgroundTheme } from '../../../shared/desktop';

interface Mote {
  /** GPU 粒子精灵。 */ sprite: Sprite;
  /** 归一化 X（0..1）。 */ nx: number;
  /** 归一化 Y（0..1）。 */ ny: number;
  /** 水平漂移速度。 */ vx: number;
  /** 垂直漂移速度。 */ vy: number;
  /** 相位偏移。 */ phase: number;
  /** 基础尺寸。 */ size: number;
  /** 基础不透明度。 */ alpha: number;
}

interface Burst {
  /** 点击冲击光晕或火花精灵。 */ sprite: Sprite;
  /** 位置 X。 */ x: number;
  /** 位置 Y。 */ y: number;
  /** 速度 X。 */ vx: number;
  /** 速度 Y。 */ vy: number;
  /** 剩余生命（秒）。 */ life: number;
  /** 最大生命（秒）。 */ maxLife: number;
  /** 是否为扩散光环。 */ ring: boolean;
}

interface SceneGlowSpec {
  /** 归一化 X。 */ nx: number;
  /** 归一化 Y。 */ ny: number;
  /** 水平半径比例。 */ rx: number;
  /** 垂直半径比例。 */ ry: number;
  /** 深色着色。 */ darkTint: number;
  /** 浅色着色。 */ lightTint: number;
  /** 深色强度。 */ darkAlpha: number;
  /** 浅色强度。 */ lightAlpha: number;
  /** 呼吸频率。 */ speed: number;
}

const GLOW_SPECS: Record<BackgroundTheme, readonly SceneGlowSpec[]> = {
  vice: [
    { nx: 0.61, ny: 0.54, rx: 0.34, ry: 0.30, darkTint: 0xff6b9d, lightTint: 0xffd180, darkAlpha: 0.30, lightAlpha: 0.22, speed: 1.1 },
    { nx: 0.81, ny: 0.64, rx: 0.20, ry: 0.24, darkTint: 0x00f0ff, lightTint: 0x38e8ff, darkAlpha: 0.22, lightAlpha: 0.10, speed: 1.7 },
    { nx: 0.72, ny: 0.76, rx: 0.24, ry: 0.14, darkTint: 0xff2a85, lightTint: 0xff9ec4, darkAlpha: 0.20, lightAlpha: 0.08, speed: 2.2 },
  ],
  kingdom: [
    { nx: 0.76, ny: 0.22, rx: 0.24, ry: 0.24, darkTint: 0xffe480, lightTint: 0xfff0a8, darkAlpha: 0.26, lightAlpha: 0.28, speed: 1.0 },
    { nx: 0.64, ny: 0.68, rx: 0.26, ry: 0.18, darkTint: 0x60a5fa, lightTint: 0x93c5fd, darkAlpha: 0.16, lightAlpha: 0.10, speed: 1.4 },
  ],
  hyrule: [
    { nx: 0.64, ny: 0.44, rx: 0.10, ry: 0.48, darkTint: 0x38e8ff, lightTint: 0x5eead4, darkAlpha: 0.24, lightAlpha: 0.12, speed: 1.3 },
    { nx: 0.76, ny: 0.80, rx: 0.22, ry: 0.18, darkTint: 0xff8a2b, lightTint: 0xffb35c, darkAlpha: 0.34, lightAlpha: 0.18, speed: 4.8 },
    { nx: 0.77, ny: 0.18, rx: 0.20, ry: 0.20, darkTint: 0xdbeafe, lightTint: 0xfff5c0, darkAlpha: 0.22, lightAlpha: 0.20, speed: 0.9 },
  ],
  gameboy: [
    { nx: 0.74, ny: 0.42, rx: 0.30, ry: 0.28, darkTint: 0x4ade80, lightTint: 0xd9f99d, darkAlpha: 0.22, lightAlpha: 0.10, speed: 1.2 },
    { nx: 0.56, ny: 0.88, rx: 0.42, ry: 0.12, darkTint: 0x22c55e, lightTint: 0xbef264, darkAlpha: 0.16, lightAlpha: 0.06, speed: 2.0 },
  ],
};

const MOTE_PALETTES: Record<BackgroundTheme, { dark: readonly number[]; light: readonly number[] }> = {
  vice: { dark: [0xff5bb5, 0x00f0ff, 0xffc86b], light: [0xff7aa8, 0x22d3ee, 0xfbbf24] },
  kingdom: { dark: [0xffe066, 0x93c5fd, 0xffffff], light: [0xfacc15, 0x60a5fa, 0xffffff] },
  hyrule: { dark: [0x67e8f9, 0xfdba74, 0xa7f3d0], light: [0x38bdf8, 0xf59e0b, 0x4ade80] },
  gameboy: { dark: [0x86efac, 0x4ade80, 0xdcfce7], light: [0x4d7c0f, 0x3f6212, 0x65a30d] },
};

function createGlowTexture(): Texture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.28, 'rgba(255,255,255,0.58)');
  g.addColorStop(0.65, 'rgba(255,255,255,0.14)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new Texture({ source: new CanvasSource({ resource: c }) });
}

function createSparkTexture(): Texture {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 16;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(7, 2, 2, 12);
  ctx.fillRect(2, 7, 12, 2);
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.fillRect(6, 6, 4, 4);
  return new Texture({ source: new CanvasSource({ resource: c, scaleMode: 'nearest' }) });
}

/** 硬件加速的 GPU 大气光晕、萤火/星尘粒子与点击火花层。 */
export class PixiAtmosphereLayer {
  readonly container = new Container();
  private readonly glowTex = createGlowTexture();
  private readonly sparkTex = createSparkTexture();
  private readonly glows: Sprite[] = [];
  private readonly motes: Mote[] = [];
  private readonly bursts: Burst[] = [];
  private scene: BackgroundTheme;
  private theme: 'dark' | 'light';

  constructor(scene: BackgroundTheme, theme: 'dark' | 'light') {
    this.scene = scene;
    this.theme = theme;
    for (let i = 0; i < 3; i++) {
      const sprite = new Sprite(this.glowTex);
      sprite.anchor.set(0.5);
      sprite.blendMode = 'add';
      this.glows.push(sprite);
      this.container.addChild(sprite);
    }
    for (let i = 0; i < 42; i++) {
      const sprite = new Sprite(i % 3 === 0 ? this.sparkTex : this.glowTex);
      sprite.anchor.set(0.5);
      sprite.blendMode = 'add';
      const seed = (i + 1) * 19.37;
      const mote: Mote = {
        sprite,
        nx: (Math.sin(seed * 1.3) * 0.5 + 0.5),
        ny: (Math.cos(seed * 2.1) * 0.5 + 0.5),
        vx: (Math.sin(seed * 4.7) * 0.008),
        vy: -0.006 - (i % 5) * 0.0025,
        phase: seed,
        size: i % 3 === 0 ? 7 + (i % 4) * 2 : 10 + (i % 5) * 3,
        alpha: 0.25 + (i % 4) * 0.14,
      };
      this.motes.push(mote);
      this.container.addChild(sprite);
    }
    this.recolor();
  }

  /** 切换场景或深浅主题时刷新光池与粒子配色。 */
  setStyle(scene: BackgroundTheme, theme: 'dark' | 'light'): void {
    if (this.scene === scene && this.theme === theme) return;
    this.scene = scene;
    this.theme = theme;
    this.recolor();
  }

  private recolor(): void {
    const palette = MOTE_PALETTES[this.scene][this.theme];
    const light = this.theme === 'light';
    const blend = light && this.scene === 'gameboy' ? 'normal' : 'add';
    for (let i = 0; i < this.motes.length; i++) {
      const s = this.motes[i].sprite;
      s.tint = palette[i % palette.length];
      s.blendMode = blend;
    }
  }

  /** 在点击归一化坐标处生成 GPU 光晕脉冲与像素火花。 */
  burst(nx: number, ny: number, width: number, height: number): void {
    const palette = MOTE_PALETTES[this.scene][this.theme];
    const cx = nx * width;
    const cy = ny * height;
    const ring = new Sprite(this.glowTex);
    ring.anchor.set(0.5);
    ring.tint = palette[0];
    ring.blendMode = this.theme === 'light' && this.scene === 'gameboy' ? 'normal' : 'add';
    this.container.addChild(ring);
    this.bursts.push({ sprite: ring, x: cx, y: cy, vx: 0, vy: 0, life: 0.55, maxLife: 0.55, ring: true });

    for (let i = 0; i < 10; i++) {
      const ang = (Math.PI * 2 * i) / 10 + (i % 2) * 0.2;
      const spd = 45 + (i % 4) * 28;
      const spark = new Sprite(this.sparkTex);
      spark.anchor.set(0.5);
      spark.tint = palette[i % palette.length];
      spark.blendMode = ring.blendMode;
      this.container.addChild(spark);
      this.bursts.push({
        sprite: spark, x: cx, y: cy,
        vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 20,
        life: 0.65, maxLife: 0.65, ring: false,
      });
    }
  }

  /** 更新每帧光池呼吸、粒子漂浮与点击火花。 */
  update(dt: number, elapsed: number, width: number, height: number, ambient: boolean, px: number, py: number): void {
    const specs = GLOW_SPECS[this.scene];
    const light = this.theme === 'light';
    const dim = ambient ? 0.68 : 1;

    for (let i = 0; i < this.glows.length; i++) {
      const sprite = this.glows[i];
      const spec = specs[i];
      if (!spec) { sprite.visible = false; continue; }
      sprite.visible = true;
      const pulse = 0.86 + Math.sin(elapsed * spec.speed + i * 1.9) * 0.14;
      sprite.x = width * spec.nx;
      sprite.y = height * spec.ny;
      sprite.width = width * spec.rx * 2 * pulse;
      sprite.height = height * spec.ry * 2 * pulse;
      sprite.tint = light ? spec.lightTint : spec.darkTint;
      sprite.alpha = (light ? spec.lightAlpha : spec.darkAlpha) * pulse * dim;
      sprite.blendMode = light && this.scene === 'gameboy' ? 'normal' : 'add';
    }

    const moteScale = light ? 0.52 : 1;
    for (const m of this.motes) {
      const sway = Math.sin(elapsed * 0.9 + m.phase) * 0.012;
      m.nx = (m.nx + (m.vx + sway) * dt + 1) % 1;
      m.ny = (m.ny + m.vy * dt + 1) % 1;
      const dx = m.nx - px;
      const dy = m.ny - py;
      const d2 = dx * dx + dy * dy;
      if (d2 < 0.025 && d2 > 0.0001) {
        m.nx += dx * dt * 0.35;
        m.ny += dy * dt * 0.35;
      }
      const twinkle = 0.52 + 0.48 * Math.sin(elapsed * 2.4 + m.phase);
      m.sprite.x = m.nx * width;
      m.sprite.y = m.ny * height;
      m.sprite.width = m.size * (0.85 + twinkle * 0.3);
      m.sprite.height = m.sprite.width;
      m.sprite.alpha = m.alpha * twinkle * moteScale * dim;
    }

    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.life -= dt;
      if (b.life <= 0) {
        b.sprite.destroy();
        this.bursts.splice(i, 1);
        continue;
      }
      const k = 1 - b.life / b.maxLife;
      if (b.ring) {
        b.sprite.x = b.x;
        b.sprite.y = b.y;
        const size = 28 + k * 170;
        b.sprite.width = size;
        b.sprite.height = size;
        b.sprite.alpha = (1 - k) * (light ? 0.30 : 0.55);
      } else {
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.vy += 85 * dt;
        b.sprite.x = b.x;
        b.sprite.y = b.y;
        b.sprite.width = 9 * (1 - k * 0.45);
        b.sprite.height = b.sprite.width;
        b.sprite.alpha = (1 - k) * (light ? 0.55 : 0.9);
      }
    }
  }

  /** 释放 GPU 纹理与精灵资源。 */
  dispose(): void {
    for (const b of this.bursts) b.sprite.destroy();
    this.bursts.length = 0;
    this.container.destroy({ children: true });
    this.glowTex.destroy(true);
    this.sparkTex.destroy(true);
  }
}
