/** 桌面端动态背景桥接全局类型声明（旧月面与旧粒子 π 雕塑均已移除）。 */
import type { BackgroundTheme } from '../../shared/desktop';

declare global {
  interface Window {
    /** 桌面端 PixiJS v8 HD-2D 像素动态背景控制句柄（供调试与 E2E 校验使用）。 */
    OmpParticles?: {
      /** 当前生效的渲染后端标识（如 `pixi-v8-vice`）。 */
      readonly backend: string;
      /** 切换舞台模式（欢迎页主角态或会话阅读环境态）。 */
      setMode(mode: 'hero' | 'ambient'): void;
      /** 切换会话运行态驱动粒子与彩蛋反馈。 */
      setRunState(state: string): void;
      /** 切换深浅视觉模式并即时重建图层。 */
      setTheme(theme: 'dark' | 'light'): void;
      /** 切换当前像素动态背景主题。 */
      setBackground(theme: BackgroundTheme): void;
      /** 立即重绘当前帧。 */
      redraw(): void;
      /** 触发指定归一化坐标处的交互爆发彩蛋与 GPU 粒子冲击波。 */
      impact(nx: number, ny: number): void;
    };
  }
}
