import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { JobOutput } from '../job-output';

test('截断后的尾部使用原始行号，保留空白和换行，输出不作为 HTML 执行', () => {
  const body = renderToStaticMarkup(<JobOutput tail={'  <svg>\r\n\r\n最后一行  '} firstLine={91} truncated running />);
  const lines: Array<string | null> = [];
  let output = '';
  new HTMLRewriter().on('[data-job-line]', {
    element(line) { lines.push(line.getAttribute('data-job-line')); },
  }).on('[data-job-line-text]', { text(chunk) { output += chunk.text; } }).transform(body);
  expect(lines).toEqual(['91', '92', '93']);
  expect(output).toContain('  &lt;svg&gt;');
  expect(output.endsWith('最后一行  ')).toBe(true);
  expect(body).not.toContain('<svg>');
  expect(body).toContain('较早的输出已截断');
});

test('已丢失偏移的输出不伪造行号，也不把真实空输出当成截断', () => {
  const missing = renderToStaticMarkup(<JobOutput tail="只剩末尾" truncated running={false} />);
  const empty = renderToStaticMarkup(<JobOutput tail="" firstLine={1} running={false} />);
  expect(missing).toContain('原始行号不可用');
  expect(missing).not.toContain('data-job-line=');
  expect(empty).toContain('没有输出');
  expect(empty).not.toContain('已截断');
});
