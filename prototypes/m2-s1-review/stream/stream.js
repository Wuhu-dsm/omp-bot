/** 流式阅读与滚动跟随。手动展开记录时留在原位置，回到底部恢复跟随。 */
(() => {
  const previewed = new WeakSet();
  function scrollState(root) {
    const scroll = root.querySelector('.stream-scroll');
    const column = root.querySelector('.stream-column');
    const bottom = root.querySelector('.stream-bottom');
    let following = true;
    function sync() {
      following = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 2;
      bottom.hidden = following;
    }
    function follow() {
      following = true;
      scroll.scrollTop = scroll.scrollHeight;
      bottom.hidden = true;
    }
    scroll.onscroll = sync;
    scroll.onkeydown = event => {
      // 原型的视觉验收与正式端走同一组聚焦容器按键。
      if (event.target !== scroll || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
        event.shiftKey || event.altKey) return;
      const command = window.reviewShortcuts.isMac && event.metaKey && !event.ctrlKey;
      if (!command && !(event.ctrlKey && !event.metaKey)) return;
      if (event.key === 'Home' || (command && event.key === 'ArrowUp')) {
        event.preventDefault();
        scroll.scrollTop = 0;
      } else if (event.key === 'End' || (command && event.key === 'ArrowDown')) {
        event.preventDefault();
        follow();
      }
    };
    bottom.onclick = () => {
      follow();
      scroll.focus({ preventScroll: true });
    };
    const observer = new ResizeObserver(() => following ? follow() : sync());
    observer.observe(scroll);
    observer.observe(column);
    follow();
    return { follow, hold() { following = false; }, dispose() { observer.disconnect(); } };
  }

  /** 复制原始 Markdown 或当前代码块。剪贴板不可用时选中原文供手动复制。 */
  function clipboard(root, icon) {
    const timers = new Map();
    const notice = root.querySelector('.stream-notice');
    function reset(button) {
      const code = button.dataset.action === 'code';
      button.innerHTML = code ? icon('copy', 14) + '复制代码' : icon('copy', 16);
      button.dataset.hint = code ? '复制代码' : '复制回复';
      button.removeAttribute('data-feedback');
      notice.textContent = '';
    }
    function clear() {
      for (const [button, timer] of timers) {
        clearTimeout(timer);
        reset(button);
      }
      timers.clear();
      root.querySelector('.stream-manual')?.remove();
    }
    async function copy(button, markdown) {
      const block = button.closest('.stream-snippet');
      const text = block ? block.querySelector('code').textContent : markdown;
      let message = '已复制';
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        if (!button.isConnected) return;
        const field = document.createElement('textarea');
        field.className = 'stream-manual';
        field.value = text;
        field.readOnly = true;
        field.setAttribute('aria-label', '原文已选中，请手动复制');
        field.onblur = () => field.remove();
        (block || button.closest('footer')).after(field);
        field.select();
        message = '已选中，请手动复制';
      }
      if (!button.isConnected) return;
      button.dataset.hint = message;
      button.dataset.feedback = 'true';
      button.innerHTML = icon('check', block ? 14 : 16) + (block ? message : '');
      notice.textContent = message;
      clearTimeout(timers.get(button));
      timers.set(button, setTimeout(() => {
        reset(button);
        timers.delete(button);
      }, 1600));
    }
    return { copy, clear };
  }

  /** 每条回复的评价互斥，可撤销。页面内切换会话时保留。 */
  function setReaction(section, reaction) {
    section.querySelectorAll('[aria-pressed]').forEach(button => {
      button.setAttribute('aria-pressed', button.dataset.action === reaction);
    });
  }

  /** 装载对话记录，返回当前页面的资源释放函数。 */
  window.mountStream = (root, api) => {
    const { session, icon, escape } = api;
    const turns = window.streamTurns.samples(session);
    const reactions = session.reactions ??= {};
    root.innerHTML = `<div class="stream-stage"><div class="stream-reader">
      <div class="stream-scroll" role="region" tabindex="0" aria-label="对话记录">
        <div class="stream-column">${turns.map((turn, i) => window.streamTurns.render(turn, i, escape)).join('')}</div>
      </div>
      ${session.parentId ? `<button class="stream-parent">${icon('back', 15)}返回原会话</button>` : ''}
      <button class="stream-bottom" aria-label="回到底部" title="回到底部" hidden>${icon('arrow-down', 15)}<span>回到底部</span></button>
      <div class="stream-notice" role="status"></div>
    </div></div>`;
    const stage = root.querySelector('.stream-stage');
    const position = scrollState(stage);
    const preview = window.mountToolPreview(stage, position, api.rememberFile);
    const clip = clipboard(stage, icon);
    const dispose = [];
    stage.querySelectorAll('.stream-turn').forEach((section, index) => {
      const turn = turns[index];
      setReaction(section, reactions[index]);
      const restart = () => {
        preview.close(false);
        clip.clear();
        position.follow();
      };
      if (turn.events) {
        const autoplay = session.id === 'mixed' && !previewed.has(session);
        previewed.add(session);
        dispose.push(window.streamMixed.bind(section, turn, restart, autoplay, preview.show));
      } else if (turn.tasks) dispose.push(window.bindStreamProgress(section, turn, restart, preview.show));
      section.onclick = event => {
        const button = event.target.closest('button');
        if (!button) return;
        if (button.matches('.stream-toggle, .stream-duration, .tool-summary')) position.hold();
        const action = button.dataset.action;
        if (action === 'copy' || action === 'code') clip.copy(button, turn.answer);
        if (action === 'like' || action === 'dislike') {
          reactions[index] = reactions[index] === action ? null : action;
          setReaction(section, reactions[index]);
        }
        if (action === 'fork') api.fork(turns.slice(0, index + 1));
      };
    });
    const parent = stage.querySelector('.stream-parent');
    if (parent) parent.onclick = () => api.jump(session.parentId);
    function disposePage() {
      preview.dispose();
      position.dispose();
      clip.clear();
      dispose.forEach(stop => stop());
      root.replaceChildren();
    }
    return { dispose: disposePage, preview: file => preview.show(file, "file") };
  };
})();
