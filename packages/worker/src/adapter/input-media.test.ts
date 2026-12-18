import { afterEach, beforeEach, expect, it } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InternalUrlRouter } from '@oh-my-pi/pi-coding-agent/internal-urls';
import { listLocalFiles } from '@oh-my-pi/pi-coding-agent/internal-urls/local-protocol';
import { SessionManager } from '@oh-my-pi/pi-coding-agent/session/session-manager';
import type { AgentSession } from '@oh-my-pi/pi-coding-agent';
import { richTextToLlmText } from '@oh-my-pi/pi-coding-agent/atoms';
import { normalizeModelContextImages } from '@oh-my-pi/pi-coding-agent/utils/image-loading';
import { convertResponsesInputContent } from '@oh-my-pi/pi-ai/providers/openai-shared';
import { prepareInput, type PreparedInput } from './input-media.ts';
import { SessionEvents } from './session-events.ts';

let root: string;
let manager: SessionManager;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'omp-input-'));
  const sessions = join(root, 'sessions');
  await mkdir(sessions);
  manager = SessionManager.create(root, sessions);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function session(...input: NonNullable<AgentSession['model']>['input']): AgentSession {
  return { sessionManager: manager, model: { api: 'openai-responses', input } } as AgentSession;
}

function locate(url: string, source = manager): string {
  const path = InternalUrlRouter.instance().locateSync(url, {
    localProtocolOptions: {
      getArtifactsDir: () => source.getArtifactsDir(), getSessionId: () => source.getSessionId(),
    },
  });
  if (!path) throw new Error('原生 local:// 无法解析该会话文件');
  return path;
}

function promptText(value: PreparedInput): string {
  return richTextToLlmText(value.options.richText ?? value.message);
}

it('并行准备互不串用的排队粘贴；原文不进入模型正文，重开后 SDK 仍能读取', async () => {
  const original = ['不同内容\n'.repeat(100), '第二次粘贴\r\n'.repeat(100)];
  const outputs = await Promise.all(original.map(text => prepareInput(session('text'), {
    message: '读取粘贴文件', streamingBehavior: 'followUp', attachments: [{ kind: 'paste', mode: 'file', text }],
  })));
  const urls = outputs.map(output => promptText(output).match(/local:\/\/paste-[\w-]+\.md/)?.[0] ?? '');
  expect(urls[0]).not.toBe(urls[1]);
  const file = manager.getSessionFile()!;
  manager.appendMessage({ role: 'user', timestamp: Date.now(), content: promptText(outputs[0]!) });
  manager.appendMessage({ role: 'assistant', timestamp: Date.now(), api: 'openai-completions', provider: 'fixture',
    model: 'fixture', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    content: [{ type: 'text', text: '已读取' }], stopReason: 'stop' });
  await manager.flush();
  await manager.close();
  const opened = await SessionManager.open(file, undefined, undefined, { throwIfMissing: true });
  try {
    for (const [i, output] of outputs.entries()) {
      expect(promptText(output)).toContain('读取粘贴文件');
      expect(promptText(output)).not.toContain(original[i]!);
      expect(await readFile(locate(urls[i]!, opened), 'utf8')).toBe(original[i]!);
    }
  } finally {
    await opened.close();
  }
});

it('不把 SDK 识别的疑似秘密写入会话文件或出错文案', async () => {
  const token = 'Bearer ' + 'abcdefghijklmnopqrstuvwxyz1234567890';
  const text = `Authorization: ${token}\n${'正文\n'.repeat(100)}`;
  await expect(prepareInput(session('text'), { message: '使用附件', attachments: [{ kind: 'paste', mode: 'file', text }] }))
    .rejects.toThrow('粘贴包含疑似秘密');
  expect(await listLocalFiles({
    getArtifactsDir: () => manager.getArtifactsDir(), getSessionId: () => manager.getSessionId(),
  })).toEqual([]);
});

it('真实 PNG 交付可解码图片，SDK 会缩放上下文而不改变会话原件；文本模型仅收到引用', async () => {
  const tiny = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==', 'base64');
  const original = await new Bun.Image(tiny).resize(2400, 300, { fit: 'fill' }).png().bytes();
  const path = join(root, '红色.png');
  await writeFile(path, original);
  const params = { message: '查看图片', attachments: [{ kind: 'image' as const, name: '红色.png', path }] };
  const visible = await prepareInput(session('text', 'image'), params);
  const context = await normalizeModelContextImages(visible.options.images, { autoResize: true });
  const block = context?.[0];
  expect(block?.type).toBe('image');
  expect((await new Bun.Image(Buffer.from(block!.data, 'base64')).metadata()).width).toBeLessThan(2400);
  expect(visible.receipts?.[0]).toMatchObject({ kind: 'image', name: '红色.png', delivery: 'original' });

  const fallback = await prepareInput(session('text'), params);
  expect(fallback.options.images).toBeUndefined();
  expect(promptText(fallback)).toContain('当前模型不支持图片');
  expect(fallback.receipts?.[0]).toMatchObject({ kind: 'image', delivery: 'reference' });
  await rm(path);
  for (const result of [fallback, visible]) {
    const ref = result.receipts?.[0]?.ref!;
    expect(ref).toMatch(/^local:\/\/attached-image-/);
    expect((await readFile(locate(ref))).equals(Buffer.from(original))).toBe(true);
  }
});

