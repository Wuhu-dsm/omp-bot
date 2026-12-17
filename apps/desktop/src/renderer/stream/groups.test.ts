import { expect, test } from 'bun:test';
import type { Block, Tool, Turn } from '../model';
import { reduceEvents } from '../runtime/reduce';
import { actionTitle, activeTools, groupSummary, segments, shortNames, splitSummary, toolEntries } from './groups';

function call(id: string, name = 'read', path = 'a.ts'): Tool {
  return { id, name, started: 1, args: { path }, status: 'success', output: '',
    read: name === 'read' ? { source: 'file', target: path } : undefined };
}
function row(tool: Tool): Block { return { kind: 'tool', tool }; }
const turn: Turn = { id: 'round', user: '检查', started: 1, blocks: [] };

test('Bash、Read、Write 连续执行；跳过空白、子轮及拒绝；补文、插话、回执和生成图原位断组', () => {
  const result = reduceEvents(turn, [
    { type: 'tool_start', toolName: 'bash', toolCallId: 'b' },
    { type: 'message_delta', delta: ' \n ' }, { type: 'message_end', role: 'assistant', payload: { text: '\n' } },
    { type: 'turn_end' }, { type: 'turn_start' }, { type: 'message_delta', deltaKind: 'thinking' },
    { type: 'tool_start', toolName: 'read', toolCallId: 'r' },
    { type: 'tool_start', toolName: 'write', toolCallId: 'deny' },
    { type: 'tool_end', toolCallId: 'deny', payload: { denied: true } },
    { type: 'tool_start', toolName: 'write', toolCallId: 'w' },
    { type: 'message_end', role: 'assistant', payload: { text: '正文' } },
    { type: 'tool_start', toolName: 'read', toolCallId: 'next' },
    { type: 'tool_end', toolCallId: 'b', payload: { exitCode: 3 } },
  ], 10);
  const blocks = [...result.blocks, { kind: 'user', text: '补充' } as const, row(call('s')),
    { kind: 'answers' as const, rows: [{ title: '问', text: '答' }] }, row(call('u')),
    { kind: 'answers' as const, rows: [{ title: '审批', text: '允许', operation: '读取' }] }, row(call('v')),
    row(call('img', 'generate_image')), row(call('last'))];
  const parts = segments(blocks);
  expect(parts.map(part => part.kind === 'group' ? part.tools.map(t => t.id) : part.index)).toEqual([
    ['b', 'r', 'w'], 4, ['next'], 6, ['s'], 8, ['u'], 10, ['v', 'img'], ['last'],
  ]);
  expect(parts[0]).toMatchObject({ id: 'b', tools: [{ status: 'error' }, { status: 'running' }, { status: 'running' }] });
});

test('检索、读取、写入、编辑与补丁统一留在同组平铺；正文、独立问答与子代理委派正常断组', () => {
  const failure = { ...call('failure'), status: 'error' as const };
  const blocks: Block[] = [
    row(call('g1', 'grep', '')),
    row(call('a')), { kind: 'text', text: ' \n' }, row(failure), row(call('b', 'Read')),
    row(call('bash', 'bash')), row(call('c')),
    { kind: 'answers', toolCallId: 'c', rows: [{ title: '审批', operation: '读取', text: '允许' }] },
    row(call('d')), row(call('e')),
    row(call('p1', 'apply_patch', '')),
    { kind: 'text', text: '继续。' }, row(call('f')),
    { kind: 'answers', rows: [{ title: '问题', text: '答复' }] }, row(call('g')),
    { kind: 'subagent-batch', batchId: 'delegation' }, row(call('h')), row(call('i')),
  ];
  expect(segments(blocks).map(part => part.kind === 'group'
    ? toolEntries(part.tools).map(entry => entry.id)
    : part.block.kind)).toEqual([
    ['g1', 'a', 'failure', 'b', 'bash', 'c', 'd', 'e', 'p1'], 'answers', 'text', ['f'],
    'answers', ['g'], 'subagent-batch', ['h', 'i'],
  ]);
});

