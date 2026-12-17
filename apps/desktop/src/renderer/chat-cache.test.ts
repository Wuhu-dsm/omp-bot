import { expect, test } from 'bun:test';
import type { Chat, Draft, Workbench } from './model';
import { catalogScopeChanged, evictColdTurns, removeRecentChat, touchRecentChat } from './chat-cache';

const draft: Draft = { choices: {}, permission: 'yolo', files: [], text: '' };

function makeChat(id: string, overrides: Partial<Chat> = {}): Chat {
  return {
    id,
    cwd: 'D:\\work\\repo',
    name: 'repo',
    path: `D:\\agent\\sessions\\${id}.jsonl`,
    title: id,
    pinned: false,
    updated: 1,
    requests: [],
    queue: [],
    running: false,
    paused: false,
    draft,
    turns: [{ id: `t-${id}`, started: 1, user: 'hi', blocks: [] }],
    ...overrides,
  };
}

test('仅回收超出上限且最久未访问的非活跃已持久化冷历史 turns，保护活跃、运行中、热内核与未落盘会话', () => {
  const order: string[] = [];
  touchRecentChat(order, 'c1');
  touchRecentChat(order, 'c2');
  touchRecentChat(order, 'c3');
  touchRecentChat(order, 'c1'); // c1 刷新为最新
  expect(order).toEqual(['c2', 'c3', 'c1']);

  const chats: Chat[] = [
    makeChat('c1'),
    makeChat('c2'),
    makeChat('c3'),
    makeChat('active'),
    makeChat('running', { running: true }),
    makeChat('unpersisted', { path: undefined }),
    makeChat('warm', { tab: { tabId: 't1', cwd: 'D:\\work\\repo', status: 'ready', runtimeEpoch: 1, pid: 1, sessionPath: null, isStreaming: false, lastActiveAt: 1 } }),
  ];

  const trimmed = evictColdTurns(chats, 'active', order, 1);
  expect(trimmed).toBeDefined();
  const byId = new Map(trimmed!.map(c => [c.id, c]));
  expect(byId.get('c2')?.turns).toBeUndefined();
  expect(byId.get('c3')?.turns).toBeUndefined();
  expect(byId.get('c1')?.turns).toBeDefined();
  expect(byId.get('active')?.turns).toBeDefined();
  expect(byId.get('running')?.turns).toBeDefined();
  expect(byId.get('unpersisted')?.turns).toBeDefined();
  expect(byId.get('warm')?.turns).toBeDefined();

  // 未超上限不产生新数组
  expect(evictColdTurns(trimmed!, 'active', order, 1)).toBeUndefined();
  removeRecentChat(order, 'c1');
  expect(order).toEqual(['c2', 'c3']);
});

test('catalogScopeChanged 忽略纯流式 turns 更新，仅在归属范围变化时触发', () => {
  const c1 = makeChat('c1');
  const base = { active: 'c1', project: { cwd: 'D:\\work\\repo', name: 'repo' }, chats: [c1] } as Workbench;
  const streaming = { ...base, chats: [{ ...c1, turns: [...c1.turns!] }] } as Workbench;
  expect(catalogScopeChanged(streaming, base)).toBe(false);

  const bound = { ...base, chats: [{ ...c1, path: 'D:\\agent\\sessions\\new.jsonl' }] } as Workbench;
  expect(catalogScopeChanged(bound, base)).toBe(true);
});
