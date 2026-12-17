import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import type { EventBody, ReadFacts, ToolEventPayload } from '@omp-bot/protocol';
import { fileReference, plainReferences, recordReferences } from '@omp-bot/protocol';
import { PreviewFiles } from './preview-files';

test('回复中的 Windows 路径、行号与本地链接不吞掉标点或混淆网址', () => {
  const path = String.raw`C:\Users\Administrator\Downloads\PS5\index.html`;
  const paths = new Set<string>();
  recordReferences(`页面位于 \`${path}\`，说明在 [说明](docs/%E4%B8%AD%E6%96%87%20A.md#L2)。另见 src/index.ts:42。`, paths);
  expect(paths.has(path)).toBe(true);
  expect(paths.has('docs/中文 A.md')).toBe(true);
  expect(paths.has('src/index.ts')).toBe(true);
  expect(fileReference('夜航 计划/valley.svg')?.path).toBe('夜航 计划/valley.svg');
  expect(fileReference('test file.txt')?.path).toBe('test file.txt');
  expect(fileReference('file:///C:/PS%205/index.html')?.path).toBe('C:/PS 5/index.html');
  expect(fileReference('src/a.ts#L4-L9')).toMatchObject({ path: 'src/a.ts', start: 4, end: 9 });
  for (const raw of ['prefers-reduced-motion', 'B', '1.25', 'https://example.org/a.html', 'mailto:a@b.com',
    'file://host/share/a.md', '//host/share/a.md', String.raw`\\server\share\file.txt`, 'javascript:run()', 'test.txt:secret']) {
    expect(fileReference(raw)).toBeUndefined();
  }
});

test('分支和工作区保留原文，只有明确的文件及其行号可被识别和登记', () => {
  const root = String.raw`D:\AI-STUDY\omp-bot`;
  const path = 'docs/plans/foo.md';
  const text = `\`origin/dev\`、\`${root}\`、[工作区](${root})、origin/dev 和 ${root}。` +
    `方案：${path}#L2-L3；\`Makefile\`；说明在 [指南](docs/README)。`;
  for (const reference of ['origin/dev', 'origin/release/v1.2', root, './docs', 'file:///D:/AI-STUDY/omp-bot', 'docs/archive.v1/']) {
    expect(fileReference(reference)).toBeUndefined();
    expect(fileReference(reference, true)).toBeUndefined();
  }
  expect([...plainReferences(`origin/dev、${root}、详见${path}#L2-L3、./文档/README、foo.md:7。`)].map(match => match.ref)).toEqual([
    { path, start: 2, end: 3 }, { path: './文档/README' }, { path: 'foo.md', start: 7 },
  ]);
  const paths = new Set<string>();
  recordReferences(text, paths);
  expect(paths).toEqual(new Set([path, 'Makefile', 'docs/README']));
});

