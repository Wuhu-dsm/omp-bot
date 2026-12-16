/** 手动发送必须把本机动作和模型消息分开，附件与改发不能继承上一份命令。 */
import { expect, test } from 'bun:test';
import { historyTurns, reduceEvents } from './reduce';
import { localIntent, sendInput } from './input';
import type { Draft, ModelSummary, Turn } from '../model';
import type { LocalShellFact } from '@omp-bot/protocol';

const model: ModelSummary = { provider: 'p', id: 'm', name: '普通模型', contextWindow: 4096, reasoning: false, efforts: [], speeds: [] };
const draft: Draft = { text: '!!git status', model, files: [], choices: {}, permission: 'yolo' };
const fact: LocalShellFact = { id: 'command-1', command: 'git status', started: 8, ended: 9, mode: 'private', cwd: 'D:/示例', status: 'succeeded', output: '干净', exitCode: 0 };

test('手动本机动作必须有命令，正文内部标点、改发和普通文字不携带执行授权', () => {
  expect(localIntent('!git status')).toBe('context');
  expect(localIntent('!!git status')).toBe('private');
  expect(localIntent('说明\n!!git status')).toBeUndefined();
  expect(localIntent('  !git status')).toBeUndefined();
  expect(localIntent('!  ')).toBeUndefined();
  expect(localIntent('!!')).toBeUndefined();
  expect(sendInput(draft, '!!git status').localBash).toBeUndefined();
  expect(sendInput(draft).localBash).toBe('private');
});

test('附件凭据独立传递，正文不拼未受权路径，改发不带当前草稿的附件', () => {
  const files: Draft['files'] = [{ id: 'a', kind: 'image', name: '月面.png', displayPath: 'D:/只显示', thumbnail: 'data:image/png;base64,NOT_REAL' }];
  const input = { ...draft, text: '查看图像', files };
  expect(sendInput(input).message).toBe('查看图像');
  expect(sendInput(input).assets).toEqual([{ id: 'a', kind: 'image', name: '月面.png' }]);
  expect(sendInput(input, '历史稿').assets).toBeUndefined();
  expect(() => sendInput({ ...draft, files })).toThrow(/附件/);
});

test('终态取代临时输出，冷重开后不混入下一轮的用户消息或助手正文', () => {
  const turn: Turn = { id: 't', user: '', blocks: [], started: 1 };
  const live = reduceEvents(turn, [{ type: 'local_shell', localShell: { ...fact, output: '干', status: 'running' } },
    { type: 'local_shell', localShell: fact }], 9);
  expect(live.localShell).toEqual(fact);
  const [cmd, reply] = historyTurns([{ role: 'localShell', text: '', localShell: fact }, { role: 'user', text: '你好' }, { role: 'assistant', text: '已收到' }]);
  expect(cmd.localShell).toEqual(fact);
  expect(cmd.blocks).toEqual([]);
  expect(reply.user).toBe('你好');
  expect(reply.blocks).toEqual([{ kind: 'text', text: '已收到' }]);
});
