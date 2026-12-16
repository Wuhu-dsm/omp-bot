import { expect, test } from 'bun:test';
import { createClipboardActions } from './input-clipboard-actions';
import type { ClipboardCodec } from './input-clipboard-worker';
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
  const { actions, images } = setup({ decode: async () => ({ text: '', sensitive: false,
    images: [{ type: 'image', mimeType: 'image/png', data: 'iVBORw==' }] }) });
  const result: PasteResult = await actions.paste(scope, { html: '<img>', files: [{ name: 'image.png', mime: 'image/png', bytes: bitmap }] });
  expect(images.map(image => Array.from(image))).toEqual([[137, 80, 78, 71]]);
  expect(result.files).toEqual([picture]);
});

test('普通复制不写附加格式，附件复制原子传递三种表示', async () => {
  const { actions, writes } = setup();
  await actions.copy(scope, '正文', []);
  await actions.copy(scope, '正文', [{ id: '目录', name: '工程 空格', kind: 'folder' }]);
  expect(writes).toEqual({ plain: ['已脱敏'], rich: [encoded.text, encoded.html, encoded.richtextJson] });
});
