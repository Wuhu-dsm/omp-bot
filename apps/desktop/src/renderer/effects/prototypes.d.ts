/** 欢迎页 π 雕塑原型脚本声明与全局背景控制器接口。 */
import type { BackgroundTheme } from '../../shared/desktop';

declare module '*/s1-prototype/pi-sculpture.js';

declare global {
  interface Window {
    /** 低开销 2D 像素背景控制器，供诊断和离屏验收读取状态。 */
    OmpParticles?: {
      /** 当前像素引擎后端标识（例如 pixel-2d-vice）。 */
      readonly backend: string;
      /** 切换欢迎页与对话流环境模式。 */
      setMode(mode: 'hero' | 'ambient'): void;
      /** 同步当前会话运行态。 */
      setRunState(state: string): void;
      /** 同步深浅色主题。 */
      setTheme(theme: 'dark' | 'light'): void;
      /** 切换当前动态背景主题。 */
      setBackground(background: BackgroundTheme): void;
      /** 请求下一帧绘制。 */
      redraw(): void;
      /** 在归一化坐标触发背景互动特效。 */
      impact(nx?: number, ny?: number): void;
    };
    /** π 雕塑仅在欢迎页挂载。 */
    OmpPiSculpture: {
      /** 启动雕塑动画并绑定画布交互。 */
      mount(canvas: HTMLCanvasElement): void;
      /** 释放动画帧和画布交互。 */
      unmount(): void;
    };
  }
}
