import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { bootTestWorkbench } from '../../../stream/__tests__/boot';
import { SystemUI } from '../../ui';
import { MarkdownBody } from '../index';

beforeAll(bootTestWorkbench);

function markdown(text: string, streaming = false) {
  return renderToStaticMarkup(<SystemUI theme="light"><MarkdownBody text={text} streaming={streaming} /></SystemUI>);
}

test('行内与独立公式有原生数学结构；代码中的定界符仍是代码', () => {
  const source = '行内 $x^2$。\n\n$$\n\\frac{1}{2}\n$$\n\n`$y$`\n\n```js\nconst amount = "$z$";\n```';
  for (const streaming of [false, true]) {
    const view = markdown(source, streaming);
    expect(view.match(/<math[ >]/g)).toHaveLength(2);
    expect(view).toContain('<msup>');
    expect(view).toContain('<mfrac>');
    expect(view).toMatch(/<code\b[^>]*>\$y\$<\/code>/);
    expect(view).toContain('复制代码');
    expect(view).toContain('$z$');
  }
});

test('未闭合的行内和块公式不补画；无效语法保留定界符和用户原文', () => {
  for (const source of ['公式 $x^', '$$\n\\frac{1}{2}', '> $$\n> x^2']) {
    const view = markdown(source, true);
    expect(view).not.toContain('<math');
    expect(view).toContain(source.split('\n').at(-1)?.replace(/^> /, '') ?? '');
    expect(view).toContain('$');
  }
  const view = markdown('行内 $\\fake{n}$\n\n$$\n\\frac{1}\n$$');
  expect(view).not.toContain('<math');
  expect(view).toContain('$\\fake{n}$');
  expect(view).toContain('\\frac{1}');
});

test('公式与图表的输入不能变成 HTML、外链或图片节点', () => {
  const view = markdown('$\\href{https://example.invalid/}{标记}$\n\n' +
    '$\\includegraphics{https://example.invalid/logo.png}$\n\n<img src="https://example.invalid/a">');
  expect(view).not.toMatch(/<(?:a |img\b|iframe\b|script\b)/);
});

test('闭合围栏才进入 Mermaid；不安全内容仍可原样复制', () => {
  const diagram = '```mermaid\nflowchart LR\n A --> B\n```';
  expect(markdown(diagram, true)).toContain('正在绘制图表');
  expect(markdown(diagram)).toContain('正在绘制图表');
  const blocked = markdown('```mermaid\nflowchart LR\n A --> B\n click A href "https://example.invalid/"\n```');
  expect(blocked).toContain('已保留源码');
  expect(blocked).toContain('复制代码');
  expect(blocked).not.toContain('href="https://example.invalid/');
});

test('流式未闭合的图表是静态代码，不显示加载或放大控件', () => {
  const view = markdown('```mermaid\nflowchart LR\n A --> B', true);
  expect(view).toContain('flowchart LR');
  expect(view).not.toContain('正在绘制图表');
  expect(view).not.toContain('放大图表');
  expect(view).not.toContain('复制代码');
});
