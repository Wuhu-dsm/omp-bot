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
