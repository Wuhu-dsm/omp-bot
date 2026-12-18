/** 注册桌面端四景；探索按钮与指针共用当前窗口的舞台。 */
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

/** 绑定当前窗口唯一的舞台。 */
export function registerActivePixiHost(host: PixiHdStageHost | null): void {
  activeHost = host;
}

/** 仅在全景模态内接受键盘与辅助技术动作。 */
export function activateLandscape(target: string): void {
  activeHost?.activate(target);
}
