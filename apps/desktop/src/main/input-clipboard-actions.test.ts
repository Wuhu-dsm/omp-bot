import { expect, test } from 'bun:test';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InputAssets } from './input-assets';
import { createClipboardActions } from './input-clipboard-actions';
import type { ClipboardCodec, ClipboardCopyPart } from './input-clipboard-worker';
import type { InputFile, PasteResult } from '../shared/input';

const scope = { cwd: 'D:\\临时项目' };
const bitmap = new Uint8Array([137, 80, 78, 71]);
const picture: InputFile = { id: '图片', name: '剪贴板图片-1.png', kind: 'image' };
const encoded = { text: '已脱敏', html: '<b>已脱敏</b>', richtextJson: '{"v":1,"parts":["已脱敏"]}' };
const codec: ClipboardCodec = {
  decode: async () => ({ text: '已脱敏', images: [], sensitive: false }),
  encode: async () => encoded,
};

function setup(override?: Partial<ClipboardCodec>) {
  const imports: string[] = [];
  const images: Uint8Array[] = [];
  const writes: { plain: string[]; rich: string[] } = { plain: [], rich: [] };
  const actions = createClipboardActions({ codec: { ...codec, ...override }, resolveWorkspace: async () => scope.cwd,
    read: async () => ({ attachment: { kind: 'folder', path: 'D:\\工程 空格', name: '工程 空格' } }),
    adopt: async (_scope, paths) => {
      imports.push(...paths);
      return paths.map((displayPath, index) => ({ id: String(index), name: '本地文件', kind: 'file', displayPath }));
    },
    stage: async (_scope, files) => {
      images.push(...files.map(file => file.bytes));
      return files.map(() => picture);
    },
    readRich: async () => { throw new Error('未授权读取系统剪贴板'); },
    writeText: async text => { writes.plain.push(text); },
    writeRich: async data => { writes.rich.push(data.text, data.html, data.richtextJson); },
  });
  return { actions, imports, images, writes };
}

test('纯文本或 OMP 声明的路径绝不是授权；可信系统文件列表保留多条路径', async () => {
  const { actions, imports } = setup();
  const paths = ['D:\\工程 空格\\甲.png', 'D:\\工程 空格\\乙.ogg'];
  await actions.paste(scope, { text: paths.join('\n'), rich: JSON.stringify(paths) });
  expect(imports).toEqual([]);
  const result = await actions.paste(scope, {}, { paths });
  expect(result.files.map(file => 'displayPath' in file ? file.displayPath : undefined)).toEqual(paths);
});

test('HTML 和浏览器位图表示同一系统截图时只生成一个附件', async () => {
  const { actions, images } = setup({ decode: async () => ({ text: '', sensitive: false, imageOffsets: [0],
    images: [{ type: 'image', mimeType: 'image/png', data: 'iVBORw==' }] }) });
  const result: PasteResult = await actions.paste(scope, { html: '<img>', files: [{ name: 'image.png', mime: 'image/png', bytes: bitmap }] });
  expect(images.map(image => Array.from(image))).toEqual([[137, 80, 78, 71]]);
  expect(result.files).toEqual([picture]);
  expect(result.imageAnchors).toEqual([{ assetId: picture.id, offset: 0 }]);
});

test('普通复制不写附加格式，附件复制原子传递三种表示', async () => {
  const { actions, writes } = setup();
  await actions.copy(scope, '正文', []);
  await actions.copy(scope, '正文', [{ id: '目录', name: '工程 空格', kind: 'folder' }]);
  expect(writes).toEqual({ plain: ['已脱敏'], rich: [encoded.text, encoded.html, encoded.richtextJson] });
});

