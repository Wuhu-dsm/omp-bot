/** 用同步订阅模拟侧栏在每一帧依据项目归集会话。 */
import { expect, test } from 'bun:test';
import { createStore } from 'zustand/vanilla';
import type { Workbench } from './model';
import { worktreeActions } from './worktree-actions';

test('迁移历史与新项目同时发布，等待偏好时也不会丢失活动会话', async () => {
  const source = { cwd: 'C:/repo', name: 'repo' };
  const target = { cwd: 'C:/other', name: 'other' };
  const current = { ...source, path: 'a/session.jsonl', id: 'one', queue: [], requests: [], draft: { text: '/wt other' } };
  const initial = { chats: [current], projects: [source], project: source, active: current.id,
    client: { prefs: { async get() { return {}; } }, workspace: {
      async repository() { return { head: 'main', branches: ['main'], trees: [] }; },
      async createWorktree() { return { cwd: target.cwd, sessionPath: 'b/session.jsonl', branch: 'other' }; },
    } } } as unknown as Workbench;
  const { getState: get, setState: set, subscribe } = createStore<Workbench>(() => initial);
  const orphans: string[] = [];
  subscribe(({ chats, projects }) => {
    for (const chat of chats) if (!projects.some(item => item.cwd === chat.cwd)) orphans.push(chat.cwd);
  });
  const { actions } = worktreeActions({ client: initial.client, get, set, project: () => target, drafts: new Map(),
    change: (id, patch) => set(s => ({ chats: s.chats.map(chat => chat.id === id ? { ...chat, ...patch } : chat) })) });
  await actions.moveWorktree('other');
  expect(orphans).toEqual([]);
  expect(get().chats.find(chat => chat.id === get().active)).toMatchObject({ ...target, path: 'b/session.jsonl', draft: { text: '' } });
});
