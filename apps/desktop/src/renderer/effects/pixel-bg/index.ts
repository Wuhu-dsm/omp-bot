/** 桌面端原生 Retina 高清 PixiJS v8 场景注册表与设置卡片缩略图桥接。 */
import type { BackgroundTheme } from '../../../shared/desktop';
import { PixiHdStageHost, type HdSceneFactory } from './pixi-stage';
import { createGameboyHdScene } from './scene-gameboy-hd';
import { createHyruleHdScene } from './scene-hyrule-hd';
import { createKingdomHdScene } from './scene-kingdom-hd';
import { createViceHdScene } from './scene-vice-hd';

export { BACKGROUND_THEMES, type BackgroundThemeInfo } from './types';
export { PixiHdStageHost } from './pixi-stage';

/** 已注册的全部正式桌面端原生高清 PixiJS v8 场景工厂。 */
export const PIXI_HD_SCENE_FACTORIES: Record<BackgroundTheme, HdSceneFactory> = {
  vice: createViceHdScene,
  kingdom: createKingdomHdScene,
  hyrule: createHyruleHdScene,
  gameboy: createGameboyHdScene,
};

let activeHost: PixiHdStageHost | null = null;

/** 绑定当前窗口唯一的 PixiJS v8 宿主实例，供设置卡片复用 GPU 提取高清缩略图。 */
export function registerActivePixiHost(host: PixiHdStageHost | null): void {
  activeHost = host;
}

/**
 * 为设置面板预览卡片渲染与桌面主舞台完全一致的高清缩略图（零额外 WebGL 上下文）。
 */
export function renderBackgroundPreview(
  canvas: HTMLCanvasElement,
  themeId: BackgroundTheme,
  theme: 'dark' | 'light',
): void {
  if (activeHost?.renderPreview(canvas, themeId, theme)) return;
  // 若恰逢首帧异步初始化瞬间打开设置，延后一帧重试提取。
  window.requestAnimationFrame(() => {
    activeHost?.renderPreview(canvas, themeId, theme);
  });
}
