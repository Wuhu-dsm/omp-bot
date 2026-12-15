/** 每个 Bash 调用独享一份输出。首开历史时一次写入，执行中沿用同一个终端增量写入。 */
window.bindBashOutput = row => {
  const { action, icon } = window.toolSurface;
  const output = row.querySelector('.tool-output');
  const wrap = output.parentElement;
  const copy = wrap.querySelector('[data-copy=output]');
  const elapsed = row.querySelector('time');
  elapsed.insertAdjacentHTML('afterend', '<button type="button" class="term-replay" hidden></button>');
  wrap.insertAdjacentHTML('beforeend', action('回到输出底部', 'arrow-down', 'hidden'));
  const replay = row.querySelector('.term-replay');
  const down = wrap.lastElementChild;
  down.classList.add('term-down');
  let buffer;
  let raw = '';
  let finished = false;
  let visible = false;
  let revealPending = false;
  let painted = false;
  let follow = true;
  let live = false;
  let timer;
  const chunks = [];

  function scroll() {
    follow = output.scrollHeight - output.scrollTop - output.clientHeight < 3;
    down.hidden = follow;
    wrap.toggleAttribute('data-more', !follow);
  }
  output.onscroll = scroll;
  down.onclick = () => {
    output.scrollTop = output.scrollHeight;
    output.focus({ preventScroll: true });
    scroll();
  };

  // 手动展开静态记录时仅滚动必要的距离。自动执行时继续由整轮的跟随逻辑管理。
  function reveal() {
    revealPending = !painted && Boolean(raw);
    if (revealPending || !finished) return;
    const step = row.querySelector('.tool-slide');
    Promise.allSettled(step.getAnimations().map(animation => animation.finished)).then(() => {
      if (!row.isConnected || row.inert || step.inert) return;
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      row.scrollIntoView({ block: 'nearest', behavior: reduced ? 'instant' : 'smooth' });
    });
  }
  function release() {
    buffer?.dispose();
    buffer = null;
  }
  function paint(hasText, drained) {
    painted = drained;
    copy.hidden = !hasText;
    output.classList.toggle('is-empty', !hasText);
    if (follow && (timer || !finished || live)) output.scrollTop = output.scrollHeight;
    scroll();
    if (finished && !timer && drained) release();
    if (revealPending && drained) reveal();
  }
  function clear() {
    release();
    output.replaceChildren();
    output.removeAttribute('data-next-line');
    output.classList.add('is-empty');
    painted = false;
    follow = true;
    copy.hidden = down.hidden = true;
    wrap.removeAttribute('data-more');
  }
  function write(delta) {
    if (!delta || (!visible && !buffer)) return;
    if (!buffer) buffer = window.createOutputBuffer(output, paint);
    painted = false;
    buffer.write(delta);
  }
  function append(delta) {
    if (!delta) return;
    chunks.push(delta);
    raw += delta;
    write(delta);
  }
  /** 累计快照和单条增量互斥，结束时重复发送完整快照不会重复显示。 */
  function update(text) {
    if (text === undefined || text === raw) return;
    if (!text.startsWith(raw)) {
      clear();
      raw = '';
      chunks.length = 0;
    }
    const delta = text.slice(raw.length);
    raw = text;
    write(delta);
  }

  function replayLabel(active) {
    replay.title = active ? '返回最终输出' : '回放输出';
    replay.setAttribute('aria-label', replay.title);
    replay.innerHTML = icon(active ? 'x' : 'replay', 14) + (active ? '结束' : '回放');
    wrap.toggleAttribute('data-replay', active);
  }
  function stopReplay() {
    clearTimeout(timer);
    timer = null;
    replayLabel(false);
    output.style.removeProperty('min-height');
    clear();
    write(raw);
  }
  // 只回放记录里的字符块，不触发新的工具调用，也不影响对话时钟。
  replay.onclick = () => {
    if (timer) return stopReplay();
    output.style.minHeight = output.offsetHeight + 'px';
    clear();
    replayLabel(true);
    let i = 0;
    function next() {
      if (i === chunks.length) {
        timer = null;
        replayLabel(false);
        output.style.removeProperty('min-height');
        if (painted) release();
        return;
      }
      write(chunks[i++]);
      timer = setTimeout(next, Math.min(420, 4200 / chunks.length));
    }
    next();
  };

  return {
    append, update, reveal,
    open(value) {
      visible = value;
      revealPending = false;
      if (!value && timer) stopReplay();
      if (value && row.dataset.state === 'running') live = true;
      if (value && !buffer && !painted) write(raw);
      if (value) scroll();
    },
    start() {
      clearTimeout(timer);
      timer = null;
      output.style.removeProperty('min-height');
      finished = false;
      live = false;
      raw = '';
      chunks.length = 0;
      replayLabel(false);
      replay.hidden = true;
      clear();
    },
    finish(text) {
      update(text);
      finished = true;
      replay.hidden = chunks.length < 2 || chunks.join('') !== raw;
      if (painted) release();
    },
    stopReplay() { if (timer) stopReplay(); },
    dispose() {
      clearTimeout(timer);
      release();
    },
  };
};
