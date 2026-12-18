import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProviderScope } from '@omp-bot/protocol';
import { InputAssets, resolveImagePositions } from './input-assets';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB8sAAAAASUVORK5CYII=', 'base64');

async function fixture(run: (root: string, service: InputAssets) => Promise<void>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'omp-input-')));
  const service = new InputAssets(async ({ cwd }: ProviderScope) => cwd || join(root, '临时项目'), { temporaryRoot: root });
  try { await run(root, service); }
  finally {
    await service.dispose();
    await rm(root, { recursive: true, force: true });
  }
}

test('只依据原窗口项目和原会话的资产凭据交付，不能用显示路径替换授权', () => fixture(async (root, service) => {
  const scope = { cwd: root, tabId: '原会话', sessionPath: '原历史' };
  const file = join(root, '计划 甲.txt');
  const secret = join(root, '未选乙.txt');
  await writeFile(file, '用户所选');
  await writeFile(secret, '未授权');
  const [asset] = await service.adopt(scope, [file]);
  expect(await service.resolve(scope, [{ ...asset!, name: '伪造', displayPath: secret }])).toEqual([
    { kind: 'file', path: file, name: '计划 甲.txt' },
  ]);
  await expect(service.resolve(scope, [{ ...asset!, id: secret }])).rejects.toThrow('无权');
  await expect(service.resolve({ ...scope, cwd: join(root, '别的项目') }, [asset!])).rejects.toThrow('无权');
  await expect(service.resolve({ ...scope, tabId: '别的会话' }, [asset!])).rejects.toThrow('无权');
  await expect(service.resolve({ ...scope, sessionPath: '别的历史' }, [asset!])).rejects.toThrow('无权');
  const otherWindow = new InputAssets(async () => root);
  await expect(otherWindow.resolve(scope, [asset!])).rejects.toThrow('无权');
  await otherWindow.dispose();
}));

test('图片位置只能引用同批已经核验的图片，允许同一原件重复用于同一选区', () => fixture(async (root, service) => {
  const scope = { cwd: root, tabId: '图片会话' };
  const path = join(root, '明示.png');
  const textPath = join(root, '仅文字.txt');
  await Promise.all([writeFile(path, png), writeFile(textPath, '不是图片')]);
  const assets = await service.adopt(scope, [textPath, path]);
  const verified = await service.resolve(scope, assets);
  const image = assets[1]!.id;
  expect(resolveImagePositions('甲🙂乙', assets, verified, [{ assetId: image, offset: 3 }, { assetId: image, offset: 3 }]))
    .toEqual([{ index: 1, offset: 3 }, { index: 1, offset: 3 }]);
  for (const anchor of [{ assetId: textPath, offset: 0 }, { assetId: assets[0]!.id, offset: 0 }, { assetId: image, offset: 2 }]) {
    expect(() => resolveImagePositions('甲🙂乙', assets, verified, [anchor])).toThrow('已授权图片或超出正文');
  }
}));

test('目录只授权逐层选择的直接子项，链接不能进入别处，替换目录使旧项失效', () => fixture(async (root, service) => {
  const scope = { cwd: root, tabId: '目录会话' };
  const directory = join(root, '项目资料');
  const nested = join(directory, '中文 子层');
  const other = join(root, '未选择');
  await mkdir(nested, { recursive: true });
  await mkdir(other);
  await writeFile(join(directory, '说明.txt'), '目录直属');
  await writeFile(join(nested, '选中.txt'), '只开放本层');
  await writeFile(join(other, '不能读.txt'), '其他目录');
  await symlink(other, join(directory, '外部入口'), process.platform === 'win32' ? 'junction' : 'dir');

  const [folder] = await service.adopt(scope, [directory]);
  expect((await service.resolve(scope, [folder!]))[0]).toEqual({ kind: 'folder', name: '项目资料', path: directory });
  const children = await service.children(scope, folder!.id);
  expect(children.map(child => child.name).sort()).toEqual(['中文 子层', '说明.txt']);
  expect(await service.children(scope, folder!.id)).toEqual(children);
  const subfolder = children.find(child => child.kind === 'folder')!;
  const [selected] = await service.children(scope, subfolder.id);
  expect(await service.resolve(scope, [selected!])).toEqual([{ kind: 'file', name: '选中.txt', path: join(nested, '选中.txt') }]);
  await expect(service.adopt(scope, [join(directory, '外部入口', '不能读.txt')])).rejects.toThrow('链接');
  await expect(service.children({ ...scope, cwd: other }, folder!.id)).rejects.toThrow('无权');
  await expect(service.children(scope, selected!.id)).rejects.toThrow('目录');

  await rename(directory, join(root, '旧目录'));
  await symlink(other, directory, process.platform === 'win32' ? 'junction' : 'dir');
  await expect(service.children(scope, folder!.id)).rejects.toThrow('重新选择');
  await expect(service.resolve(scope, [selected!])).rejects.toThrow('重新选择');
}));

