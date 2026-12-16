import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EventBody, ToolEventPayload } from '@omp-bot/protocol';
import { PreviewImages } from './preview-images';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB8sAAAAASUVORK5CYII=', 'base64');
const gif = Buffer.from('R0lGODlhAQABAIAAAP///////yH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==', 'base64');

async function withSnapshots(run: (root: string, images: PreviewImages) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'omp-images-'));
  try {
    await mkdir(join(root, 'blobs'));
    await run(root, new PreviewImages(root));
  } finally { await rm(root, { recursive: true, force: true }); }
}

async function store(root: string, bytes: Buffer, mimeType: string) {
  const hash = createHash('sha256').update(bytes).digest('hex');
  const path = join(root, 'blobs', hash);
  await writeFile(path, bytes);
  return { path, image: { ref: `blob:sha256:${hash}`, mimeType } };
}

function generated(...images: NonNullable<ToolEventPayload['image']>[]): EventBody {
  return { type: 'tool_end', toolName: 'generate_image', payload: { generatedImages: images } };
}

const mustNotChoose = async () => { throw new Error('不应打开文件选择器'); };

test('Eval 的多图引用只在收到成功终态的窗口可按需读取，不能用生成或 Read 字段替代', () => withSnapshots(async (root, window) => {
  const first = await store(root, png, 'image/png');
  const second = await store(root, gif, 'image/gif');
  const otherWindow = new PreviewImages(root);
  const payload = { evalImages: [first.image, second.image] };
  const scope = { session: '本会话', callId: 'eval-call' };
  const event = { type: 'tool_end', toolName: 'eval', payload, toolCallId: scope.callId } satisfies EventBody;
  for (const rejected of [
    { ...event, type: 'tool_update' as const },
    { ...event, isError: true },
    { ...event, toolName: 'read' },
    { ...event, toolName: 'generate_image' },
    { ...event, payload: { ...payload, denied: true } },
    { ...event, payload: { image: first.image, generatedImages: [second.image] } },
  ]) window.record(rejected, scope.session);
  expect(await window.load(first.image.ref, scope)).toBeNull();
  expect(await window.load(second.image.ref, scope)).toBeNull();
  window.record(event, scope.session);
  for (const { image } of [first, second]) {
    const bytes = image.mimeType === 'image/png' ? png : gif;
    expect(await window.load(image.ref, scope)).toBe(`data:${image.mimeType};base64,${bytes.toString('base64')}`);
    expect(await window.load(image.ref)).toBeNull();
    expect(await window.load(image.ref, { ...scope, session: '别的会话' })).toBeNull();
    expect(await window.load(image.ref, { ...scope, callId: '别的调用' })).toBeNull();
    expect(await otherWindow.load(image.ref, scope)).toBeNull();
    await expect(window.save(image.ref, mustNotChoose)).rejects.toThrow('无权');
  }
}));

test('同一快照库的窗口不共享授权，只有成功的生成结果同时授予读取和保存', () => withSnapshots(async (root, window) => {
  const first = await store(root, png, 'image/png');
  const second = await store(root, gif, 'image/gif');
  const success = generated(first.image, second.image);
  for (const event of [
    { ...success, type: 'tool_update' as const },
    { ...success, toolName: 'write' },
    { ...success, isError: true },
    { ...success, payload: { denied: true, generatedImages: [second.image] } },
    generated({ ref: second.path, mimeType: 'image/gif' }),
    generated({ ...second.image, mimeType: 'image/svg+xml' }),
  ]) window.record(event);
  expect(await window.load(second.image.ref)).toBeNull();
  expect(await window.load(second.path)).toBeNull();
  await expect(window.save(second.image.ref, mustNotChoose)).rejects.toThrow('无权');

  const history = new PreviewImages(root);
  history.record({ type: 'tool_end', toolName: 'read', payload: { image: first.image } });
  expect(await history.load(first.image.ref)).toBe(`data:image/png;base64,${png.toString('base64')}`);
  await expect(history.save(first.image.ref, mustNotChoose)).rejects.toThrow('无权');
  window.record(success);
  expect(await window.load(first.image.ref)).toBe(`data:image/png;base64,${png.toString('base64')}`);
  expect(await window.load(second.image.ref)).toBe(`data:image/gif;base64,${gif.toString('base64')}`);
  expect(await history.load(second.image.ref)).toBeNull();
  await expect(history.save(second.image.ref, mustNotChoose)).rejects.toThrow('无权');
  history.record(success);
  expect(await history.load(second.image.ref)).toBe(`data:image/gif;base64,${gif.toString('base64')}`);
}));