test('按暂存索引绑定真实凭据，重图保留次数，原生二进制图片落在正文末尾', async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'omp-clipboard-anchors-')));
  const scope = { cwd, tabId: '当前标签' };
  const assets = new InputAssets(async request => request.cwd, { temporaryRoot: cwd });
  try {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB8sAAAAASUVORK5CYII=', 'base64');
    const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
    const one = { type: 'image', mimeType: 'image/png', data: png.toString('base64') } as const;
    const two = { type: 'image', mimeType: 'image/gif', data: gif.toString('base64') } as const;
    const text = '甲😀乙#1';
    const copies: ClipboardCopyPart[][] = [];
    const actions = createClipboardActions({
      codec: {
        decode: async () => ({ text, images: [one, two, one], imageOffsets: [0, 3, 3], sensitive: false }),
        encode: async (_cwd, _text, parts) => { copies.push(parts); return encoded; },
      },
      resolveWorkspace: async request => request.cwd,
      adopt: assets.adopt.bind(assets), stage: assets.stage.bind(assets), read: assets.read.bind(assets),
      readRich: async () => undefined, writeText: async () => {}, writeRich: async () => {},
    });
    const file = join(cwd, '可信文件.txt');
    await writeFile(file, '受信任');
    const browserPng = { name: '复制.png', mime: 'image/png', bytes: png };
    const result = await actions.paste(scope, {
      files: [
        browserPng, browserPng, browserPng,
        { name: '普通.txt', mime: 'text/plain', bytes: new Uint8Array([65]) },
        { name: '复制.gif', mime: 'image/gif', bytes: gif },
      ],
    }, { paths: [file] });
    const [adopted, first, second, repeated, trailing, other] = result.files;
    expect(result.files.map(asset => asset.kind)).toEqual(['file', 'image', 'image', 'image', 'image', 'file']);
    expect(new Set(result.files.map(asset => asset.id)).size).toBe(6);
    expect(result.imageAnchors).toEqual([
      { assetId: first!.id, offset: 0 }, { assetId: second!.id, offset: 3 },
      { assetId: repeated!.id, offset: 3 }, { assetId: trailing!.id, offset: text.length },
    ]);
    for (const [asset, bytes] of [[first!, png], [second!, gif], [repeated!, png], [trailing!, png]] as const) {
      expect((await assets.read(scope, asset.id)).bytes).toEqual(bytes);
    }

    // 资产列表与图片位置是两条独立的顺序；同一凭据也可以出现在多个位置。
    await actions.copy(scope, text, [other!, repeated!, second!, first!], [
      { assetId: first!.id, offset: 0 }, { assetId: second!.id, offset: 3 },
      { assetId: repeated!.id, offset: 3 }, { assetId: first!.id, offset: text.length },
    ]);
    expect(copies[0]?.slice(0, 4)).toEqual([
      { kind: 'image', image: one, offset: 0 }, { kind: 'image', image: two, offset: 3 },
      { kind: 'image', image: one, offset: 3 }, { kind: 'image', image: one, offset: text.length },
    ]);
    expect(copies[0]?.[4]).toMatchObject({ kind: 'reference' });

    await expect(actions.copy(scope, text, [], [{ assetId: first!.id, offset: 0 }])).rejects.toThrow('没有对应的图片附件');
    await expect(actions.copy(scope, text, [adopted!], [{ assetId: adopted!.id, offset: 0 }])).rejects.toThrow('没有对应的图片附件');
    await expect(actions.copy({ ...scope, tabId: '另一个标签' }, text, [first!], [{ assetId: first!.id, offset: 0 }])).rejects.toThrow('无权');
    await expect(actions.copy(scope, text, [first!], [{ assetId: first!.id, offset: text.length + 1 }])).rejects.toThrow('图片位置无效');
    await expect(actions.copy(scope, '甲🙂乙', [first!], [{ assetId: first!.id, offset: 2 }])).rejects.toThrow('图片位置无效');
    await expect(actions.copy(scope, text, [first!], [{ assetId: '', offset: 0 }])).rejects.toThrow('图片位置无效');
    await expect(actions.copy(scope, text, [first!], [
      { assetId: first!.id, offset: 3 }, { assetId: first!.id, offset: 0 },
    ])).rejects.toThrow('图片位置无效');
    const forged = { ...first!, id: file };
    await expect(actions.copy(scope, text, [forged], [{ assetId: forged.id, offset: 0 }])).rejects.toThrow('无权');
    expect(copies).toHaveLength(1);
  } finally {
    await assets.dispose();
    await rm(cwd, { recursive: true, force: true });
  }
});