test('临时项目首发移交给原会话，过期或跨会话凭据不会无声丢掉', () => fixture(async (root, service) => {
  const scope = { cwd: '' };
  const file = join(root, '选择.txt');
  await writeFile(file, '版本甲');
  const [asset] = await service.adopt(scope, [file]);
  const first = { ...scope, tabId: '首发', sessionPath: '首发历史' };
  expect(await service.resolve(first, [asset!])).toEqual([{ kind: 'file', path: file, name: '选择.txt' }]);
  await expect(service.resolve({ ...first, tabId: '新会话' }, [asset!])).rejects.toThrow('无权');
  await writeFile(file, '替换版本乙');
  await expect(service.resolve(first, [asset!])).rejects.toThrow('重新选择');
  await service.dispose();
  await expect(service.resolve(first, [asset!])).rejects.toThrow('无权');
}));

test('粘贴原始图片仅供原会话预览和发送，快照保留到服务关闭', () => fixture(async (root, service) => {
  const scope = { cwd: root, tabId: '图片会话' };
  const [asset] = await service.stage(scope, [{ name: '../截图 示例.png', mime: 'image/png', bytes: png }]);
  expect(asset).toMatchObject({ kind: 'image', name: '截图 示例.png', size: png.length });
  expect(asset!.displayPath).toBeUndefined();
  expect(await service.image(scope, asset!.id)).toBe(`data:image/png;base64,${png.toString('base64')}`);
  await expect(service.image({ ...scope, tabId: '不相关会话' }, asset!.id)).rejects.toThrow('无权');
  const [input] = await service.resolve(scope, [asset!]);
  if (input?.kind !== 'image') throw new Error('发送时应保留图片原件');
  expect(await readFile(input.path)).toEqual(png);
  expect(await service.resolve(scope, [asset!])).toEqual([input]);
  await service.dispose();
  await expect(readFile(input.path)).rejects.toThrow();
}));

test('本机媒体投递使用经授权的快照，选择后文件被改写不能读新内容', () => fixture(async (root, service) => {
  const scope = { cwd: root, tabId: '媒体会话' };
  const path = join(root, '原图.png');
  const invalid = join(root, '伪装图片.png');
  await writeFile(path, png);
  await writeFile(invalid, '这不是图片');
  await expect(service.adopt(scope, [invalid])).rejects.toThrow('图片格式');
  const [asset] = await service.adopt(scope, [path]);
  const [input] = await service.resolve(scope, [asset!]);
  if (input?.kind !== 'image') throw new Error('应交付真实图片');
  expect(input.path).not.toBe(path);
  await writeFile(path, '后续被改写的内容');
  expect(await readFile(input.path)).toEqual(png);
  await expect(service.image(scope, asset!.id)).rejects.toThrow('重新选择');
  await expect(service.resolve(scope, [asset!])).rejects.toThrow('重新选择');
}));

test('原生选择取消不改变授权，迟到选择不能占用下一份临时项目', () => fixture(async root => {
  const old = join(root, '旧项目');
  const next = join(root, '下一份项目');
  let reservation = old;
  const service = new InputAssets(async ({ cwd }) => cwd || reservation, { temporaryRoot: root });
  try {
    const file = join(root, '选择.txt');
    await writeFile(file, '真实选择');
    const scope = { cwd: '' };
    expect(await service.pick(scope, async () => [])).toEqual([]);
    const [asset] = await service.pick(scope, async () => {
      reservation = next;
      return [file];
    });
    await expect(service.resolve({ cwd: '', tabId: '新项目会话' }, [asset!])).rejects.toThrow('无权');
    expect(await service.resolve({ cwd: old, tabId: '原项目会话' }, [asset!])).toEqual([
      { kind: 'file', path: file, name: '选择.txt' },
    ]);
  } finally { await service.dispose(); }
}));

test('超限图片和不支持的粘贴图片得到明确错误，不以空结果丢弃', () => fixture(async (root, service) => {
  const scope = { cwd: root };
  const tooBig = join(root, '超过上限.png');
  await writeFile(tooBig, png);
  await truncate(tooBig, 20 * 1024 * 1024 + 1);
  await expect(service.adopt(scope, [tooBig])).rejects.toThrow('图片过大');
  await expect(service.stage(scope, [{
    name: '外链.svg', mime: 'image/svg+xml', bytes: Buffer.from('<svg><image href="https://invalid.example/a"/></svg>'),
  }])).rejects.toThrow('图片格式');
}));
