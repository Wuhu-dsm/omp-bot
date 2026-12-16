/** 工具记录的只读预览。保持调用时快照，不从磁盘重取同名文件。 */
window.mountToolPreview = (stage, position, rememberFile) => {
  const { icon, fileInfo, highlight, escape, action, copy } = window.toolSurface;
  const reader = stage.querySelector('.stream-reader');
  const panel = document.createElement('aside');
  const handle = document.createElement('div');
  handle.className = 'pv-resize';
  handle.tabIndex = 0;
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', 'vertical');
  handle.setAttribute('aria-label', '调整预览宽度');
  handle.title = '拖动调整宽度，双击还原';
  panel.className = 'pv-panel';
  panel.setAttribute('aria-label', '文件预览');
  handle.hidden = panel.hidden = true;
  stage.append(handle, panel);
  const controller = new AbortController();
  let current;
  let expanded = false;
  let wrap;
  let width;
  let dragging = false;
  let frame;
  const compact = () => stage.clientWidth < 800;

  function wrapping(targetWidth = panel.clientWidth) {
    const value = wrap ?? (targetWidth < 540);
    panel.querySelector('[data-action=wrap]').setAttribute('aria-pressed', value);
    panel.querySelector('.pv-code').classList.toggle('pv-wrap', value);
  }

  function layout() {
    if (!current) return;
    const overlay = expanded || compact();
    const max = stage.clientWidth - 380;
    const px = Math.round(Math.min(max, Math.max(380, width ?? stage.clientWidth * .49)));
    handle.hidden = overlay;
    handle.setAttribute('aria-valuemin', 380);
    handle.setAttribute('aria-valuemax', max);
    handle.setAttribute('aria-valuenow', px);
    handle.setAttribute('aria-valuetext', px + ' 像素');
    panel.style.width = overlay ? '100%' : px + 'px';
    panel.classList.toggle('is-overlay', overlay);
    panel.querySelector('.pv-expand').hidden = compact();
    // 变更宽度的首帧仍可能报告旧尺寸，自动换行使用本次分栏的目标值。
    wrapping(overlay ? stage.clientWidth : px);
    if (overlay && reader.contains(document.activeElement)) panel.querySelector('.pv-close').focus();
    reader.inert = overlay;
  }

  // 分栏与主区边界相关，侧栏开合也会改变可用宽度。
  const observer = new ResizeObserver(layout);
  observer.observe(stage);
  function resize(next) {
    width = next === undefined ? undefined : Math.max(380, Math.min(stage.clientWidth - 380, next));
    layout();
  }
  handle.onpointerdown = e => {
    if (e.button !== 0) return;
    dragging = true;
    handle.setPointerCapture(e.pointerId);
    stage.classList.add('pv-dragging');
  };
  handle.onpointermove = e => {
    if (dragging) resize(stage.getBoundingClientRect().right - e.clientX);
  };
  handle.onlostpointercapture = () => {
    dragging = false;
    stage.classList.remove('pv-dragging');
  };
  handle.ondblclick = () => resize();
  handle.onkeydown = e => {
    const size = panel.offsetWidth;
    const next = { ArrowLeft: size + 32, ArrowRight: size - 32, Home: 380, End: stage.clientWidth - 380 };
    if (!Object.hasOwn(next, e.key)) return;
    e.preventDefault();
    resize(next[e.key]);
  };

  function unselect() {
    current?.button?.removeAttribute('aria-current');
  }
  function close(restore = true) {
    if (!current) return;
    cancelAnimationFrame(frame);
    const { button } = current;
    unselect();
    current = null;
    expanded = reader.inert = false;
    handle.hidden = panel.hidden = true;
    panel.replaceChildren();
    if (!restore) return;
    if (!button) {
      reader.querySelector('.stream-scroll').focus({ preventScroll: true });
      return;
    }
    const group = button.closest('.mixed-group');
    const anchor = button.getClientRects().length && !button.closest('[inert]') ? button
      : group && !group.hidden ? group.querySelector('.mixed-title')
      : button.closest('.stream-turn')?.querySelector('.stream-duration:not([hidden])') || reader.querySelector('.stream-scroll');
    if (anchor?.isConnected && !anchor.hidden) {
      anchor.focus({ preventScroll: true });
      anchor.scrollIntoView({ block: 'nearest' });
    }
  }
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !current || e.defaultPrevented || e.isComposing || stage.closest('[inert]')) return;
    if (document.querySelector('dialog[open],:popover-open')) return;
    e.preventDefault();
    close();
  }, { signal: controller.signal });

  /** 加减号和行号使用独立标记，复制内容由原始行生成。 */
  function renderCode(file, diff, language) {
    const view = panel.querySelector('.pv-code');
    if (file.result !== undefined) {
      view.textContent = file.result;
      view.style.whiteSpace = 'pre-wrap';
      view.style.padding = '16px';
      return file.result;
    }
    const ranges = file.ranges || [[file.from, file.to]];
    const rows = file.rows.filter(r => diff || r.line);
    view.dataset.mode = diff ? 'diff' : 'file';
    const hasOld = diff && rows.some(r => r.oldLine);
    const lines = rows.map(({ code, line, oldLine, op }) => {
      const mark = diff ? op === '+' ? 'add' : op === '-' ? 'remove' : ''
        : !file.added && ranges.some(([a,b]) => line >= a && line <= b) ? 'focus' : '';
      const num = n => `<span class="pv-line" aria-hidden="true">${n ?? ''}</span>`;
      return `<div class="pv-row" data-line="${line}" data-mark="${mark}">
        ${hasOld ? num(oldLine) : ''}${num(line)}
        ${diff ? `<span class="pv-sign" aria-hidden="true">${op || ''}</span>` : ''}
        <code>${highlight(code, language)}</code>
      </div>`;
    }).join('');
    view.innerHTML = '<div class="pv-lines">' + lines + '</div>';
    const text = rows.map(r => (diff ? r.op || ' ' : '') + r.code).join('\n');
    if (!diff) return text;
    const oldSize = rows.length - file.added;
    const newSize = rows.length - file.removed;
    return [
      oldSize ? '--- a/' + file.path : '--- /dev/null', '+++ b/' + file.path,
      `@@ -${oldSize ? 1 : 0},${oldSize} +1,${newSize} @@`, text,
    ].join('\n');
  }
  function locate(line) {
    const view = panel.querySelector('.pv-code');
    const first = view.querySelector(line ? `[data-line="${line}"]` : '.pv-row:not([data-mark=""])');
    if (first) view.scrollTop += first.getBoundingClientRect().top - view.getBoundingClientRect().top - 60;
    view.scrollLeft = 0;
  }
  function render() {
    const { file, mode } = current;
    const diff = mode === 'diff';
    const { name, mark, language } = fileInfo(file.path);
    const dir = file.path.slice(0, -name.length).split('/').filter(Boolean);
    const path = dir.map(s => escape(s) + ' ' + icon('chevron-right', 12)).join(' ');
    const jumps = file.result !== undefined ? '' : (file.ranges || [[file.from, file.to]]).map(([a,b]) =>
      `<button class="pv-jump" data-start="${a}">${icon('locate', 14)}第 ${a}${a === b ? '' : '–' + b} 行</button>`).join('');
    panel.innerHTML = `<div class="pv-head">
      <div class="pv-path" data-language="${escape(language)}" title="${escape(file.path)}">
        <div>${path}</div>${mark}<strong>${escape(name)}</strong>
      </div>
      <div class="pv-actions">
        ${action('自动换行', 'wrap', 'data-action="wrap"')}
        ${action(diff ? '复制差异' : '复制文件内容', 'copy', 'data-copy="preview"')}
        ${action(expanded ? '恢复分栏' : '展开预览', expanded ? 'shrink' : 'expand', 'data-action="expand"')}
        ${action('关闭预览 (Esc)', 'x', 'data-action="close"')}
      </div>
    </div>
    <div class="pv-modes">
      ${file.added !== undefined ? `<div role="group" aria-label="预览内容">
        <button data-mode="file" aria-pressed="${!diff}">文件</button>
        <button data-mode="diff" aria-pressed="${diff}">差异</button>
      </div>
      <div class="pv-stats"><span class="tool-add">+${file.added}</span>
      <span class="tool-remove">-${file.removed}</span></div>` : `<span>${escape(file.note || (jumps ? '读取范围' : '读取结果'))}</span>`}
      ${jumps}
    </div>
    <div class="pv-code tool-syntax" tabindex="0" role="region" aria-label="${escape(name)} ${diff ? '差异' : '文件内容'}"></div>`;
    const view = panel.querySelector('.pv-code');
    const fit = panel.querySelector('[data-action=wrap]');
    const expand = panel.querySelector('[data-action=expand]');
    const exit = panel.querySelector('[data-action=close]');
    expand.classList.add('pv-expand');
    exit.classList.add('pv-close');
    const source = renderCode(file, diff, language);
    copy(panel.querySelector('[data-copy]'), () => source);
    for (const jump of panel.querySelectorAll('.pv-jump')) jump.onclick = () => locate(jump.dataset.start);
    fit.onclick = () => { wrap = !view.classList.contains('pv-wrap'); wrapping(); };
    expand.onclick = () => {
      expanded = !expanded;
      expand.title = expanded ? '恢复分栏' : '展开预览';
      expand.setAttribute('aria-label', expand.title);
      expand.innerHTML = icon(expanded ? 'shrink' : 'expand', 15);
      layout();
    };
    exit.onclick = () => close();
    panel.querySelectorAll('button[data-mode]').forEach(button => {
      button.onclick = () => {
        const next = button.dataset.mode;
        if (next === mode) return;
        const row = current.button?.closest('.tool-row');
        show(file, next, row?.querySelector(next === 'diff' ? '.tool-changes' : '.tool-file'));
        panel.querySelector('button[aria-pressed=true][data-mode]').focus({ preventScroll: true });
      };
    });
    layout();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => locate());
  }

  function show(file, mode, button) {
    position.hold();
    unselect();
    if (file.rows) rememberFile?.(file);
    button?.setAttribute('aria-current', 'true');
    current = { file, mode, button };
    panel.hidden = false;
    render();
    if (!button) panel.querySelector('.pv-code').focus({ preventScroll: true });
    else if (!reader.inert) button.scrollIntoView({ block: 'nearest' });
  }
  function dispose() {
    close(false);
    controller.abort();
    observer.disconnect();
  }
  return { show, close, dispose };
};
