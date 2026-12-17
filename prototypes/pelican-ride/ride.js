/** 骑行时钟只累计可见且播放中的时间；车铃使用独立的短时动画。 */
window.addEventListener('load', () => {
  const page = document.documentElement;
  const scene = new CoastScene(document.querySelector('canvas'), document.querySelector('.dock'));
  const play = document.querySelector('#play');
  const sound = document.querySelector('#sound');
  const fullscreen = document.querySelector('#fullscreen');
  const speeds = document.querySelectorAll('[data-speed]');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const audio = new RideSound();
  let playing = !motion.matches;
  let rate = Number(document.querySelector('[aria-pressed="true"]').dataset.speed);
  let time = 0;
  let previous = null;
  let frame = 0;
  let bellAt = -Infinity;

  function schedule() {
    if (!frame && !document.hidden) frame = requestAnimationFrame(paint);
  }

  function paint(now) {
    frame = 0;
    if (playing && previous !== null) time += (now - previous) * rate / 1000;
    previous = playing ? now : null;
    const ring = Math.min(1, Math.max(0, (now - bellAt) / 660));
    scene.draw(time, ring);
    if (playing || ring < 1) schedule();
  }

  function label(button, active, title) {
    button.classList.toggle('active', active);
    button.title = title;
    button.setAttribute('aria-label', title);
  }

  function setPlaying(value) {
    playing = value;
    previous = null;
    label(play, !playing, playing ? '暂停骑行' : '继续骑行');
    schedule();
  }

  function resize() {
    scene.resize();
    schedule();
  }

  play.addEventListener('click', () => setPlaying(!playing));
  motion.addEventListener('change', () => { if (motion.matches) setPlaying(false); });
  document.addEventListener('keydown', event => {
    if (event.code !== 'Space' || event.target.closest('button')) return;
    event.preventDefault();
    if (!event.repeat) setPlaying(!playing);
  });
  for (const button of speeds) {
    button.addEventListener('click', () => {
      rate = Number(button.dataset.speed);
      for (const item of speeds) item.setAttribute('aria-pressed', String(item === button));
    });
  }
  sound.addEventListener('click', () => {
    const on = audio.toggleSea();
    label(sound, on, on ? '关闭海浪声' : '打开海浪声');
  });
  document.querySelector('#bell').addEventListener('click', () => {
    bellAt = performance.now();
    schedule();
    audio.ring();
  });

  fullscreen.hidden = !document.fullscreenEnabled;
  fullscreen.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await page.requestFullscreen();
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      const notice = document.querySelector('output');
      notice.textContent = '浏览器未允许切换全屏';
      notice.hidden = false;
      setTimeout(() => { notice.hidden = true; }, 2500);
    }
  });
  document.addEventListener('fullscreenchange', () => {
    const active = Boolean(document.fullscreenElement);
    label(fullscreen, active, active ? '退出全屏' : '进入全屏');
  });
  document.addEventListener('visibilitychange', () => {
    previous = null;
    if (document.hidden) {
      cancelAnimationFrame(frame);
      frame = 0;
      audio.context?.suspend();
    } else {
      audio.context?.resume();
      schedule();
    }
  });
  window.addEventListener('resize', resize);
  resize();
  setPlaying(playing);
});
