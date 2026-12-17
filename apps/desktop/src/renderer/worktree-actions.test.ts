/** 用同步订阅模拟侧栏在每一帧依据项目归集会话。 */
import { expect, test } from 'bun:test';
import { createStore } from 'zustand/vanilla';
import type { Workbench } from './model';
import { partitionBootWorkspaces, resolveTargetProject, worktreeActions } from './worktree-actions';

test('迁移历史与新工作树归属老项目，不新建独立项目也不丢失活动会话', async () => {
  const source = { cwd: 'C:/repo', name: 'repo' };
  const target = { cwd: 'C:/other', name: 'other' };
  const current = { ...source, path: 'a/session.jsonl', id: 'one', queue: [], requests: [], draft: { text: '/wt other' } };
  const initial = { chats: [current], projects: [source], project: source, active: current.id, worktreeParents: {},
    client: { prefs: { async get() { return {}; } }, workspace: {
      async repository() { return { head: 'main', branches: ['main'], trees: [] }; },
      async createWorktree() { return { cwd: target.cwd, sessionPath: 'b/session.jsonl', branch: 'other' }; },
    } } } as unknown as Workbench;
  const { getState: get, setState: set, subscribe } = createStore<Workbench>(() => initial);
  const orphans: string[] = [];
  subscribe(({ chats, projects, worktreeParents }) => {
    for (const chat of chats) {
      const owner = chat.projectCwd ?? worktreeParents[chat.cwd] ?? chat.cwd;
      if (!projects.some(item => item.cwd === owner)) orphans.push(owner);
    }
  });
  const { actions } = worktreeActions({ client: initial.client, get, set, project: cwd => ({ cwd, name: cwd.split('/').at(-1)! }), drafts: new Map(),
    change: (id, patch) => set(s => ({ chats: s.chats.map(chat => chat.id === id ? { ...chat, ...patch } : chat) })) });
  await actions.moveWorktree('other');
  expect(orphans).toEqual([]);
  expect(get().projects).toEqual([source]);
  expect(get().worktreeParents[target.cwd]).toBe(source.cwd);
  expect(get().chats.find(chat => chat.id === get().active)).toMatchObject({
    cwd: target.cwd, name: source.name, projectCwd: source.cwd, path: 'b/session.jsonl', draft: { text: '' },
  });
});

test('首发创建新工作树后保持老项目为顶层归属，不在侧栏新增独立项目', async () => {
  const source = { cwd: 'C:/repo', name: 'repo' };
  const wtCwd = 'C:/worktrees/wt-20261217-120000';
  const initial = {
    chats: [],
    projects: [source],
    project: source,
    repo: { head: 'main', branches: ['main'], trees: [] },
    worktree: { base: 'main', branch: 'wt/feat' },
    worktreeParents: {},
    client: {
      workspace: {
        async repository() { return { head: 'main', branches: ['main'], trees: [{ name: 'wt/feat', cwd: wtCwd, managed: true }] }; },
        async createWorktree() { return { cwd: wtCwd, branch: 'wt/feat' }; },
      },
    },
  } as unknown as Workbench;
  const { getState: get, setState: set } = createStore<Workbench>(() => initial);
  const { firstSend } = worktreeActions({
    client: initial.client, get, set, project: cwd => ({ cwd, name: cwd.split('/').at(-1)! }), drafts: new Map(),
    change: (id, patch) => set(s => ({ chats: s.chats.map(chat => chat.id === id ? { ...chat, ...patch } : chat) })),
  });
  let sentTarget: { cwd: string; name: string } | undefined;
  await firstSend({ text: '测试', files: [], choices: {}, permission: 'yolo' }, target => {
    sentTarget = target;
    set(s => ({
      chats: [{ ...target, id: 'new-chat', title: '测试', pinned: false, updated: 1, requests: [], queue: [], running: false, paused: false,
        draft: { text: '', files: [], choices: {}, permission: 'yolo' } }, ...s.chats],
      active: 'new-chat',
    }));
  });
  expect(sentTarget).toEqual({ cwd: wtCwd, name: source.name });
  expect(get().projects).toEqual([source]);
  expect(get().project).toEqual(source);
  expect(get().worktreeParents[wtCwd]).toBe(source.cwd);
  expect(get().chats[0]).toMatchObject({ id: 'new-chat', cwd: wtCwd, name: source.name, projectCwd: source.cwd });
});

test('冷启动聚合与选中已有工作树均归属主仓库项目，不把工作树加入顶层项目列表', () => {
  const toProject = (cwd: string) => ({ cwd, name: cwd.split('/').at(-1) || cwd });
  const booted = partitionBootWorkspaces('C:/repo', ['C:/worktrees/wt-1'], [
    { cwd: 'C:/worktrees/wt-1', projectCwd: 'C:/repo' },
    { cwd: 'C:/other-repo' },
  ], toProject);
  expect(booted.projects.map(p => p.cwd)).toEqual(['C:/repo', 'C:/other-repo']);
  expect(booted.worktreeParents).toEqual({ 'C:/worktrees/wt-1': 'C:/repo' });

  const selected = resolveTargetProject(
    { cwd: 'C:/worktrees/wt-2', name: 'wt/2' },
    {
      projects: [toProject('C:/repo')],
      worktreeParents: booted.worktreeParents,
      project: toProject('C:/repo'),
      repo: { head: 'main', branches: ['main'], trees: [{ cwd: 'C:/worktrees/wt-2', name: 'wt/2' }] },
    },
    toProject,
  );
  expect(selected.ownerCwd).toBe('C:/repo');
  expect(selected.projects.map(p => p.cwd)).toEqual(['C:/repo']);
  expect(selected.worktreeParents['C:/worktrees/wt-2']).toBe('C:/repo');
});