test('分类计数涵盖 glob/ast_grep/web_search 搜索与 apply_patch/ast_edit 多文件改动并正确消歧短名', () => {
  const tools: Tool[] = [
    call('s1', 'glob', ''),
    call('s2', 'ast_grep', ''),
    call('s3', 'web_search', ''),
    {
      ...call('p1', 'apply_patch', ''),
      args: {},
      presentation: {
        kind: 'changes',
        total: 2,
        files: [
          { path: 'packages/host/src/index.ts', state: 'updated', snapshot: 0 },
          { path: 'packages/worker/src/index.ts', state: 'created', snapshot: 1 },
        ],
      },
    },
    {
      ...call('p2', 'ast_edit', ''),
      args: {},
      presentation: {
        kind: 'changes',
        total: 2,
        files: [
          { path: 'packages/host/src/index.ts', state: 'updated', snapshot: 0 },
          { path: 'packages/protocol/src/types.ts', state: 'updated', snapshot: 1 },
        ],
      },
    },
  ];
  expect(groupSummary(tools, false)).toEqual({ text: '搜索了 3 次，修改了 3 个文件', failures: 0 });
  const names = shortNames(tools.map(row));
  expect(names.get('p1\0packages/host/src/index.ts')).toBe('host/src/index.ts');
  expect(names.get('p1\0packages/worker/src/index.ts')).toBe('worker/src/index.ts');
  expect(names.get('p2\0packages/protocol/src/types.ts')).toBe('types.ts');
});

test('技能读取、思考与生图共用标题和组；成图独立于记录，后续执行另起一组', () => {
  const input = reduceEvents(turn, [
    { type: 'tool_start', toolName: 'read', toolCallId: 'guide', payload: { path: 'skill://image_generation' } },
    { type: 'tool_end', toolName: 'read', toolCallId: 'guide' },
    { type: 'message_delta', deltaKind: 'thinking', thinkingSummary: true, delta: '确定构图。' },
    { type: 'tool_start', toolName: 'generate_image', toolCallId: 'art', intent: '绘制月面' },
  ], 10);
  const [group] = segments(input.blocks);
  if (group.kind !== 'group' || !group.image) throw new Error('没有在原工具组中生成图片');
  expect(group.id).toBe('guide');
  expect(input.progress).toBeUndefined();
  expect(actionTitle(activeTools(group.tools).latest!)).toBe('正在生成图片');
  const images = [{ ref: 'moon', mimeType: 'image/png' }];
  const done = reduceEvents(input, [
    { type: 'tool_end', toolName: 'generate_image', toolCallId: 'art', payload: { generatedImages: images } },
    { type: 'tool_start', toolName: 'read', toolCallId: 'after' },
  ], 20);
  expect(segments(done.blocks)).toMatchObject([
    { id: 'guide', image: { generatedImages: images }, tools: [{ id: 'guide' }, { id: 'art' }] }, { id: 'after' },
  ]);
});

test('并发逆序、非零退出与重试：标题不被旧输出夺走，最近两项按终态挑选并按开始顺序排回', () => {
  const live = reduceEvents(turn, [
    ...['a', 'b', 'c', 'd', 'e'].map(id => ({ type: 'tool_start' as const, toolCallId: id, toolName: 'bash' })),
    { type: 'tool_end', toolCallId: 'd', payload: { exitCode: 0 } },
    { type: 'tool_end', toolCallId: 'c', payload: { exitCode: 0 } },
    { type: 'tool_end', toolCallId: 'a', payload: { exitCode: 7 } },
    { type: 'tool_update', toolCallId: 'b', payload: { delta: '迟到' } },
  ], 10);
  const [part] = segments(live.blocks);
  if (part.kind !== 'group') throw new Error('缺少工具组');
  expect(activeTools(part.tools).latest?.id).toBe('e');
  expect(activeTools(part.tools).recent.map(t => t.id)).toEqual(['a', 'b', 'c', 'e']);
  expect(groupSummary(part.tools, false)).toEqual({ text: '2 次未完成，执行了 2 条命令', failures: 1 });
  const [done] = segments(reduceEvents(live, [
    { type: 'tool_end', toolCallId: 'e' }, { type: 'tool_end', toolCallId: 'b' },
  ], 20).blocks);
  if (done.kind !== 'group') throw new Error('缺少工具组');
  expect(activeTools(done.tools).latest?.id).toBe('b');
  expect(groupSummary(done.tools, false)).toEqual({ text: '执行了 4 条命令', failures: 1 });
});

