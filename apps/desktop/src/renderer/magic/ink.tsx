/** 将共享范围投影到原文字形；普通文本与装饰仍属于同一条消息。 */
import { magicKeywordRanges, type MagicKeyword } from '@omp-bot/protocol';
import type { CSSProperties, ReactNode } from 'react';
import { watchMagicWord } from './motion';
import { magicSpectrum } from './spectrum';
import { MAGIC_WORD } from './styles';

const catalogs = new WeakMap<readonly MagicKeyword[], { words: string[]; keywords: Map<string, MagicKeyword> }>();
const inks = new WeakMap<MagicKeyword, CSSProperties>();

// 镜像过渡使窄色域也能无跳色地流动；50% 处回到同色，无缝接续下一轮。
function flowStops(colors: string[]) {
  const mirror = [...colors, ...colors.slice(0, -1).reverse()];
  return mirror.map((color, i) => `${color} ${i * 50 / (mirror.length - 1)}%`).join(',');
}

function styleFor(keyword: MagicKeyword) {
  let style = inks.get(keyword);
  if (!style) {
    const { light, dark } = magicSpectrum(keyword);
    style = {
      '--magic-light': light.join(','), '--magic-dark': dark.join(','),
      '--magic-light-flow': flowStops(light), '--magic-dark-flow': flowStops(dark),
    } as CSSProperties;
    inks.set(keyword, style);
  }
  return style;
}

/** 保留全部 UTF-16 原文；无命中时由调用方直接保留原字符串或原生输入。 */
export function magicInk(text: string, catalog: readonly MagicKeyword[]): ReactNode[] | null {
  if (!text || !catalog.length) return null;
  let indexed = catalogs.get(catalog);
  if (!indexed) {
    const keywords = new Map(catalog.map(keyword => [keyword.word, keyword]));
    indexed = { words: [...keywords.keys()], keywords };
    catalogs.set(catalog, indexed);
  }
  const ranges = magicKeywordRanges(text, indexed.words);
  if (!ranges.length) return null;
  const ink: ReactNode[] = [];
  let cursor = 0;
  for (const { from, to, word } of ranges) {
    if (cursor < from) ink.push(text.slice(cursor, from));
    ink.push(<span key={from} className={MAGIC_WORD} data-magic-word={word} style={styleFor(indexed.keywords.get(word)!)} ref={watchMagicWord}>
      {text.slice(from, to)}
    </span>);
    cursor = to;
  }
  if (cursor < text.length) ink.push(text.slice(cursor));
  return ink;
}
