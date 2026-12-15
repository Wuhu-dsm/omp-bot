/** 只读终端。xterm.js 处理控制序列，应用只将解析后的字符和有限样式写进可选择的 DOM。 */
window.createOutputBuffer = (output, paint) => {
  const scrollback = 2000;
  const terminal = new window.OutputTerminal({
    cols: 160, rows: 24, scrollback, convertEol: true, allowProposedApi: true, logLevel: 'off',
  });
  let disposed = false;
  let frame = 0;
  let pending = 0;
  let base = 0;
  let dropped = 0;
  let frozen = 0;
  const keys = [];
  // 达到容量后每次顶部淘汰一行，尽量保留其余历史节点和选区。
  terminal.onScroll(y => {
    if (base === scrollback && y === scrollback) dropped++;
    base = y;
  });

  /** 前 16 色随主题，扩展色和真彩色按终端指定的色值显示。 */
  function color(index, rgb) {
    if (rgb) return '#' + index.toString(16).padStart(6, '0');
    if (index < 16) return 'var(--ansi-' + index + ')';
    if (index >= 232) {
      const v = 8 + (index - 232) * 10;
      return `rgb(${v} ${v} ${v})`;
    }
    const v = index - 16;
    const channel = n => n ? 55 + n * 40 : 0;
    return `rgb(${channel(Math.floor(v / 36))} ${channel(Math.floor(v / 6) % 6)} ${channel(v % 6)})`;
  }
  function style(cell) {
    if (cell.isAttributeDefault()) return '';
    let fg = cell.isFgDefault() ? '' : color(cell.getFgColor(), cell.isFgRGB());
    let bg = cell.isBgDefault() ? '' : color(cell.getBgColor(), cell.isBgRGB());
    if (cell.isInverse()) [fg, bg] = [bg || 'var(--surface-canvas)', fg || 'var(--ink-primary)'];
    const decoration = [cell.isUnderline() && 'underline', cell.isStrikethrough() && 'line-through'].filter(Boolean);
    return (fg ? 'color:' + fg + ';' : '') + (bg ? 'background-color:' + bg + ';' : '')
      + (cell.isBold() ? 'font-weight:600;' : '') + (cell.isDim() ? 'opacity:.73;' : '')
      + (cell.isItalic() ? 'font-style:italic;' : '') + (decoration.length ? 'text-decoration:' + decoration.join(' ') : '');
  }

  /** 合并同样式字符。原生选择与复制只保留真实换行，跳过宽字符的占位单元。 */
  function renderLine(index, line, text, cell, cursor = -1) {
    const runs = [];
    const prefix = index && !line.isWrapped ? '\n' : '';
    let length = 0;
    for (let col = 0; col < line.length && length < text.length; col++) {
      line.getCell(col, cell);
      if (!cell.getWidth()) continue;
      // 宽字符放不下时 xterm 会在右缘留下一个空单元，复制不能多出空格。
      if (col === line.length - 1 && !cell.getChars()) break;
      const chars = cell.getChars() || ' ';
      length += chars.length;
      if (col === cursor) runs.push({ caret: true });
      const css = style(cell);
      const value = cell.isInvisible() ? ' '.repeat(cell.getWidth()) : chars;
      if (runs.at(-1)?.css === css) runs.at(-1).value += value;
      else runs.push({ css, value });
    }
    const key = prefix + JSON.stringify(runs);
    if (keys[index] === key) return;
    keys[index] = key;
    const node = document.createElement('span');
    if (prefix) node.append(prefix);
    for (const run of runs) {
      if (run.caret) {
        const caret = document.createElement('i');
        caret.className = 'term-caret';
        caret.setAttribute('aria-hidden', 'true');
        node.append(caret);
      } else if (!run.css) node.append(run.value);
      else {
        const span = document.createElement('span');
        span.style.cssText = run.css;
        span.textContent = run.value;
        node.append(span);
      }
    }
    if (output.children[index]) output.children[index].replaceWith(node);
    else output.append(node);
  }

  function render() {
    frame = 0;
    const buffer = terminal.buffer.active;
    const cell = buffer.getNullCell();
    if (dropped) {
      const count = Math.min(dropped, keys.length);
      const anchor = output.children[count];
      const bottom = anchor?.getBoundingClientRect().bottom;
      keys.splice(0, count);
      for (let i = 0; i < count; i++) output.firstElementChild.remove();
      // 现在的首行不再有前导换行。
      if (anchor) {
        const line = buffer.getLine(0);
        renderLine(0, line, line.translateToString(!buffer.getLine(1)?.isWrapped), cell);
        output.scrollTop -= bottom - output.firstElementChild.getBoundingClientRect().bottom;
      }
      frozen = Math.max(0, frozen - dropped);
      dropped = 0;
    }
    // 仅重绘光标能修改的屏幕，清空回滚历史时再全量核对。
    const start = buffer.baseY < frozen ? 0 : frozen;
    let end = buffer.length;
    while (end && !buffer.getLine(end - 1).translateToString(true)) end--;
    const cursorRow = buffer.baseY + buffer.cursorY;
    output.toggleAttribute('data-next-line', end > 0 && cursorRow >= end);
    for (let i = Math.min(start, keys.length); i < end; i++) {
      const line = buffer.getLine(i);
      const wraps = buffer.getLine(i + 1)?.isWrapped;
      renderLine(i, line, line.translateToString(!wraps), cell, i === cursorRow ? buffer.cursorX : -1);
    }
    frozen = buffer.baseY;
    while (output.children.length > end) output.lastElementChild.remove();
    keys.length = end;
    paint(end > 0, pending === 0);
  }

  return {
    write(chunk) {
      pending++;
      terminal.write(chunk, () => {
        pending--;
        // 在一帧内合并解析结果。连续输入时仍按帧绘制，不等待流停止。
        if (!disposed && !frame) frame = requestAnimationFrame(render);
      });
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      terminal.dispose();
    },
  };
};
