/** 窗口级 PixiJS v8 HD-2D 像素动态背景（支持 GTA 6 与任天堂三套双主题），响应全窗空白区互动与运行态。 */
import { useEffect, useRef } from 'react';
import { DEFAULT_BACKGROUND_THEME } from '../../shared/desktop';
import { useWorkbench } from '../store';
import { PIXEL_SCENE_FACTORIES, PixiPixelStageHost } from './pixel-bg';

const INTERACTIVE_SELECTOR = [
  'button', 'a', 'select', 'textarea', 'input', '[role="button"]', '[role="dialog"]',
  '.composer-wrap', '.cp-wrap', '.cp-slot', '.new-session-controls', '.shared-warn-bar',
  '.welcome-hero-card', '.welcome-chips', '.welcome-scene-pill',
  '.overview-popover', '.overview', '.rv-drawer', '.sa-drawer', '.term-drawer', '.plan-drawer',
  '.playback-pill', '.pinned-card', '.card', '.turn-user', '.stream-user',
  '.thinking-box', '.tool-stream-card', '.assistant-prose', '.stream-prose', '.plan-doc-card',
  '.subagent-inline-group', '.pause-card-cool', '.artifact-card', '.ttsr-card', '.retry-live-card',
  '.goal-card', '.aborted-card', '.turn-diff-bar', '.settings-panel', '.search-panel',
].join(',');

/** 仅允许在主舞台空白处响应指针互动，不抢占消息、卡片、欢迎控件与输入操作。 */
function onBackdropBlank(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (!target.closest('.main-stage')) return false;
  return !target.closest(INTERACTIVE_SELECTOR);
}

/** 窗口级 PixiJS v8 HD-2D 像素动态背景：自动联动深浅主题、偏好选定主题与会话运行态。 */
export function Backdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hostRef = useRef<PixiPixelStageHost | null>(null);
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
    const host = new PixiPixelStageHost(canvas, PIXEL_SCENE_FACTORIES, initialBg, initialPrefs.theme);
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

    void host.start();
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
    document.documentElement.dataset.bg = background;
    const host = hostRef.current;
    if (!host) return;
    host.setMode(active ? 'ambient' : 'hero');
    host.setRunState(state);
    host.setTheme(theme);
    host.setScene(background);
    host.redraw();
  }, [active, background, state, theme]);

  return <canvas ref={canvasRef} id="particleCanvas" className="global-particle-canvas pixel-bg-canvas" aria-hidden="true" />;
}
