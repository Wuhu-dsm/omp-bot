/** 窗口级低开销 2D 像素动态背景（支持 GTA 6 与任天堂三套双主题），π 雕塑仅随欢迎场景挂载。 */
import { useEffect, useRef } from 'react';
import { DEFAULT_BACKGROUND_THEME } from '../../shared/desktop';
import { cn } from '../lib/cn';
import { useWorkbench } from '../store';
import '../../../../../prototypes/s1-prototype/pi-sculpture.js';
import { PIXEL_SCENE_FACTORIES, PixelStageHost } from './pixel-bg';

const INTERACTIVE_SELECTOR = [
  'button', 'a', 'select', 'textarea', 'input', '[role="button"]', '[role="dialog"]',
  '.composer-wrap', '.cp-wrap', '.cp-slot', '.new-session-controls', '.shared-warn-bar',
  '.overview-popover', '.playback-pill', '.pinned-card', '.card', '.turn-user', '.stream-user',
  '.thinking-box', '.tool-stream-card', '.assistant-prose', '.stream-prose', '.plan-doc-card',
  '.subagent-inline-group', '.pause-card-cool', '.artifact-card', '.ttsr-card', '.retry-live-card',
  '.goal-card', '.aborted-card', '.turn-diff-bar', '.settings-panel', '.search-panel',
].join(',');

const BACKDROP_CANVAS_CLASS = cn(
  'global-particle-canvas pixel-bg-canvas',
  'fixed inset-0 w-screen h-screen pointer-events-none z-0',
  '[image-rendering:pixelated] [transition:opacity_0.35s_ease]',
  '[html[data-particles="subtle"]_&:not([data-live])]:opacity-45',
  '[html[data-particles="off"]_&]:invisible',
  '[html:not([data-particles="off"])_&]:visible [html:not([data-particles="off"])_&]:bg-none [html:not([data-particles="off"])_&]:[image-rendering:crisp-edges]',
);

const SCULPTURE_STAGE_CLASS = 'pi-sculpture-stage flex flex-col items-center justify-center w-full max-w-full my-auto py-4 select-none';
const SCULPTURE_CANVAS_CLASS = 'pi-hero-canvas block w-[min(510px,100%,63vh)] h-auto aspect-[540/264]';
const SCULPTURE_WORDMARK_CLASS = cn(
  'pi-sculpture-wordmark -mt-4 font-sans font-medium text-[16px] leading-[24px] tracking-[0.13em] lowercase opacity-92',
  'text-ink-secondary dark:text-ink [text-shadow:0_1px_10px_color-mix(in_srgb,var(--bg)_90%,transparent)]',
);

/** 仅允许在主舞台空白处响应指针互动，不抢占消息、卡片与输入控件操作。 */
function onBackdropBlank(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (!target.closest('.main-stage')) return false;
  return !target.closest(INTERACTIVE_SELECTOR);
}

/** 窗口级 2D 像素动态背景：自动联动深浅主题、偏好选定主题与会话运行态。 */
export function Backdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hostRef = useRef<PixelStageHost | null>(null);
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
    const host = new PixelStageHost(canvas, PIXEL_SCENE_FACTORIES, initialPrefs.background ?? DEFAULT_BACKGROUND_THEME);
    host.theme = initialPrefs.theme;
    hostRef.current = host;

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
    const onVisibility = () => host.redraw();
    const onMove = (event: PointerEvent) => {
      const blank = onBackdropBlank(event.target);
      host.setPointer(event.clientX, event.clientY, blank);
    };
    const onLeave = () => {
      host.pointer.active = false;
      host.setPointerDown(false);
    };
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || !onBackdropBlank(event.target)) return;
      host.setPointer(event.clientX, event.clientY, true);
      host.setPointerDown(true);
      host.impact(event.clientX / Math.max(1, window.innerWidth), event.clientY / Math.max(1, window.innerHeight));
    };
    const onUp = () => host.setPointerDown(false);

    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('pointermove', onMove);
    document.documentElement.addEventListener('pointerleave', onLeave);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onUp);

    host.start();
    return () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onUp);
      host.dispose();
      hostRef.current = null;
      delete window.OmpParticles;
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.runState = state;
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

/** 进入聊天后立即停止雕塑的渲染与交互。 */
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