test('同名仅保留最短父路径，结构与分段共用目标，读写、目录、批量和来源各自计数', () => {
  const tools: Tool[] = [
    { ...call('folder'), read: { source: 'directory', target: 'C:\\root\\docs' } },
    call('1', 'read', 'C:\\root\\host\\lib\\package.json'), call('2', 'read', 'C:/root/worker/lib/package.json'),
    call('3', 'read', 'C:/root/app/package.json'),
    { ...call('4'), read: { source: 'file', target: 'a.ts', result: 'code' } },
    { ...call('5'), read: { source: 'file', target: 'a.ts', result: 'lines', ranges: [{ start: 1, end: 2 }] } },
    call('6', 'write'), call('7', 'edit'),
    { ...call('8'), read: { source: 'batch', targets: ['a.ts', 'b.ts'] } },
    { ...call('9'), read: { source: 'web', target: 'https://example.org/a/b', result: 'html' } },
    { ...call('10'), read: { source: 'git', target: 'git://status', result: 'resource' } },
  ];
  const names = shortNames(tools.map(row));
  expect([...names.values()]).toEqual(['docs/', 'host/lib/package.json', 'worker/lib/package.json', 'app/package.json',
    'a.ts', 'a.ts', 'a.ts', 'a.ts', 'example.org/b', 'git://status']);
  expect(groupSummary(tools, false).text).toBe('浏览了 1 个目录，读取了 4 个文件，修改了 1 个文件，批量读取 1 次，查看了 1 个网页，查看了 1 个资源');
  expect(actionTitle({ ...call('run'), status: 'running' }, 'a.ts')).toBe('正在读取 a.ts');
  expect(actionTitle({ ...call('run', 'bash'), status: 'running', intent: '检查依赖' })).toBe('检查依赖');
  expect(actionTitle({ ...call('run', 'bash'), intent: 'echo private', args: { command: 'echo private' } })).not.toContain('private');
});

test('Bash 成功组头只用意图或安全目标，失败与其他工具仍有状态', () => {
  const bash = { ...call('b', 'bash'), intent: 'Check desktop build' };
  expect(actionTitle(bash)).toBe(bash.intent);
  expect(actionTitle(call('b', 'bash'))).toBe('终端命令');
  expect(actionTitle({ ...bash, exitCode: 7 })).toBe('执行失败：Check desktop build');
  expect(actionTitle({ ...bash, name: 'eval' })).toBe('已完成：Check desktop build');
});

test('公开思考只提取独立标题，普通首句仅在服务商标记为摘要时提升', () => {
  expect(splitSummary('**Inspecting changes**\r\n\r\n下一步。', false)).toEqual({ heading: 'Inspecting changes', body: '下一步。' });
  expect(splitSummary('## 查看目录\n\n保留。', true)).toEqual({ heading: '查看目录', body: '保留。' });
  const text = 'Checking package.json. Next step.';
  expect(splitSummary(text, false)).toEqual({ heading: '', body: text });
  expect(splitSummary(text, true)).toEqual({ heading: 'Checking package.json.', body: 'Next step.' });
  expect(splitSummary('一句话。', true)).toEqual({ heading: '一句话。', body: '' });
  expect(splitSummary('  \n', false)).toEqual({ heading: '', body: '' });
  const sentence = '很长'.repeat(80) + '末尾。';
  expect(splitSummary(sentence + '其余内容', true)).toEqual({ heading: sentence, body: '其余内容' });
});
