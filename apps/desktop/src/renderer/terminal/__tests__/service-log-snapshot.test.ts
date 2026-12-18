import { expect, it } from 'bun:test';
import { TerminalBuffer, terminalText } from '../../stream/terminal-buffer';

it('日志尾窗保留真实同文及 ANSI，滑动或清空后只复制当前可见正文', async () => {
  let painted: () => void;
  const buffer = new TerminalBuffer(() => painted());
  const display = async (snapshot: string) => {
    const { promise, resolve } = Promise.withResolvers<void>();
    painted = resolve;
    buffer.update(snapshot);
    await promise;
    return buffer.read(false).lines;
  };
  try {
    const first = '\x1b[0m\x1b[38;5;2mREADY\n\x1b[0mREPEATED';
    const rows = await display(first);
    expect(rows[0].runs[0].style?.color).toBe('var(--ansi-2)');
    expect(terminalText(rows)).toBe('READY\nREPEATED');
    buffer.update(first);
    expect(terminalText(await display(`${first}\nREPEATED`))).toBe('READY\nREPEATED\nREPEATED');
    expect(terminalText(await display('REPEATED\nREPEATED\nLAST'))).toBe('REPEATED\nREPEATED\nLAST');
    expect(terminalText(await display(''))).toBe('');
    expect(terminalText(await display('NEW'))).toBe('NEW');
  } finally {
    buffer.dispose();
  }
});
