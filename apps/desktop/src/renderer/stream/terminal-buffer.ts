import { Terminal, type IBufferCell } from '@xterm/headless';
import type { CSSProperties } from 'react';

interface Run {
  /** 连续同样式的可见字符。 */ text: string;
  /** 已由终端解析的颜色与字形。 */ style?: CSSProperties;
  /** 仅为显示定位，不进入复制结果。 */ cursor?: true;
}
export interface TerminalLine {
  /** 滚动缓冲区内稳定的行标识。 */ id: number;
  /** 物理行是否由自动折行产生。 */ wrapped: boolean;
  /** 样式分组。 */ runs: Run[];
}

const scrollback = 2000;
const rows = 24;
const cols = 160;

function color(value: number, rgb: boolean) {
  if (rgb) return `#${value.toString(16).padStart(6, '0')}`;
  if (value < 16) return `var(--ansi-${value})`;
  if (value >= 232) {
    const gray = 8 + (value - 232) * 10;
    return `rgb(${gray} ${gray} ${gray})`;
  }
  const n = value - 16;
  const channel = (part: number) => part ? 55 + part * 40 : 0;
  return `rgb(${channel(Math.floor(n / 36))} ${channel(Math.floor(n / 6) % 6)} ${channel(n % 6)})`;
}

/** xterm 的样式只映射到有限 CSS 属性，不执行控制内容。 */
function cellStyle(cell: IBufferCell): CSSProperties | undefined {
  if (cell.isAttributeDefault()) return undefined;
  let fg = cell.isFgDefault() ? undefined : color(cell.getFgColor(), cell.isFgRGB());
  let bg = cell.isBgDefault() ? undefined : color(cell.getBgColor(), cell.isBgRGB());
  if (cell.isInverse()) [fg, bg] = [bg ?? 'var(--surface-canvas)', fg ?? 'var(--ink-primary)'];
  return {
    color: fg, backgroundColor: bg,
    opacity: cell.isDim() ? 0.73 : undefined,
    fontWeight: cell.isBold() ? 600 : undefined,
    fontStyle: cell.isItalic() ? 'italic' : undefined,
    textDecorationLine: cell.isUnderline() ? cell.isStrikethrough() ? 'underline line-through' : 'underline'
      : cell.isStrikethrough() ? 'line-through' : undefined,
  };
}

/** 同一调用按顺序解析增量，快照替换时丢弃旧解析器及未处理写入。 */
export class TerminalBuffer {
  #terminal = this.#create();
  #source = '';
  #base = 0;
  #dropped = 0;
  #serial = 0;
  #frozen = 0;
  #kind: 'normal' | 'alternate' = 'normal';
  #snapshot: TerminalLine[] = [];
  #paint: () => void;

  constructor(paint: () => void) {
    this.#paint = paint;
  }

  #create() {
    const terminal = new Terminal({ cols, rows, scrollback, convertEol: true, allowProposedApi: true, logLevel: 'off' });
    terminal.onScroll(y => {
      if (this.#base === scrollback && y === scrollback) this.#dropped++;
      this.#base = y;
    });
    return terminal;
  }

  /** 累计快照仅向解析器写入未见后缀。 */
  update(source: string) {
    if (source === this.#source) return;
    if (!source.startsWith(this.#source)) {
      this.#terminal.dispose();
      this.#serial += this.#dropped + scrollback + rows;
      this.#base = this.#dropped = this.#frozen = 0;
      this.#snapshot = [];
      this.#source = '';
      this.#terminal = this.#create();
    }
    const chunk = source.slice(this.#source.length);
    this.#source = source;
    const terminal = this.#terminal;
    if (chunk) terminal.write(chunk, () => { if (terminal === this.#terminal) this.#paint(); });
    else this.#paint();
  }

  /** 只解析光标可修改的屏幕与新进入回滚区的行。 */
  read(running: boolean) {
    const buffer = this.#terminal.buffer.active;
    if (buffer.type !== this.#kind || buffer.baseY < this.#frozen) {
      this.#serial += this.#dropped + scrollback + rows;
      this.#dropped = this.#frozen = 0;
      this.#snapshot = [];
      this.#kind = buffer.type;
    }
    const endCursor = buffer.baseY + buffer.cursorY;
    const visible = buffer.getNullCell();
    const firstId = this.#serial + this.#dropped;
    const oldFirstId = this.#snapshot[0]?.id ?? firstId;
    const offset = Math.max(0, firstId - oldFirstId);
    const result = this.#snapshot.slice(offset, this.#frozen);
    let end = buffer.length;
    while (end > result.length && !buffer.getLine(end - 1)?.translateToString(true)) end--;
    const nextLine = running && end > 0 && endCursor >= end;
    for (let index = result.length; index < end; index++) {
      const line = buffer.getLine(index)!;
      const next = buffer.getLine(index + 1);
      const text = line.translateToString(!next?.isWrapped);
      const runs: Run[] = [];
      let previousStyle = '';
      let read = 0;
      const cursor = running && index === endCursor ? buffer.cursorX : -1;
      for (let col = 0; col < line.length && read < text.length; col++) {
        line.getCell(col, visible);
        const width = visible.getWidth();
        if (!width) continue;
        const chars = visible.getChars();
        if (!chars && col === line.length - 1 && next?.isWrapped && next.getCell(0)?.getWidth() === 2) break;
        if (col === cursor) { runs.push({ text: '', cursor: true }); previousStyle = ''; }
        const value = chars || ' ';
        read += value.length;
        const style = cellStyle(visible);
        const key = JSON.stringify(style) ?? '';
        const content = visible.isInvisible() ? ' '.repeat(width) : value;
        const last = runs.at(-1);
        if (last && !last.cursor && key === previousStyle) last.text += content;
        else { runs.push({ text: content, style }); previousStyle = key; }
      }
      if (cursor >= 0 && !runs.some(run => run.cursor)) runs.push({ text: '', cursor: true });
      result.push({ id: firstId + index, wrapped: line.isWrapped, runs });
    }
    this.#frozen = buffer.baseY;
    this.#snapshot = result;
    return { lines: result, nextLine };
  }

  /** 离开详情时中止输出渲染并释放终端回滚缓冲区。 */
  dispose() {
    this.#paint = () => {};
    this.#terminal.dispose();
  }
}

/** 复制终端可见逻辑行，忽略软回绕与临时光标。 */
export function terminalText(lines: readonly TerminalLine[]) {
  let text = '';
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (index && !line.wrapped) text += '\n';
    for (const run of line.runs) text += run.text;
  }
  return text;
}
