/** 月面维持窗口级画布，π 雕塑仅随欢迎场景挂载。 */
import { useEffect, useRef } from 'react';
import { useWorkbench } from '../store';
import '../../../../../prototypes/s1-prototype/moon/shaders.js';
import '../../../../../prototypes/s1-prototype/pi-sculpture.js';

/** 保留原型的静态首帧和深色月面动效。 */
export function Moon() {
  const active = useWorkbench(s => s.active !== undefined);
  const theme = useWorkbench(s => s.prefs.theme);
  const state = useWorkbench(s => {
    const chat = s.chats.find(item => item.id === s.active);
    if (!chat) return 'idle';
    if (chat.blocked === 'unknown') return 'unknown';
    if (chat.requests.length) return 'pending';
    if (chat.paused || chat.blocked) return 'pause';
    return chat.running ? 'running' : 'idle';
  });

  useEffect(() => {
    document.documentElement.dataset.runState = state;
    let current = true;
    const apply = () => {
      if (!current) return;
      window.OmpParticles?.setMode(active ? 'ambient' : 'hero');
      window.OmpParticles?.setRunState(state);
      window.OmpParticles?.redraw();
    };
    if (window.OmpParticles) apply();
    else void import('../../../../../prototypes/s1-prototype/particles.js').then(apply);
    return () => { current = false; };
  }, [active, state, theme]);

  return <canvas id="particleCanvas" className="global-particle-canvas" aria-hidden="true" />;
}

/** 进入聊天后立即停止雕塑的渲染与交互。 */
export function Sculpture() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    window.OmpPiSculpture.mount(canvas.current!);
    return () => window.OmpPiSculpture.unmount();
  }, []);

  return <div className="pi-sculpture-stage">
    <canvas ref={canvas} id="piHeroCanvas" className="pi-hero-canvas" aria-label="omp-bot π 雕塑" />
    <div className="pi-sculpture-wordmark">omp-bot</div>
  </div>;
}
