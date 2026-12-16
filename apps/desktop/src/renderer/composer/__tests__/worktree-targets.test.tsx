/** 从欢迎页真实入口验证待创建工作树不会误报当前检出分支。 */
import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Tooltip } from 'radix-ui';
import type { Repository } from '../../../shared/desktop';
import { WorktreeMenu, WorktreePicker } from '../worktree-picker';
import { WorktreeRemove } from '../worktree-remove';

const project = { cwd: 'D:/sandbox/worktree-menu', name: 'worktree-menu' };
const repo: Repository = { head: 'dev', branches: ['dev', 'release/canary'], trees: [] };
const commands = { plan() {}, choose() {}, async remove() { return true; } };

test('待创建工作树折叠后显示所选分支以及新工作树状态，取消恢复当前分支', () => {
  const render = (base?: string) => renderToStaticMarkup(<Tooltip.Provider>
    <WorktreePicker project={project} repo={repo} menus={{ current: null, set() {} }}
      worktree={base ? { base } : undefined} {...commands} />
  </Tooltip.Provider>);
  const pending = render('release/canary');
  expect(pending).toContain('data-worktree="new"');
  expect(pending).toContain('>release/canary<');
  expect(pending).toContain('>· 新工作树<');
  const current = render();
  expect(current).not.toContain('data-worktree');
  expect(current).toContain('>dev<');
});

test('新工作树复选状态明确，只有受管目录提供独立的清理入口', () => {
  const managed = { name: 'wt/local', cwd: 'D:/sandbox/local', managed: true };
  const external = { name: 'wt/external', cwd: 'D:/sandbox/external' };
  const repository = { ...repo, trees: [managed, external] };
  const render = (base?: string, unborn = false) => renderToStaticMarkup(
    <WorktreeMenu project={project} repo={{ ...repository, unborn }} worktree={base ? { base } : undefined}
      onClean={() => {}} close={() => {}} {...commands} />);
  const plain = render();
  expect(plain).toMatch(/<button(?=[^>]*data-value="new")(?=[^>]*aria-checked="false")[^>]*>/);
  expect(plain).toContain('带上当前目录的改动');
  const planned = render('release/canary');
  expect(planned).toMatch(/<button(?=[^>]*data-value="new")(?=[^>]*aria-checked="true")[^>]*>/);
  expect(planned).toContain('不带当前目录的改动');
  expect(planned).toMatch(/<button(?=[^>]*data-branch="release\/canary")(?=[^>]*aria-pressed="true")[^>]*>/);
  expect(planned).toMatch(/<button(?=[^>]*data-branch="dev")(?=[^>]*aria-pressed="false")[^>]*>/);
  expect(planned).toContain('data-tree-path="D:/sandbox/external"');
  expect(planned).toContain('data-remove-tree="D:/sandbox/local"');
  expect(planned).not.toContain('data-remove-tree="D:/sandbox/external"');
  expect(render(undefined, true)).not.toContain('data-value="new"');
});

test('确认清理时辅助技术能识别完整目标，用户仍可取消', () => {
  const tree = { cwd: 'D:/sandbox/完整项目目录/多层路径/long-worktree', name: 'wt/20261217-134500' };
  const html = renderToStaticMarkup(<WorktreeRemove tree={tree} busy={false} onCancel={() => {}}
    onConfirm={async () => { throw new Error('渲染不应执行清理'); }} />);
  const id = html.match(/<button(?=[^>]*data-confirm-tree-remove)[^>]*aria-describedby="([^"]+)"/)?.[1];
  expect(id).toBeString();
  const target = html.match(/<dl\b[^>]*>[\s\S]*?<\/dl>/)?.[0];
  expect(target).toContain(`id="${id}"`);
  expect(target).toContain(`<dd>${tree.name}</dd>`);
  expect(target).toContain(`<dd>${tree.cwd}</dd>`);
  expect(html).toMatch(/<button(?![^>]*disabled)[^>]*data-cancel-tree-remove[^>]*>取消<\/button>/);
});