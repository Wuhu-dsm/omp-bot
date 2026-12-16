import { expect, test } from 'bun:test';
import type { Chat, Turn } from '../model';
import { searchGroups } from '../panels/search-data';
import { bindMigration, canEdit, commitEdit, messageEdit, reconcilePath } from './edit';

function conversation(): Chat {
  return {
    id: 'chat', name: '项目', cwd: '/project', title: '主题', path: '/path', updated: 1,
    running: false, pinned: false, paused: true, requests: [], queue: [],
    draft: { text: '输入中', files: [{ kind: 'file', id: 'file1', name: '文稿' }], choices: {}, selection: [0, 2, 'forward'], permission: 'yolo' },
    turns: [
      { id: 'a', user: '相同', userEntry: 'u1', anchorId: 'a1', started: 1, blocks: [{ kind: 'text', text: '甲' }] },
      { id: 'b', user: '相同', userEntry: 'u2', anchorId: 'u2', started: 2, ended: 5, settlementId: 'b2',
        vote: 'down', answerVotes: { 1: 'up' }, usage: { input: 100, output: 20 }, blocks: [
          { kind: 'text', text: '先回答' }, { kind: 'answers', rows: [{ title: '选择', text: '乙' }] },
          { kind: 'user', userEntry: 's1', text: '相同' }, { kind: 'text', text: '旧后缀' },
        ] },
      { id: 'c', user: '末条', userEntry: 'u3', started: 6, blocks: [] },
    ],
  };
}
const next: Turn = { id: 'new', user: '新消息', started: 20, blocks: [] };

test('首、中、末条只替换选中位置之后的路径，原有草稿和独立分支不变', () => {
  for (const [index, id] of ['a', 'b', 'c'].entries()) {
    const source = conversation();
    const editing = messageEdit(source, id)!;
    expect(editing.target).toBe(`u${index + 1}`);
    const applied = { ...source, ...commitEdit({ ...source, editing }, next, { type: 'edit_committed', userEntryId: 'sent' }) };
    expect(applied.turns!.map(t => t.userEntry)).toEqual([...['u1', 'u2'].slice(0, index), 'sent']);
    expect(source.turns!.map(t => t.id)).toEqual(['a', 'b', 'c']);
    expect(applied.draft).toBe(source.draft);
    expect(applied.paused).toBeTrue();
    expect(applied.editing).toBeUndefined();
  }
});

test('改插话保留先前回执和独立结算锚点，不带原轮尾的评价、用量与耗时', () => {
  const source = conversation();
  const editing = messageEdit(source, 'b', 2)!;
  expect(editing.target).toBe('s1');
  const result = commitEdit({ ...source, editing }, next, {
    type: 'edit_committed', userEntryId: 'sent', partialSettlementId: 'prefix',
  });
  expect(result.turns![1]).toEqual({ id: 'b', user: '相同', userEntry: 'u2', anchorId: 'u2',
    settlementId: 'prefix', started: 2, ended: 2, replayed: true, blocks: source.turns![1].blocks.slice(0, 2) });
  expect(result.turns!.at(-1)?.userEntry).toBe('sent');
});

test('同一文本的另一条历史不可接收未确认的编辑稿，核对旧路径时则保留', () => {
  const chat = conversation();
  chat.editing = { ...messageEdit(chat, 'b', 2)!, text: '还没确认' };
  const original = conversation().turns!;
  original[1].blocks.shift();
  expect(reconcilePath(chat, original).editing).toEqual({ ...chat.editing, blockIndex: 1 });
  expect(reconcilePath(chat, [original[0], { ...next, userEntry: 'other', user: '相同' }]).editing).toBeUndefined();
});

test('旧日志只接受相同快照下的真实消息序号，不用显示序号', () => {
  const chat = conversation();
  chat.turns![1].userEntry = { snapshot: 'before', messageIndex: 8 };
  chat.editing = messageEdit(chat, 'b');
  const entries = [{ messageIndex: 1, entryId: 'wrong' }, { messageIndex: 8, entryId: 'right' }];
  const migrated = bindMigration(chat, { snapshot: 'before', entries });
  expect(migrated.turns![1].userEntry).toBe('right');
  expect(migrated.editing?.target).toBe('right');
  expect(bindMigration(chat, { snapshot: 'changed', entries }).editing?.target).toEqual(chat.editing!.target);
});

test('会话整体运行、待答、写保护和未清作业均不可改发，暂停待发不妨碍编辑', () => {
  const chat = conversation();
  expect(canEdit(chat)).toBeTrue();
  for (const state of [{ running: true }, { blocked: 'offline' }, { blocked: 'unknown' },
    { requests: [{ kind: 'ui_request', tabId: 'chat', runtimeEpoch: 1, requestId: 'q', request: { method: 'input' } }] },
    { jobs: { known: false, pendingDelivery: 0, running: 0 } }, { jobs: { known: true, pendingDelivery: 1, running: 0 } },
    { jobs: { known: true, pendingDelivery: 0, running: 1 } }] satisfies Partial<Chat>[]) {
    expect(canEdit({ ...chat, ...state })).toBeFalse();
  }
});

test('已加载会话不回退到迟到的冷读旧摘录，仍可命中独立标题、项目和新正文', () => {
  const chat = conversation();
  const search = (query: string) => searchGroups({ scope: 'sessions', query, chats: [chat],
    theme: 'dark', files: [], projects: [], project: '', cold: [{ matchSource: 'transcript', snippet: '旧后缀',
      session: { sessionPath: chat.path!, sessionId: 's', cwd: chat.cwd, title: chat.title, createdAt: '', updatedAtMs: 1, sizeBytes: 1 } }] });
  const editing = messageEdit(chat, 'b')!;
  Object.assign(chat, commitEdit({ ...chat, editing }, next, { type: 'edit_committed', userEntryId: 'sent' }));
  expect(search('旧后缀')).toEqual([]);
  expect(search('新消息')[0].rows[0].snippet).toBe('新消息');
  for (const query of ['主题', '项目']) expect(search(query)[0].rows[0]).toMatchObject({ chatId: chat.id, snippet: undefined });
  chat.turns = undefined;
  expect(search('旧后缀')[0].rows[0].snippet).toBe('旧后缀');
});
