/** 由 Vite 按原型源文件打包的浏览器脚本。 */
declare module '*/s1-prototype/particles.js';
declare module '*/s1-prototype/pi-sculpture.js';
declare module '*/s1-prototype/moon/shaders.js';

interface Window {
  /** 月面由窗口终身持有，场景变化只调整渲染模式。 */
  OmpParticles?: {
    /** 切换欢迎页和背景绘制。 */
    setMode(mode: 'hero' | 'ambient'): void;
    /** 同步当前会话的渲染状态。 */
    setRunState(state: string): void;
    /** 状态变更后请求一帧。 */
    redraw(): void;
  };
  /** π 雕塑仅在欢迎页挂载。 */
  OmpPiSculpture: {
    /** 启动雕塑动画并绑定画布交互。 */
    mount(canvas: HTMLCanvasElement): void;
    /** 释放动画帧和画布交互。 */
    unmount(): void;
  };
}
