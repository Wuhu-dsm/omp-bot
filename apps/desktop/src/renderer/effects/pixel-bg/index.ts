/** 桌面端像素背景场景注册表与设置卡片静态缩略预览渲染器。 */
import type { BackgroundTheme } from '../../../shared/desktop';
import { createGameboyScene } from './scene-gameboy';
import { createHyruleScene } from './scene-hyrule';
import { createKingdomScene } from './scene-kingdom';
import { createViceScene } from './scene-vice';
import type { PixelRenderState, PixelScene } from './types';

export { BACKGROUND_THEMES, type BackgroundThemeInfo, type PixelScene } from './types';
export { PixelStageHost } from './core';
export { PixiPixelStageHost } from './pixi-stage';

/** 已注册的全部正式桌面端像素背景工厂。 */
export const PIXEL_SCENE_FACTORIES: Record<BackgroundTheme, () => PixelScene> = {
  vice: createViceScene,
  kingdom: createKingdomScene,
  hyrule: createHyruleScene,
  gameboy: createGameboyScene,
};

/**
 * 为设置面板预览卡片一次性绘制某主题的真实像素缩略图（随深浅主题实时重绘，零外部图资产）。
 */
export function renderBackgroundPreview(
  canvas: HTMLCanvasElement,
  themeId: BackgroundTheme,
  theme: 'dark' | 'light',
): void {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return;
  const bw = 240;
  const bh = 136;
  canvas.width = bw;
  canvas.height = bh;
  ctx.imageSmoothingEnabled = false;

  const scene = PIXEL_SCENE_FACTORIES[themeId]();
  const state: PixelRenderState = {
    w: bw,
    h: bh,
    time: 1.8,
    mode: 'hero',
    runState: 'idle',
    theme,
    isLight: theme === 'light',
    bloom: 1.0,
    pointer: { nx: 0.66, ny: 0.44, sx: 0.66, sy: 0.44, x: bw * 0.66, y: bh * 0.44, active: false, down: false },
    pixelSize: 2,
  };

  scene.resize(bw, bh, state);
  // 推进数帧让海鸥、跑车、云朵、小冒险家和萤火虫落位到最具代表性的构图瞬间
  for (let i = 0; i < 12; i++) {
    state.time += 0.05;
    scene.update(0.05, state);
  }
  scene.render(ctx, state);
}
