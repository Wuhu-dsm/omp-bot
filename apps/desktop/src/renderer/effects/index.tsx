/** 窗口级原生 Retina 高清 PixiJS v8 动态背景（4 套全窗全景双主题）与欢迎页流光 π 雕塑。 */
import { useEffect, useRef } from 'react';
import { DEFAULT_BACKGROUND_THEME } from '../../shared/desktop';
import { cn } from '../lib/cn';
import { useWorkbench } from '../store';
import '../../../../../prototypes/s1-prototype/pi-sculpture.js';
import { PIXI_HD_SCENE_FACTORIES, PixiHdStageHost, registerActivePixiHost } from './pixel-bg';

import { listenLandscape } from './landscape-input';
import { observeLandscape } from './landscape-layout';

const BACKDROP_CANVAS_CLASS = cn(
  'global-particle-canvas pixel-bg-canvas',
  'fixed inset-0 w-screen h-screen pointer-events-none z-0',
  '[transition:opacity_0.35s_ease]',
  '[html[data-particles="subtle"]_&:not([data-live])]:opacity-45',
  '[html[data-particles="off"]_&]:invisible',
  '[html:not([data-particles="off"])_&]:visible [html:not([data-particles="off"])_&]:bg-none',
);

const SCULPTURE_STAGE_CLASS = cn(
  'pi-sculpture-stage flex flex-col items-center justify-center w-full max-w-full my-auto py-4 select-none',
  '[.welcome-centered_&]:m-0 [.welcome-centered_&]:py-0',
);
const SCULPTURE_CANVAS_CLASS = cn(
  'pi-hero-canvas block w-[min(510px,100%,63vh)] h-auto aspect-[540/264]',
  '[.welcome-centered_&]:w-[min(448px,86%,48vh)]',
);
const SCULPTURE_WORDMARK_CLASS = cn(
  'pi-sculpture-wordmark -mt-3 font-sans font-semibold text-[22px] leading-[30px] tracking-[0.32em] uppercase',
  'bg-clip-text text-transparent [background-image:var(--prism-grad-h)]',
  '[filter:drop-shadow(0_1px_10px_rgb(0_0_0/28%))]',
  '[.welcome-centered_&]:-mt-2',
  '[html[data-bg=gameboy][data-theme=light]_&]:[background-image:none] [html[data-bg=gameboy][data-theme=light]_&]:text-[#f2f5c8]',
  '[html[data-bg=gameboy][data-theme=light]_&]:[text-shadow:0_1px_2px_#122718,0_0_6px_#122718]',
);

/** 画布不接管 DOM 输入；同一场景在欢迎、阅读和探索之间保留状态。 */
export function Backdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hostRef = useRef<PixiHdStageHost | null>(null);
  const active = useWorkbench(s => s.active !== undefined);
  const exploring = useWorkbench(s => s.modal === 'explore');
  const foreground = useWorkbench(s => s.foreground);
  const theme = useWorkbench(s => s.prefs.theme);
  const background = useWorkbench(s => s.prefs.background ?? DEFAULT_BACKGROUND_THEME);
  const state = useWorkbench(s => {
    const chat = s.chats.find(item => item.id === s.active);
    if (!chat) return 'idle';
    if (chat.blocked === 'unknown') return 'unknown';
    if (chat.requests.length) return 'pending';
    if (chat.paused || chat.blocked) return 'pause';
    return chat.running ? 'running' : 'idle';
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const initialPrefs = useWorkbench.getState().prefs;
    const initialBg = initialPrefs.background ?? DEFAULT_BACKGROUND_THEME;
    const host = new PixiHdStageHost(canvas, PIXI_HD_SCENE_FACTORIES, initialBg, initialPrefs.theme);
    hostRef.current = host;
    registerActivePixiHost(host);

    window.OmpParticles = {
      get backend() { return host.backend; },
      metrics: since => host.metrics(since),
    };
    const stopObserving = observeLandscape(host);
    const stopListening = listenLandscape(host);
    void host.start();
    return () => {
      stopListening();
      stopObserving();
      registerActivePixiHost(null);
      host.dispose();
      hostRef.current = null;
      delete window.OmpParticles;
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.runState = state;
    hostRef.current?.sync(background, theme, active, state, exploring, foreground);
  }, [active, background, state, theme, exploring, foreground]);

  return <canvas ref={canvasRef} id="particleCanvas" className={BACKDROP_CANVAS_CLASS} aria-hidden="true" />;
}

/** 欢迎页流光 π 雕塑：进入会话后立即卸载以零开销释放画布。 */
export function Sculpture() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    window.OmpPiSculpture.mount(canvas.current!);
    return () => window.OmpPiSculpture.unmount();
  }, []);
  return <div className={SCULPTURE_STAGE_CLASS}>
    <canvas ref={canvas} id="piHeroCanvas" className={SCULPTURE_CANVAS_CLASS} aria-label="omp-bot π 雕塑" />
    <div className={SCULPTURE_WORDMARK_CLASS}>omp-bot</div>
  </div>;
}