it('首尾和相邻图片使用原生引用；重复原件共享真实图片块，非视觉只在原位发路径', async () => {
  const path = join(root, '位置.png');
  await writeFile(path, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==', 'base64'));
  const message = '甲🙂乙#1';
  const params = { message, attachments: [{ kind: 'image' as const, path, name: '位置.png' }],
    imagePositions: [0, 3, 3, message.length].map(offset => ({ index: 0, offset })) };
  const native = await prepareInput(session('text', 'image'), params);
  const wire = promptText(native);
  expect(wire.replace(/<IMG id="1" size="1x1" path="local:\/\/attached-image-[\w.-]+"\/>/g, '◈')).toBe('◈甲🙂◈◈乙#1◈');
  expect(native.options.images).toHaveLength(1);
  expect(native.receipts?.map(({ offset }) => offset)).toEqual([0, 3, 3, 6]);
  expect(new Set(native.receipts?.map(({ ref }) => ref)).size).toBe(1);

  const fallback = await prepareInput(session('text'), params);
  expect(fallback.options.images).toBeUndefined();
  expect(promptText(fallback).replace(/附件（图片）：local:\/\/attached-image-[\w.-]+（[^）]+）/g, '◈')).toBe('◈甲🙂◈◈乙#1◈');
  const only = await prepareInput(session('text', 'image'), { ...params, message: '', imagePositions: [{ index: 0, offset: 0 }] });
  expect(promptText(only)).toMatch(/^<IMG [^>]+\/>$/u);
  await expect(prepareInput(session('text'), { ...params, imagePositions: [{ index: 0, offset: 2 }] })).rejects.toThrow('图片位置');
});

it('折叠正文和 XML 包裹沿用 SDK 的富文本输出', async () => {
  const incoming = '原文\n@other.js\n';
  const value = await prepareInput(session('text'), { message: '', attachments: [
    { kind: 'paste', mode: 'xml', text: incoming },
    { kind: 'paste', mode: 'inline', text: '!echo 仅为文本' },
  ] });
  expect(promptText(value)).toContain(`<ATT id="1">\n${incoming}\n</ATT>`);
  expect(promptText(value)).toContain('!echo 仅为文本');
  expect(value.options.expandPromptTemplates).toBe(false);
});

const hasFfmpeg = Boolean(Bun.which('ffmpeg') && Bun.which('ffprobe'));

it.skipIf(!hasFfmpeg)('真实 FLAC 转码、WebM 音轨识别和 MP4 抽帧都保留可读取原件', async () => {
  const fixtures = [
    { kind: 'audio' as const, name: '音轨.flac', args: ['-f', 'lavfi', '-i', 'sine=frequency=540:duration=1', '-c:a', 'flac'] },
    { kind: 'video' as const, name: '仅音轨.webm', args: ['-f', 'lavfi', '-i', 'sine=frequency=330:duration=1', '-c:a', 'libopus'] },
    { kind: 'video' as const, name: '视频.mp4', args: ['-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=12:d=2', '-c:v', 'mpeg4'] },
  ];
  const attachments = fixtures.map(({ args, name, kind }) => {
    const path = join(root, name);
    const fixture = Bun.spawnSync([Bun.which('ffmpeg')!, '-v', 'error', ...args, path]);
    expect(fixture.exitCode).toBe(0);
    return { kind, name, path };
  });
  const value = await prepareInput(session('text', 'image', 'audio'), { message: '查看媒体', attachments });
  expect(value.options.audios?.map(audio => audio.mimeType)).toEqual(['audio/mp4', 'audio/webm']);
  const wire = convertResponsesInputContent(value.options.audios!, true, false, false, true);
  expect(wire?.map(block => block.type)).toEqual(['input_audio', 'input_audio']);
  expect(value.options.images?.length).toBe(1);
  const preview = value.options.images?.[0];
  expect((await new Bun.Image(Buffer.from(preview!.data, 'base64')).metadata()).width).toBeGreaterThan(320);
  expect(value.receipts?.map(item => [item.kind, item.delivery])).toEqual([
    ['audio', 'preview'], ['audio', 'original'], ['video', 'preview'],
  ]);
  expect(promptText(value)).toContain('未发送视频原件');
  for (const [i, asset] of (value.receipts ?? []).entries()) {
    expect((await readFile(locate(asset.ref!))).equals(await readFile(attachments[i]!.path))).toBe(true);
  }
  const completions = { sessionManager: manager, model: { api: 'openai-completions', input: ['text', 'audio'] } } as AgentSession;
  const fallback = await prepareInput(completions, { message: '查阅录音', attachments: [attachments[0]!] });
  expect(fallback.options.audios).toBeUndefined();
  expect(fallback.receipts?.[0]?.delivery).toBe('reference');
  expect(promptText(fallback)).toContain('当前模型不支持直接接收音频');
}, 20_000);

it('SessionEvents 投影用户消息时裁去附件分隔产生的末尾空行，保留内部换行与助手原文', () => {
  const events = new SessionEvents(root);
  const userEnd = events.map({
    type: 'message_end',
    message: {
      role: 'user',
      timestamp: 1,
      content: [
        { type: 'text', text: '第一行\n\n第二行' },
        { type: 'text', text: '\n\n' },
        { type: 'image', data: 'abc', mimeType: 'image/png' },
        { type: 'text', text: '\n\n   \n' },
      ],
    },
  } as never);
  expect(userEnd).toEqual({
    type: 'message_end',
    role: 'user',
    payload: { text: '第一行\n\n第二行' },
  });

  const assistantEnd = events.map({
    type: 'message_end',
    message: {
      role: 'assistant',
      timestamp: 2,
      content: [{ type: 'text', text: '回复正文\n\n' }],
    },
  } as never);
  expect(assistantEnd).toEqual({
    type: 'message_end',
    role: 'assistant',
    payload: { text: '回复正文\n\n' },
  });
});
