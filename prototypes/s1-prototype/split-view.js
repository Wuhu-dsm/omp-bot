/** 工作台级栏宽，不跟随对话重绘。窗口变窄只限制显示值，不改写用户选择。 */
window.createOmpSplitView = function createOmpSplitView(state) {
  const $ = id => document.getElementById(id);
  const shell = $('appShell');
  const dock = $('rightDock');
  const expand = $('dockExpandBtn');
  const left = { el: $('leftSplitter'), min: 216, direction: 1 };
  const right = { el: $('rightSplitter'), min: 360, direction: -1 };
  const centerMin = 512;
  const defaults = { nav: 248, dock: 470, overlay: 490 };
  const preferred = { ...defaults };
  const clamp = (n, min, max) => Math.min(max, Math.max(min, Math.round(n)));
  let overlay, drag, open;

  function setHandle(side, value, max, hidden) {
    side.value = value;
    side.max = max;
    side.el.hidden = hidden;
    if (hidden) return;
    side.el.setAttribute('aria-valuemin', side.min);
    side.el.setAttribute('aria-valuemax', max);
    side.el.setAttribute('aria-valuenow', value);
    side.el.setAttribute('aria-valuetext', `${value} 像素`);
  }

  function layout() {
    const width = window.innerWidth;
    overlay = width < left.min + centerMin + right.min;
    const three = !overlay && open;
    const navMax = Math.min(440, width - centerMin - (three ? right.min : 0));
    const nav = width <= 850 ? 0 : clamp(preferred.nav, left.min, navMax);
    const full = width <= 490;
    const dockMax = overlay ? width - 40 : width - nav - centerMin;
    const normal = overlay ? preferred.overlay : preferred.dock;
    const panel = !open ? 0 : full ? width : state.dockWide ? dockMax : clamp(normal, right.min, dockMax);
    shell.classList.toggle('dock-overlay', overlay);
    shell.style.setProperty('--nav-width', `${nav}px`);
    shell.style.setProperty('--dock-width', `${panel}px`);
    setHandle(left, nav, Math.min(440, width-centerMin-(three ? panel : 0)), !nav);
    setHandle(right, panel, dockMax, !open || full);
    expand.disabled = !state.dockWide && panel === dockMax;
    expand.title = state.dockWide ? '还原工作区宽度' : '放大工作区';
    expand.setAttribute('aria-pressed', String(state.dockWide));
    if (drag) {
      const side = drag.side;
      const name = side === left ? '导航' : '工作区';
      const center = overlay && side === right ? '' : ` · 对话 ${width-nav-(three ? panel : 0)}`;
      side.el.dataset.measure = `${name} ${side.value}${center} px`;
    }
  }

  /** 仅在开合时过渡，拖动、键盘调整和窗口缩放必须直接定位。 */
  function sync() {
    if (open === state.dockOpen) return;
    shell.classList.toggle('split-transition', open !== undefined && !overlay);
    open = state.dockOpen;
    if (!open) state.dockWide = false;
    shell.classList.toggle('dock-closed', !open);
    dock.inert = !open;
    layout();
  }
  expand.onclick = () => {
    state.dockWide = !state.dockWide;
    shell.classList.toggle('split-transition', !overlay);
    layout();
  };

  function adjust(side, target) {
    const next = clamp(target, side.min, side.max);
    if (next === side.value) return;
    shell.classList.remove('split-transition');
    // 固定另一侧的实际宽度，避免它在释放空间时自动回弹，抵消对话栏的增量。
    if (open && !overlay) {
      preferred.nav = left.value;
      preferred.dock = right.value;
    }
    if (side === right || !overlay) state.dockWide = false;
    preferred[side === left ? 'nav' : overlay ? 'overlay' : 'dock'] = next;
    layout();
  }
  function reset(side) {
    adjust(side, side === left ? defaults.nav : overlay ? defaults.overlay : defaults.dock);
  }
  function end(cancel) {
    const { side, id, before, wide } = drag;
    drag = null;
    shell.classList.remove('split-dragging');
    delete side.el.dataset.measure;
    if (side.el.hasPointerCapture(id)) side.el.releasePointerCapture(id);
    if (cancel) {
      Object.assign(preferred, before);
      state.dockWide = wide;
      layout();
    }
  }
  function bind(side) {
    const el = side.el;
    el.onpointerdown = e => {
      if (e.button !== 0 || !e.isPrimary || drag) return;
      shell.classList.remove('split-transition');
      el.setPointerCapture(e.pointerId);
      drag = { side, id: e.pointerId, x: e.clientX, origin: side.value, before: { ...preferred }, wide: state.dockWide };
      shell.classList.add('split-dragging');
      layout();
    };
    el.onpointermove = e => {
      if (drag?.id !== e.pointerId) return;
      adjust(side, drag.origin + side.direction * (e.clientX - drag.x));
    };
    el.onpointerup = e => { if (drag?.id === e.pointerId) end(false); };
    el.onlostpointercapture = el.onpointercancel = e => { if (drag?.id === e.pointerId) end(true); };
    el.ondblclick = () => reset(side);
    el.onkeydown = e => {
      if (e.altKey || e.ctrlKey || e.metaKey || drag) return;
      const step = side.direction * (e.shiftKey ? 32 : 8);
      if (e.key === 'ArrowLeft') adjust(side, side.value-step);
      else if (e.key === 'ArrowRight') adjust(side, side.value+step);
      else if (e.key === 'Home') adjust(side, side.min);
      else if (e.key === 'End') adjust(side, side.max);
      else if (e.key === 'Enter') reset(side);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
  }
  bind(left);
  bind(right);
  document.addEventListener('keydown', e => {
    if (!drag || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    end(true);
  }, true);
  window.addEventListener('resize', () => {
    if (drag) end(true);
    shell.classList.remove('split-transition');
    layout();
  });
  return { sync };
};
