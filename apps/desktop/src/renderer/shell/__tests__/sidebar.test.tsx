/** 验证侧栏将工作树会话归入所属老项目下，不生成独立的工作树项目分组。 */
import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SystemUI } from '../../components/ui';
import type { Chat } from '../../model';
import { setWorkbenchForTest, useWorkbench } from '../../store';
import { Sidebar } from '../sidebar';
import { bootShellWorkbench } from './boot';

beforeAll(bootShellWorkbench);

test('工作树会话按所属老项目归组，侧栏不新建独立的工作树项目头', () => {
  const parent = { cwd: 'C:/repo', name: 'repo' };
  const worktreeCwd = 'C:/repo/.worktrees/wt-20261217-120000';
  const worktreeChat: Chat = {
    id: 'wt-chat',
    cwd: worktreeCwd,
    projectCwd: parent.cwd,
    name: parent.name,
    title: '工作树特性开发',
    pinned: false,
    updated: 1_700_000_000_000,
    requests: [],
    queue: [],
    running: false,
    paused: false,
    draft: { text: '', files: [], choices: {}, permission: 'yolo' },
  };
  setWorkbenchForTest({
    ...useWorkbench.getState(),
    projects: [parent],
    chats: [worktreeChat],
    active: worktreeChat.id,
    worktreeParents: { [worktreeCwd]: parent.cwd },
  });
  const html = renderToStaticMarkup(<SystemUI theme="dark">
    <Sidebar collapsed={false} go={() => {}} newChat={() => {}} addWorkspace={() => {}} settings={() => {}}
      hoverLayer={null} menuLayer={null} setMenu={() => {}} />
  </SystemUI>);
  expect(html).toContain(`data-toggle-ws="${parent.cwd}"`);
  expect(html).not.toContain(`data-toggle-ws="${worktreeCwd}"`);
  expect(html).toContain('data-session-row="wt-chat"');
  expect(html).toContain('工作树特性开发');
});

test('侧栏项目区渲染添加按钮、项目更多菜单与新建按钮，并支持置顶排序、别名与移除隐藏', () => {
  const first = { cwd: '/work/alpha', name: 'alpha' };
  const second = { cwd: '/work/beta', name: 'beta' };
  const removed = { cwd: '/work/removed', name: 'removed' };
  const hiddenChat: Chat = {
    id: 'hidden-chat',
    cwd: removed.cwd,
    name: removed.name,
    title: '已移除项目的旧会话',
    pinned: false,
    updated: 1_700_000_000_000,
    requests: [],
    queue: [],
    running: false,
    paused: false,
    draft: { text: '', files: [], choices: {}, permission: 'yolo' },
  };
  const base = useWorkbench.getState();
  setWorkbenchForTest({
    ...base,
    projects: [first, second, removed],
    chats: [hiddenChat],
    active: undefined,
    worktreeParents: {},
    prefs: {
      ...base.prefs,
      pinnedProjects: [second.cwd],
      projectNames: { [second.cwd]: '核心后端' },
      hiddenProjects: [removed.cwd],
    },
  });
  const html = renderToStaticMarkup(<SystemUI theme="dark">
    <Sidebar collapsed={false} go={() => {}} newChat={() => {}} addWorkspace={() => {}} settings={() => {}}
      hoverLayer={null} menuLayer={null} setMenu={() => {}} />
  </SystemUI>);

  // 「项目」标题行右侧带添加项目图标按钮，底部保留添加工作区入口
  expect(html).toContain('id="addProjectBtn"');
  expect(html).toContain('aria-label="添加项目"');
  expect(html).toContain('id="addWorkspaceBtn"');

  // 置顶项目 beta 排在 alpha 前面，显示自定义别名与置顶标记
  const betaPos = html.indexOf(`data-toggle-ws="${second.cwd}"`);
  const alphaPos = html.indexOf(`data-toggle-ws="${first.cwd}"`);
  expect(betaPos).toBeGreaterThan(-1);
  expect(alphaPos).toBeGreaterThan(betaPos);
  expect(html).toContain('核心后端');
  expect(html).toContain('data-project-pinned=""');

  // 项目行右侧顺序为 ⋮（更多操作）在左，+（新建会话）在右
  const morePos = html.indexOf(`data-project-more="${second.cwd}"`);
  const createPos = html.indexOf('aria-label="在核心后端中新建会话"');
  expect(morePos).toBeGreaterThan(betaPos);
  expect(createPos).toBeGreaterThan(morePos);

  // 已移除隐藏的项目及其旧会话不渲染
  expect(html).not.toContain(`data-toggle-ws="${removed.cwd}"`);
  expect(html).not.toContain('已移除项目的旧会话');
});