test('读取图片只授权明确返回的内容引用，非本地单图可以查看但批量不授予权限', () => withSnapshots(async (root, window) => {
  const { path, image } = await store(root, png, 'image/png');
  const valid: ToolEventPayload = { read: { source: 'attachment', result: 'image', target: 'attachment://moon' }, image };
  const read = (payload: ToolEventPayload): EventBody => ({ type: 'tool_end', toolName: 'read', payload });
  for (const event of [
    read({ read: { source: 'file', result: 'image', target: image.ref }, readPath: path }),
    read({ read: { source: 'file', result: 'image' }, image: { ...image, ref: path } }),
    read({ read: { source: 'batch', result: 'batch' }, image }),
    read({ read: { source: 'batch' }, image }),
    read({ read: { source: 'file', result: 'batch' }, image }),
    read({ read: { source: 'file', result: 'error' }, image }),
    read({ ...valid, denied: true }),
    { ...read(valid), isError: true },
  ]) window.record(event);
  expect(await window.load(image.ref)).toBeNull();
  expect(await window.load(path)).toBeNull();

  window.record(read(valid));
  expect(await window.load(image.ref)).toBe(`data:image/png;base64,${png.toString('base64')}`);
  await expect(window.save(image.ref, mustNotChoose)).rejects.toThrow('无权');

  window.record(generated(image));
  window.record(read(valid));
  const saved = join(root, '生成.png');
  expect(await window.save(image.ref, async () => saved)).toBe(true);
  expect(await readFile(saved)).toEqual(png);
}));

test('篡改摘要、伪报媒体类型、快照丢失或超限时不返回数据、不选择路径', () => withSnapshots(async (root, window) => {
  const pngBlob = await store(root, png, 'image/png');
  const gifBlob = await store(root, gif, 'image/png');
  window.record(generated(pngBlob.image, gifBlob.image));
  await writeFile(pngBlob.path, Buffer.concat([png, Buffer.from([0])]));
  async function unavailable(ref: string) {
    expect(await window.load(ref)).toBeNull();
    await expect(window.save(ref, mustNotChoose)).rejects.toThrow('快照不可用');
  }
  await unavailable(pngBlob.image.ref);
  await unavailable(gifBlob.image.ref);
  await rm(pngBlob.path);
  await unavailable(pngBlob.image.ref);
  const oversized = Buffer.alloc(20 * 1024 * 1024 + 1);
  png.copy(oversized);
  const large = await store(root, oversized, 'image/png');
  window.record(generated(large.image));
  await unavailable(large.image.ref);
}));

test('另存为要求正确扩展名，取消不写入且确认后只写已校验的字节', () => withSnapshots(async (root, window) => {
  const { path, image } = await store(root, png, 'image/png');
  window.record(generated(image));
  expect(await window.save(image.ref, async () => null)).toBe(false);
  const wrongType = join(root, '结果.jpg');
  await expect(window.save(image.ref, async () => wrongType)).rejects.toThrow('扩展名');
  await expect(readFile(wrongType)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(window.save(image.ref, async () => join(root, '未创建目录', '结果.png'))).rejects.toThrow('无法保存图片');

  const chosen = join(root, '结果.PNG');
  const saved = await window.save(image.ref, async () => {
    await writeFile(path, gif);
    return chosen;
  });
  expect(saved).toBe(true);
  expect(await readFile(chosen)).toEqual(png);
}));
