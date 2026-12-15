/** 两种演示共用时钟，只负责调度，是否完成由各自的消息事件决定。 */
window.bindStreamReplay = (section, duration, restart, paint, autoplay = false) => {
  const replay = section.querySelector('.stream-replay');
  let elapsed = duration;
  let started;
  let timer;

  function action() {
    const [name, label] = timer ? ['pause', '暂停'] : elapsed < duration ? ['play', '继续播放'] : ['replay', '重新播放'];
    replay.innerHTML = window.reviewIcon(name, 14) + label;
    section.classList.toggle('is-playing', Boolean(timer));
  }
  function pause() {
    clearInterval(timer);
    timer = null;
    action();
  }
  function tick() {
    elapsed = Math.min(duration, performance.now() - started);
    if (elapsed === duration) pause();
    paint(elapsed);
  }
  function play() {
    if (elapsed === duration) {
      elapsed = 0;
      restart();
    }
    started = performance.now() - elapsed;
    timer = setInterval(tick, 32);
    action();
    paint(elapsed);
  }

  replay.onclick = () => timer ? pause() : play();
  if (autoplay) play();
  else paint(elapsed);
  return () => clearInterval(timer);
};