test('批量识别只返回本会话的真实文件，技术名不设黑名单，工具完成后复核命中和未命中', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omp-references-'));
  try {
    const files = new PreviewFiles();
    const other = join(root, '另一会话');
    const page = join(root, '离线演示.html');
    await Promise.all([mkdir(other), mkdir(join(root, 'folder.js')), writeFile(page, ''),
      writeFile(join(root, 'package.json'), '{}'), writeFile(join(root, 'private.txt'), ''),
      writeFile(join(root, 'entry.ts'), 'export {};')]);
    await writeFile(join(other, 'Three.js'), '真实文件');
    const live = files.session('live', root, 'history');
    recordReferences(`Three.js、Node.js、\`Vue.js\`、package.json、folder.js、\`nul.txt\`、./entry.ts:42、\`${page}\``, live.paths);
    recordReferences('Three.js、package.json', files.session('other', other).paths);
    const paths = ['Three.js', 'Node.js', 'Vue.js', 'folder.js', 'private.txt', 'nul.txt', 'package.json',
      'package.json', './entry.ts', page];
    expect(await files.existing('unknown', paths)).toEqual([]);
    expect(await files.existing('live', paths)).toEqual(['package.json', './entry.ts', page]);
    expect(await files.existing('other', paths)).toEqual(['Three.js']);
    await writeFile(join(root, 'Three.js'), '新文件');
    await rm(join(root, 'package.json'));
    await expect(files.read({ chatId: 'live', path: 'package.json' })).rejects.toThrow();
    files.record('live', { type: 'tool_end', toolName: 'bash' });
    expect(await files.existing('history', paths)).toEqual(['Three.js', './entry.ts', page]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('受支持的只读协议文件按会话根解析并隔离，缺失、越界和非协议均不升级', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'omp-protocol-files-')));
  try {
    const cwd = join(root, 'ws');
    const agentDir = join(root, 'agent');
    const sessionA = join(agentDir, 'sessions', 'a.jsonl');
    const sessionB = join(agentDir, 'sessions', 'b.jsonl');
    const localA = join(agentDir, 'sessions', 'a', 'local');
    const skillDir = join(cwd, '.omp', 'skills', 'tdd');
    const ruleDir = join(agentDir, 'rules');
    await Promise.all([
      mkdir(join(localA, 'plans'), { recursive: true }),
      mkdir(skillDir, { recursive: true }),
      mkdir(ruleDir, { recursive: true }),
    ]);
    await Promise.all([
      writeFile(sessionA, '{"type":"session","id":"sess-a"}\n'),
      writeFile(sessionB, '{"type":"session","id":"sess-b"}\n'),
      writeFile(join(localA, 'temp .txt'), ''),
      writeFile(join(localA, 'plans', 'note.md'), '第一行\n第二行\n第三行\n'),
      writeFile(join(agentDir, 'sessions', 'a', 'scout-1.md'), '# 子代理结果\n'),
      writeFile(join(skillDir, 'SKILL.md'), '# TDD Skill\n'),
      writeFile(join(ruleDir, 'ts-style.md'), '# TS Rule\n'),
      writeFile(join(root, 'outside.txt'), 'secret'),
    ]);

    expect(fileReference('local://temp .txt')).toEqual({ path: 'local://temp .txt' });
    expect(fileReference('local:/temp .txt')).toEqual({ path: 'local://temp .txt' });
    expect(fileReference('local://plans/note.md:raw:2-3')).toEqual({ path: 'local://plans/note.md', start: 2, end: 3 });
    expect(fileReference('local://temp%20.txt', true)).toEqual({ path: 'local://temp .txt' });
    expect(fileReference('local://temp%2520.txt', true)?.path).toBe('local://temp%20.txt');
    expect(fileReference('local://plans/note.md:2-3:raw')).toEqual({ path: 'local://plans/note.md', start: 2, end: 3 });
    expect(fileReference('local://%2e%2e/outside.txt')).toBeUndefined();
    expect(fileReference('local://%5c%5chost%5cfile')).toBeUndefined();
    expect(fileReference('local://')).toBeUndefined();
    expect(fileReference('local://plans/')).toBeUndefined();
    expect(fileReference('ssh://host/etc/passwd')).toBeUndefined();
    expect(fileReference('mcp://server/item')).toBeUndefined();

    const files = new PreviewFiles();
    const a = files.session('tab-a', cwd, sessionA);
    const b = files.session('tab-b', cwd, sessionB);
    const reply = '已创建 `local://temp .txt`，另见 local://plans/note.md:2-3、`local://temp.txt`、`local://../outside.txt`、' +
      '`skill://tdd`、`rule://ts-style`、`agent://scout-1`、`agent://all`。';
    recordReferences(reply, a.paths);
    recordReferences('`local://temp .txt`', b.paths);
    expect(await files.existing('tab-a', ['skill://tdd', 'rule://ts-style', 'agent://scout-1'])).toEqual([]);
    a.bindLinks([
      { uri: 'skill://tdd', path: join(skillDir, 'SKILL.md') },
      { uri: 'rule://ts-style', path: join(ruleDir, 'ts-style.md') },
      { uri: 'agent://scout-1', path: join(agentDir, 'sessions', 'a', 'scout-1.md') },
      { uri: 'skill://unmentioned', path: join(root, 'outside.txt') },
    ]);
    expect(await files.existing('tab-a', ['skill://unmentioned'])).toEqual([]);

    const candidates = [
      'local://temp .txt', 'local://plans/note.md', 'local://temp.txt', 'local://../outside.txt',
      'skill://tdd', 'rule://ts-style', 'agent://scout-1', 'agent://all',
    ];
    expect(await files.existing('tab-a', candidates)).toEqual([
      'local://temp .txt', 'local://plans/note.md', 'skill://tdd', 'rule://ts-style', 'agent://scout-1',
    ]);
    expect(await files.existing(sessionA, candidates)).toEqual([
      'local://temp .txt', 'local://plans/note.md', 'skill://tdd', 'rule://ts-style', 'agent://scout-1',
    ]);
    expect(await files.existing('tab-b', ['local://temp .txt'])).toEqual([]);

    expect(await files.read({ chatId: 'tab-a', path: 'local://temp .txt' })).toMatchObject({ kind: 'text', text: '', size: 0 });
    expect(await files.read({ chatId: 'tab-a', path: 'skill://tdd' })).toMatchObject({ kind: 'text', text: '# TDD Skill\n' });
    expect(await files.read({ chatId: 'tab-a', path: 'rule://ts-style' })).toMatchObject({ kind: 'text', text: '# TS Rule\n' });
    expect(await files.read({ chatId: 'tab-a', path: 'agent://scout-1' })).toMatchObject({ kind: 'text', text: '# 子代理结果\n' });
    await expect(files.read({ chatId: 'tab-a', path: 'local://temp.txt' })).rejects.toThrow();
    await expect(files.read({ chatId: 'tab-a', path: 'local://../outside.txt' })).rejects.toThrow();
    files.session('tab-a', cwd, sessionB);
    expect(await files.existing('tab-a', candidates)).toEqual([]);
    expect(await files.existing(sessionA, ['local://temp .txt'])).toEqual(['local://temp .txt']);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('流式识别不把半截路径永久授权，完整路径按最终回复登记', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omp-partial-'));
  try {
    const files = new PreviewFiles();
    files.session('chat', root);
    await Promise.all(['view.js', 'view.jsx'].map(path => writeFile(join(root, path), path)));
    const check = () => files.existing('chat', ['view.js', 'view.jsx']);
    files.record('chat', { type: 'message_delta', deltaKind: 'text', delta: '查看 view.js' });
    expect(await check()).toEqual(['view.js']);
    files.record('chat', { type: 'message_delta', deltaKind: 'text', delta: 'x。' });
    expect(await check()).toEqual(['view.jsx']);
    files.record('chat', { type: 'message_end', role: 'assistant' });
    expect(await check()).toEqual(['view.jsx']);
    await expect(files.read({ chatId: 'chat', path: 'view.js' })).rejects.toThrow('当前会话');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('实时、冷读和工具引用按会话隔离，同名文件不串目录；拒绝未登记目标、目录和设备', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omp-files-'));
  try {
    const files = new PreviewFiles();
    const path = '说明.txt';
    const target = { chatId: 'a', path };
    for (const id of ['a', 'b']) {
      const cwd = join(root, id);
      await mkdir(cwd);
      await writeFile(join(cwd, path), `来自 ${id}`);
      files.session(id, cwd);
    }
    const other = join(root, '额外 # 页面.html');
    await writeFile(other, '<h1>外部文件</h1>');
    files.record('a', { type: 'message_delta', deltaKind: 'text', delta: '已生成 `说明' });
    files.record('a', { type: 'message_delta', deltaKind: 'text', delta: '.txt`。' });
    expect(await files.read(target)).toMatchObject({ kind: 'text', text: '来自 a' });
    files.record('a', { type: 'message_end', role: 'assistant', payload: { text: `已生成 \`说明.txt\`。[网页](${pathToFileURL(other).href})` } });
    expect(await files.read({ ...target, path: fileReference(pathToFileURL(other).href)!.path })).toMatchObject({ text: '<h1>外部文件</h1>' });
    await expect(files.read({ chatId: 'b', path })).rejects.toThrow('当前会话');
    files.record('b', { type: 'tool_end', toolName: 'write', payload: { snapshot: { path, text: '旧内容' } } });
    expect(await files.read({ chatId: 'b', path })).toMatchObject({ text: '来自 b' });
    const cold = files.session('history', root);
    await mkdir(join(root, '目录.txt'));
    recordReferences('`a/说明.txt`、`origin/dev`、`./b`、`目录.txt`、`nul.txt`、`empty.dat`、`long.log`、`binary.bin`', cold.paths);
    const read = (path: string) => files.read({ chatId: 'history', path });
    expect(await read('a/说明.txt')).toMatchObject({ kind: 'text', text: '来自 a' });
    await expect(read('./b')).rejects.toThrow('当前会话');
    await expect(read('目录.txt')).rejects.toThrow('目录');
    await expect(read('nul.txt')).rejects.toThrow('当前会话');
    await expect(read('b/说明.txt')).rejects.toThrow('当前会话');
    await writeFile(join(root, 'empty.dat'), '');
    await writeFile(join(root, 'long.log'), '行\n'.repeat(12001));
    await writeFile(join(root, 'binary.bin'), Buffer.from([0, 1, 2, 3]));
    expect(await read('empty.dat')).toMatchObject({ kind: 'text', text: '' });
    expect(await read('long.log')).toMatchObject({ kind: 'large' });
    expect(await read('binary.bin')).toMatchObject({ kind: 'binary', size: 4 });
    await rm(join(root, 'a', path));
    await expect(files.locate(target)).rejects.toThrow();
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('实时和冷读只登记成功的普通本地读取凭据及写入、编辑快照', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'omp-read-grants-'));
  try {
    const files = new PreviewFiles();
    const cold = 'history';
    const live = 'tab';
    const path = '原文.txt';
    const media = '音频.wav';
    const target = '展示目标.txt';
    const text = '磁盘正文';
    await Promise.all([writeFile(join(cwd, path), text), writeFile(join(cwd, media), 'WAVE'),
      writeFile(join(cwd, target), '不授权')]);
    const snapshot = { path, text: '当次快照' };
    const local: ReadFacts = { source: 'file', result: 'lines', target };
    const read = (payload: ToolEventPayload): EventBody => ({ type: 'tool_end', toolName: 'read', payload });
    const history = files.session(cold, cwd);
    history.record(read({ snapshot }));
    files.session(live, cwd, cold);
    expect(await files.read({ chatId: live, path })).toMatchObject({ text });
    files.record(live, read({ read: { source: 'file', result: 'audio', target }, readPath: media }));
    expect(await files.read({ chatId: cold, path: media })).toMatchObject({ kind: 'audio' });

    for (const [name, event, allowed] of [
      ['本地快照', read({ read: local, snapshot }), path],
      ['仅展示目标', read({ read: local }), undefined],
      ['旧版无快照', read({ readPath: path }), undefined],
      ['非媒体也无快照', read({ read: local, readPath: path }), undefined],
      ['工具更新', { ...read({ read: local, snapshot }), type: 'tool_update' }, undefined],
      ['读取失败', { ...read({ read: local, snapshot }), isError: true }, undefined],
      ['读取拒绝', read({ read: local, snapshot, denied: true }), undefined],
      ['其他工具', { ...read({ snapshot }), toolName: 'bash' }, undefined],
      ['写入快照', { ...read({ snapshot }), toolName: 'write' }, path],
      ['编辑快照', { ...read({ snapshot }), toolName: 'edit' }, path],
      ['补丁单项', { ...read({ snapshot }), toolName: 'apply_patch' }, path],
      ['批量补丁', { ...read({ snapshots: [{ path: media, text: '' }, snapshot] }), toolName: 'apply_patch' }, path],
      ['批量编辑', { ...read({ snapshots: [snapshot] }), toolName: 'edit' }, path],
      ['补丁失败', { ...read({ snapshots: [snapshot] }), toolName: 'apply_patch', isError: true }, undefined],
      ['其他工具伪造批量快照', { ...read({ snapshots: [snapshot] }), toolName: 'bash' }, undefined],
      ['编辑失败', { ...read({ snapshot }), toolName: 'edit', isError: true }, undefined],
      ['写入拒绝', { ...read({ snapshot, denied: true }), toolName: 'write' }, undefined],
    ] as const satisfies readonly (readonly [string, EventBody, string | undefined])[]) {
      files.session(name, cwd);
      files.record(name, event);
      if (allowed) expect(await files.read({ chatId: name, path: allowed })).toMatchObject({ text });
      else await expect(files.read({ chatId: name, path })).rejects.toThrow('当前会话');
      await expect(files.read({ chatId: name, path: target })).rejects.toThrow('当前会话');
    }

    for (const facts of [
      { source: 'batch', result: 'batch' },
      { source: 'file', result: 'batch' },
      { source: 'local', result: 'image' },
      { source: 'directory', result: 'directory' },
      { source: 'archive', result: 'member' },
      { source: 'file', result: 'filter' },
      { source: 'file', result: 'answer' },
      { source: 'file', result: 'screenshot' },
      { source: 'file', result: 'frame' },
      { source: 'file', result: 'error' },
      { source: 'file', result: 'unknown' },
      { source: 'file' },
    ] satisfies ReadFacts[]) {
      const chatId = `${facts.source}/${facts.result}`;
      files.session(chatId, cwd).record(read({ read: { ...facts, target }, snapshot, readPath: media }));
      for (const denied of [path, media, target]) {
        await expect(files.read({ chatId, path: denied })).rejects.toThrow('当前会话');
      }
    }
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test('实时结算与冷读登记的已发送图片附件按会话授权预览，拒绝跨会话与越界协议', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omp-input-preview-'));
  try {
    const cwd = join(root, 'ws');
    const sessionA = join(root, 'sessions', 'a.jsonl');
    const sessionB = join(root, 'sessions', 'b.jsonl');
    const localA = join(root, 'sessions', 'a', 'local');
    await Promise.all([mkdir(cwd, { recursive: true }), mkdir(localA, { recursive: true })]);
    const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==', 'base64');
    await Promise.all([
      writeFile(sessionA, '{"type":"session","id":"a"}\n'),
      writeFile(sessionB, '{"type":"session","id":"b"}\n'),
      writeFile(join(localA, 'attached-image-live.png'), tinyPng),
      writeFile(join(localA, 'attached-image-cold.png'), tinyPng),
      writeFile(join(root, 'secret.png'), tinyPng),
    ]);

    const files = new PreviewFiles();
    files.session('tab-a', cwd, sessionA, 'a');
    files.session('tab-b', cwd, sessionB, 'b');

    // 实时 agent_end.settlement.inputs 登记 local:// 图片附件
    files.record('tab-a', {
      type: 'agent_end',
      settlement: {
        anchorId: 'u1',
        started: 1,
        ended: 2,
        inputs: [{
          entryId: 'u1',
          items: [
            { kind: 'image', name: '截图.png', delivery: 'original', ref: 'local://attached-image-live.png' },
            { kind: 'image', name: '伪造外链.png', delivery: 'reference', ref: join(root, 'secret.png') },
          ],
        }],
      },
    });
    const live = await files.read({ chatId: 'tab-a', path: 'local://attached-image-live.png' });
    expect(live).toMatchObject({ kind: 'image' });
    expect(live.kind === 'image' && live.src.startsWith('data:image/png;base64,')).toBe(true);
    await expect(files.read({ chatId: 'tab-b', path: 'local://attached-image-live.png' })).rejects.toThrow('当前会话');
    await expect(files.read({ chatId: 'tab-a', path: join(root, 'secret.png') })).rejects.toThrow('当前会话');

    // 冷读通过 registerInputs 登记 entry.recording.inputs
    const coldSession = files.session(sessionA, cwd, sessionA, 'a');
    coldSession.registerInputs([{
      entryId: 'u2',
      items: [{ kind: 'image', name: '历史图.png', delivery: 'original', ref: 'local://attached-image-cold.png' }],
    }]);
    const cold = await files.read({ chatId: sessionA, path: 'local://attached-image-cold.png' });
    expect(cold).toMatchObject({ kind: 'image' });
    expect(cold.kind === 'image' && cold.src.startsWith('data:image/png;base64,')).toBe(true);
  } finally { await rm(root, { recursive: true, force: true }); }
});
