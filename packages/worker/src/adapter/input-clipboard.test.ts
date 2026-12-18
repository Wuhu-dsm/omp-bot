import { expect, test } from 'bun:test';
import { decodeRichTextClipboardHtml, decodeRichTextJson, encodeRichTextClipboard } from '@oh-my-pi/pi-coding-agent/atoms';
import { decodeInputClipboard, encodeInputClipboard } from './input-clipboard.ts';

// 两个不同的最小栅格数据，原生编码器按 MIME 保存字节。
const first = { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' } as const;
const second = { type: 'image', mimeType: 'image/gif', data: 'R0lGODlh' } as const;

test('按原生优先级粘贴 OMP：HTML 补足 MIME 中没有的位图且保持次序', () => {
  const sdk = encodeRichTextClipboard(['一', { type: 'image', n: 2 }, {
    type: 'paste', n: 1, content: ['二', { type: 'image', n: 1 }],
  }], [first, second]);
  const result = decodeInputClipboard({ rich: sdk.richtextJson, html: sdk.html, text: '不应采用纯文本回退' });
  expect(result.text).toBe('一二');
  expect(result.images).toEqual([second, first]);
  expect(result.imageOffsets).toEqual([1, 2]);
});

test('同一 OMP 槽位重复出现，保留相邻次序及换行归一后的 UTF-16 位置', () => {
  const one = { type: 'image', n: 1 } as const;
  const two = { type: 'image', n: 2 } as const;
  const sdk = encodeRichTextClipboard([one, '甲😀\r', one, '\n', two, '乙\r', one, '丙', two], [first, second]);
  expect(decodeInputClipboard({ rich: sdk.richtextJson, html: sdk.html })).toEqual({
    text: '甲😀\n乙\n丙',
    images: [first, first, second, first, second],
    imageOffsets: [0, 4, 4, 6, 7],
    sensitive: false,
  });
});

test('带原始引用的视频实体只恢复预览图，不把视频路径当作新的文件授权', () => {
  const path = 'D:\\外部 工作区\\片段.mp4';
  const sdk = encodeRichTextClipboard([{ type: 'video', n: 1, link: path }], [first]);
  const result = decodeInputClipboard({ rich: sdk.richtextJson, html: sdk.html });
  expect(result.text).toBe(`[视频预览帧] ${path}`);
  expect(result.images).toEqual([first]);
  expect(result.imageOffsets).toEqual([0]);
});

test('普通 HTML 使用原生 Markdown 并保留两幅内嵌图，不把网络或 SVG 图变成附件', () => {
  const html = `<strong>中文</strong><img src="data:${first.mimeType};base64,${first.data}">` +
    `<img src="https://127.0.0.1:9/no-download" alt="网络图">` +
    `<img src="data:image/svg+xml;base64,PHN2Zz4=" alt="矢量图">` +
    `<img src="data:${second.mimeType};base64,${second.data}"><script>不应可见</script>`;
  const result = decodeInputClipboard({ html, text: '普通回退' });
  expect(result.images).toEqual([first, second]);
  expect(result.text.replaceAll(/\s/g, '')).toBe('**中文**![网络图](https://127.0.0.1:9/no-download)矢量图');
  expect(result.imageOffsets).toEqual(['**中文**'.length, result.text.length]);
});

test('普通 HTML 相邻的同一位图与异图仍逐次出现在正文中间', () => {
  const img = `<img src="data:${first.mimeType};base64,${first.data}">`;
  const gif = `<img src="data:${second.mimeType};base64,${second.data}">`;
  expect(decodeInputClipboard({ html: `${img}甲😀${img}${gif}乙${img}` })).toEqual({
    text: '甲😀乙',
    images: [first, first, second, first],
    imageOffsets: [0, 3, 3, 4],
    sensitive: false,
  });
});

test('无有效 HTML 时保留普通文本和多行路径，而不把路径伪造为位图', () => {
  const text = 'C:\\工程 空格\\图.png\r\nD:\\另一目录\\电影.mp4\r\n';
  const result = decodeInputClipboard({ rich: '{"v":9}', html: '<script>无效</script>', text });
  expect(result.text).toBe('C:\\工程 空格\\图.png\nD:\\另一目录\\电影.mp4\n');
  expect(result.images).toEqual([]);
  expect(result).not.toHaveProperty('imageOffsets');
});

test('桌面复制允许 SDK 恢复结构与图片，普通表示保留文件引用', () => {
  const encoded = encodeInputClipboard('正文', [
    { kind: 'image', image: first },
    { kind: 'reference', path: 'D:\\中文 文件\\片段.webm' },
    { kind: 'paste', text: '折叠文字', wrapped: true },
  ]);
  expect(encoded.text).toContain('D:\\中文 文件\\片段.webm');
  expect(encoded.text).toContain('折叠文字');
  expect(decodeRichTextJson(encoded.richtextJson)).toBeDefined();
  expect(decodeRichTextClipboardHtml(encoded.html)?.images).toEqual([first]);
  const pasted = decodeInputClipboard({ rich: encoded.richtextJson, html: encoded.html });
  expect(pasted.images).toEqual([first]);
  expect(pasted.imageOffsets).toEqual([2]);
});

test('复制以 SDK 原生实体重建图文，OMP 和仅 HTML 的回贴顺序相同', () => {
  const encoded = encodeInputClipboard('甲😀\r\n乙#1丙', [
    { kind: 'image', image: first, offset: 0 },
    { kind: 'image', image: second, offset: 5 },
    { kind: 'image', image: first, offset: 5 },
    { kind: 'image', image: second, offset: 8 },
  ]);
  expect(encoded.text).toBe('甲😀\n乙#1丙');
  expect(decodeRichTextJson(encoded.richtextJson)).toEqual([
    { type: 'image', n: 1 }, '甲😀\n', { type: 'image', n: 2 }, { type: 'image', n: 3 }, '乙#1', { type: 'image', n: 4 }, '丙',
  ]);
  for (const rich of [encoded.richtextJson, undefined]) {
    expect(decodeInputClipboard({ rich, html: encoded.html, text: encoded.text })).toEqual({
      text: '甲😀\n乙#1丙',
      images: [first, second, first, second],
      imageOffsets: [0, 4, 4, 7],
      sensitive: false,
    });
  }
});

test('秘密在任何粘贴结果和复制格式中只保留脱敏投影', () => {
  const synthetic = 'ghp_' + 'AaB1cD2eF3gH4iJ5kL6mN7oP8qR9sTuV0wXy';
  const rich = encodeRichTextClipboard([{ type: 'secret', id: 'other-session', ephemeral: true, n: 1 },
    { type: 'paste', n: 1, content: [{ type: 'md', data: `标记 ${synthetic}` }] }]);
  const pasted = decodeInputClipboard({ rich: rich.richtextJson, html: rich.html });
  expect(pasted.sensitive).toBe(true);
  expect(pasted.text).toBe('标记 [REDACTED]');
  expect(pasted.text).not.toContain('other-session');
  const copied = encodeInputClipboard(`标记 ${synthetic}`, [{ kind: 'paste', text: synthetic }]);
  expect(Object.values(copied).every(representation => !representation.includes(synthetic))).toBe(true);
});

test('复制和粘贴都在连贯正文上脱敏，并映射凭据之前、内部与之后的图片位置', () => {
  const secret = 'ghp_AaB1cD2eF3gH4iJ5kL6mN7oP8qR9sTuV0wXy';
  const before = '甲😀\r\n';
  const one = { type: 'image', n: 1 } as const;
  const two = { type: 'image', n: 2 } as const;
  const sdk = encodeRichTextClipboard([before, one, secret.slice(0, 4), two, secret.slice(4), one, ' 乙'], [first, second]);
  const copied = encodeInputClipboard(`${before}${secret} 乙`, [
    { kind: 'image', image: first, offset: before.length },
    { kind: 'image', image: second, offset: before.length + 4 },
    { kind: 'image', image: first, offset: before.length + secret.length },
  ]);
  expect(Object.values(copied).every(representation => !representation.includes(secret))).toBe(true);
  for (const [encoded, sensitive] of [[sdk, true], [copied, false]] as const) {
    expect(decodeInputClipboard({ rich: encoded.richtextJson, html: encoded.html })).toEqual({
      text: '甲😀\n[REDACTED] 乙',
      images: [first, second, first],
      imageOffsets: [4, 14, 14],
      sensitive,
    });
  }
});

test('富文本样式不能绕过纯文本检测，切换脱敏表示时仍保留图片位置', () => {
  const tail = 'AaB1cD2eF3gH4iJ5kL6mN7oP8qR9sTuV0wXy';
  const img = `<img src="data:${first.mimeType};base64,${first.data}">`;
  const gif = `<img src="data:${second.mimeType};base64,${second.data}">`;
  const result = decodeInputClipboard({
    html: `甲😀${img} <strong>ghp_</strong>${tail}${gif} 乙`,
    text: `甲😀 ghp_${tail} 乙`,
  });
  expect(result).toEqual({
    text: '甲😀 [REDACTED] 乙', images: [first, second], imageOffsets: [3, 14], sensitive: true,
  });
});
