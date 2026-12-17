/** 已发送的图片附件应支持缩略图缓存展示、点击大图预览以及无图时的平滑回退。 */
import { beforeAll, beforeEach, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TurnSettlement } from '@omp-bot/protocol';
import { SystemUI } from '../../components/ui';
import { InputRecords, clearInputImageCache, loadInputImagePreview } from '../input-record';
import { bootTestWorkbench } from './boot';

beforeAll(bootTestWorkbench);

beforeEach(() => {
  clearInputImageCache();
});

test('已发送图片渲染为可点击预览按钮，非图片附件保持普通芯片', () => {
  const inputs: TurnSettlement['inputs'] = [{
    entryId: 'u1',
    items: [
      { kind: 'image', name: '首页截图.png', delivery: 'original', ref: 'local://attached-image-1.png' },
      { kind: 'file', name: 'README.md', delivery: 'reference' },
    ],
  }];
  const html = renderToStaticMarkup(<SystemUI theme="dark">
    <InputRecords chatId="chat-a" inputs={inputs} target="u1" />
  </SystemUI>);
  expect(html).toContain('<button type="button" class="input-record-item input-record-image" data-input-asset="image"');
  expect(html).toContain('aria-label="预览图片 首页截图.png"');
  expect(html).toContain('title="首页截图.png · local://attached-image-1.png"');
  expect(html).toContain('原生媒体');
  expect(html).toContain('<div class="input-record-item" data-input-asset="file"');
  expect(html).toContain('README.md');
});

test('图片缩略图经 previewFile 加载并缓存，已缓存图片立即内联渲染', async () => {
  let calls = 0;
  const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==';
  const previewFile = async ({ chatId, path }: { chatId: string; path: string }) => {
    calls++;
    if (chatId === 'chat-a' && path === 'local://attached-image-ok.png') {
      return { kind: 'image' as const, path: 'C:/tmp/ok.png', size: 68, src: dataUrl };
    }
    throw new Error('不可用');
  };

  const first = await loadInputImagePreview('chat-a', 'local://attached-image-ok.png', previewFile);
  const second = await loadInputImagePreview('chat-a', 'local://attached-image-ok.png', previewFile);
  expect(first).toBe(dataUrl);
  expect(second).toBe(dataUrl);
  expect(calls).toBe(1);

  const missing = await loadInputImagePreview('chat-a', 'local://attached-image-missing.png', previewFile);
  expect(missing).toBeNull();

  const inputs: TurnSettlement['inputs'] = [{
    entryId: 'u1',
    items: [{ kind: 'image', name: '已缓存.png', delivery: 'original', ref: 'local://attached-image-ok.png' }],
  }];
  const html = renderToStaticMarkup(<SystemUI theme="light">
    <InputRecords chatId="chat-a" inputs={inputs} target="u1" />
  </SystemUI>);
  expect(html).toContain(`src="${dataUrl}"`);
  expect(html).toContain('input-record-thumb');

  // 缺省 chatId 且缓存未命中时优雅回退到图标 + 名称芯片，不抛出异常
  const fallback = renderToStaticMarkup(<SystemUI theme="light">
    <InputRecords inputs={inputs} target="u1" />
  </SystemUI>);
  expect(fallback).toContain('input-record-image');
  expect(fallback).toContain('已缓存.png');
  expect(fallback).not.toContain('input-record-thumb');
});
