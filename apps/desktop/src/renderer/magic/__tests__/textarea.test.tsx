import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { magicInk } from '../ink';
import { PaintedTextarea } from '../textarea';

test('原文只由原生输入控件编辑；命中词图层初始不可选中、朗读或聚焦', () => {
  const value = '第一行\n试试 ultrathink 🙂';
  const ink = magicInk(value, [{ word: 'ultrathink', hue: [0, 330] }]);
  const html = renderToStaticMarkup(<PaintedTextarea ref={{ current: null }} value={value} ink={ink} readOnly aria-label="输入消息" />);
  const native: string[] = [];
  const extras: Array<[boolean, boolean, string | null]> = [];
  new HTMLRewriter().on('textarea', {
    text(chunk) { native.push(chunk.text); },
  }).on('[data-magic-preview]', {
    element(layer) { extras.push([layer.hasAttribute('inert'), layer.hasAttribute('hidden'), layer.getAttribute('aria-hidden')]); },
  }).transform(html);
  expect(native.join('')).toBe(value);
  expect(extras).toEqual([[true, true, 'true']]);
  expect(html).not.toContain('contenteditable');
});
