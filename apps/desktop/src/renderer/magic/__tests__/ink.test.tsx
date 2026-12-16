import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { magicInk } from '../ink';

const catalog = [{ word: 'ultrathink', hue: [0, 330] }, { word: 'chillax', hue: [180, 250], lightness: [62, 45] }] as const;

test('正文可逐字选择，只装饰当前项目启用的原词，代码和 HTML 原样保留', () => {
  const text = '从🔭看 ultrathink！\n`ultrathink` <i>ultrathink</i>，chillax；ultrathink';
  const inspect = (keywords: typeof catalog | readonly [typeof catalog[1]]) => {
    const html = renderToStaticMarkup(<p>{magicInk(text, keywords) ?? text}</p>);
    const words: string[] = [];
    let original = '';
    new HTMLRewriter().on('p', { text(chunk) { original += chunk.text; } }).on('[data-magic-word]', {
      element(word) { words.push(word.getAttribute('data-magic-word')!); },
    }).transform(html);
    expect(original).toBe(text.replace('<i>', '&lt;i&gt;').replace('</i>', '&lt;/i&gt;'));
    return words;
  };
  expect(inspect(catalog)).toEqual(['ultrathink', 'chillax', 'ultrathink']);
  expect(inspect([catalog[1]])).toEqual(['chillax']);
  expect(magicInk('ultrathin', catalog)).toBeNull();
});
