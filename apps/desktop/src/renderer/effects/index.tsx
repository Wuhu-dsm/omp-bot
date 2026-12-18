/** 窗口级原生 Retina 高清 PixiJS v8 动态背景（4 套全窗全景双主题）与欢迎页流光 π 雕塑。 */
import { useEffect, useRef } from 'react';
import { DEFAULT_BACKGROUND_THEME } from '../../shared/desktop';
import { cn } from '../lib/cn';
import { useWorkbench } from '../store';
import '../../../../../prototypes/s1-prototype/pi-sculpture.js';
import { PIXI_HD_SCENE_FACTORIES, PixiHdStageHost, registerActivePixiHost } from './pixel-bg';

const INTERACTIVE_SELECTOR = [
  'button', 'a', 'select', 'textarea', 'input', '[role="button"]', '[role="dialog"]',
  '.composer-wrap', '.cp-wrap', '.cp-slot', '.cp-menu', '.wf-mode-pop', '.input-actions',
  '.new-session-controls', '.shared-warn-bar', '.overview-popover', '.overview',
  '.rv-drawer', '.sa-drawer', '.term-drawer', '.plan-drawer', '.pl-drawer', '.sa-workspace-drawer',
  '.playback-pill', '.pinned-card', '.card', '.turn-user', '.stream-user',
  '.thinking-box', '.tool-stream-card', '.assistant-prose', '.stream-prose', '.plan-doc-card', '.pl-stream-card',
  '.subagent-inline-group', '.pause-card-cool', '.artifact-card', '.ttsr-card', '.retry-live-card',
  '.goal-card', '.aborted-card', '.turn-diff-bar', '.settings-panel', '.search-panel',
].join(',');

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
  '[.welcome-centered_&]:w-[min(316px,72%,34vh)]',
);
const SCULPTURE_WORDMARK_CLASS = cn(
  'pi-sculpture-wordmark -mt-4 font-sans font-medium text-[16px] leading-[24px] tracking-[0.13em] lowercase opacity-92',
  'text-ink-secondary dark:text-ink [text-shadow:0_1px_10px_color-mix(in_srgb,var(--bg)_90%,transparent)]',
  '[.welcome-centered_&]:-mt-3 [.welcome-centered_&]:[text-shadow:0_1px_10px_rgb(0_0_0/55%)]',
  '[.welcome-centered_&]:light:[text-shadow:0_0_4px_rgb(255_255_255/92%),0_1px_8px_rgb(255_255_255/88%)]',
);

/** 仅允许在主舞台空白处响应指针互动，不抢占消息、卡片与输入控件操作。 */
function onBackdropBlank(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (!target.closest('.main-stage')) return false;
  return !target.closest(INTERACTIVE_SELECTOR);
}

/** 窗口级原生高清 PixiJS v8 动态背景：贯穿左栏、主舞台与右侧抽屉。 */
export function Backdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hostRef = useRef<PixiHdStageHost | null>(null);
  const active = useWorkbench(s => s.active !== undefined);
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
      setMode: mode => { host.setMode(mode); host.redraw(); },
      setRunState: next => { host.setRunState(next); host.redraw(); },
      setTheme: next => host.setTheme(next),
      setBackground: next => host.setScene(next),
      redraw: () => host.redraw(),
      impact: (nx, ny) => host.impact(nx, ny),
    };

    const onResize = () => host.resize();
    const onWake = () => { if (!document.hidden) host.resize(); };
    const onContextLost = (event: Event) => { event.preventDefault(); };
    const onContextRestored = () => { host.recover(true); };
    const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null;
    resizeObserver?.observe(document.documentElement);
    const onMove = (event: PointerEvent) => {
      const blank = onBackdropBlank(event.target);
      host.setPointer(event.clientX, event.clientY, blank);
    };
    const onLeave = () => host.clearPointer();
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || !onBackdropBlank(event.target)) return;
      host.setPointer(event.clientX, event.clientY, true);
      host.impact(event.clientX / Math.max(1, window.innerWidth), event.clientY / Math.max(1, window.innerHeight));
    };

    window.addEventListener('resize', onResize);
    window.addEventListener('focus', onWake);
    window.addEventListener('pageshow', onWake);
    document.addEventListener('visibilitychange', onWake);
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);
    document.addEventListener('pointermove', onMove);
    document.documentElement.addEventListener('pointerleave', onLeave);
    document.addEventListener('pointerdown', onDown);

    void host.start();
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('focus', onWake);
      window.removeEventListener('pageshow', onWake);
      document.removeEventListener('visibilitychange', onWake);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      document.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('pointerdown', onDown);
      registerActivePixiHost(null);
      host.dispose();
      hostRef.current = null;
      delete window.OmpParticles;
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.runState = state;
    document.documentElement.dataset.bg = background;
    const host = hostRef.current;
    if (!host) return;
    host.setMode(active ? 'ambient' : 'hero');
    host.setRunState(state);
    host.setTheme(theme);
    host.setScene(background);
    host.redraw();
  }, [active, background, state, theme]);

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
