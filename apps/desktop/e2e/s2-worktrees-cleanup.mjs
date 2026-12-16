/** 清理经过真实菜单、目标复核与二次确认，Git 登记、目录和文件内容提供独立反证。 */
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { networkSnapshot, observed } from './s2-drive.mjs';
import { check } from './s2-profile.mjs';
import { absent, foreignPath, git, gitSnapshot, ignored, samePath, shared, untracked } from './s2-worktrees-git.mjs';
import { cancelRemove, closeBranches, confirmRemove, existing, openBranches, remove, visibleDirectory, welcomeProject } from './s2-worktrees-view.mjs';

async function removal(ctx, tree, keyboard = false) {
  const { page } = ctx;
  const menu = await openBranches(page);
  const action = remove(menu, tree.cwd);
  await action.waitFor();
  if (keyboard) {
    await existing(menu, tree.cwd).press('ArrowDown');
    check(await action.evaluate(node => node === document.activeElement), '清理入口未进入键盘导航');
    await page.keyboard.press('Enter');
  } else await action.click();
  await confirmRemove(page).waitFor();
  await menu.getByText(tree.branch, { exact: true }).waitFor();
  await menu.getByText(tree.cwd, { exact: true }).waitFor();
  check(await cancelRemove(page).evaluate(node => node === document.activeElement), '破坏性确认没有默认聚焦取消');
  return menu;
}

async function rejected(ctx, reason) {
  const { page } = ctx;
  await confirmRemove(page).click();
  await page.getByText(reason, { exact: false }).last().waitFor();
  await cancelRemove(page).click();
  await confirmRemove(page).waitFor({ state: 'hidden' });
}

/** 活动或仅冷历史占用始终拒绝清理；确认不会顺手切换目标。 */
export async function occupied(ctx, tree, file) {
  const before = gitSnapshot(ctx);
  const silent = networkSnapshot(ctx);
  const journal = await readFile(file);
  await welcomeProject(ctx.page, ctx.workspace);
  await removal(ctx, tree, true);
  await visibleDirectory(ctx, ctx.workspace);
  await rejected(ctx, /该工作树仍有会话或未发送的草稿|工作树仍有会话占用，无法移除/);
  await closeBranches(ctx.page);
  check(isDeepStrictEqual(gitSnapshot(ctx), before) && (await readFile(file)).equals(journal) && !await absent(tree.cwd),
    '占用拒绝仍修改了 Git、历史或实际目录');
  silent();
}

/** 从同一仓库另一棵树管理：取消、确认后变脏而拒绝、最终只移除干净的已认领目录。 */
export async function cleanup(ctx, vacant, retained, retainedHistory) {
  const { page, workspace } = ctx;
  const before = gitSnapshot(ctx);
  const silent = networkSnapshot(ctx);
  const saved = await readFile(retainedHistory);
  const foreign = foreignPath(ctx);
  const menu = await openBranches(page);
  check(!await remove(menu, foreign).count(), '用 wt/ 前缀创建的外部树出现了清理入口');
  await existing(menu, foreign).click();
  await visibleDirectory(ctx, foreign);
  await removal(ctx, vacant, true);
  await ctx.shot('worktrees-cleanup-confirmation');
  await cancelRemove(page).press('Enter');
  await confirmRemove(page).waitFor({ state: 'hidden' });
  check(await remove(menu, vacant.cwd).evaluate(node => node === document.activeElement) && isDeepStrictEqual(gitSnapshot(ctx), before),
    '取消清理未归还焦点或已改变 Git 登记');

  const tracked = join(vacant.cwd, shared);
  const baseline = await readFile(tracked);
  const cases = [
    { path: tracked, reason: '工作树含有未提交的改动，无法移除', restore: () => writeFile(tracked, baseline) },
    { path: join(vacant.cwd, untracked), reason: '工作树含有未跟踪文件，无法移除' },
    { path: join(vacant.cwd, ignored), reason: '工作树含有忽略文件，无法移除' },
  ];
  for (const { path, reason, restore } of cases) {
    await removal(ctx, vacant);
    // 只修改临时 Git 夹具；等确认显示后写入，确保不能凭打开弹层时的旧状态删除。
    const changed = '确认期间新增的隔离数据\n';
    await writeFile(path, changed);
    await rejected(ctx, reason);
    check(await readFile(path, 'utf8') === changed && isDeepStrictEqual(gitSnapshot(ctx), before), '拒绝清理后工作树数据或登记丢失');
    if (restore) await restore();
    else await unlink(path);
  }
  await removal(ctx, vacant);
  await confirmRemove(page).click();
  await page.getByText('已移除工作树，分支和历史保留', { exact: true }).last().waitFor();
  await confirmRemove(page).waitFor({ state: 'hidden' });
  await existing(menu, retained.cwd).waitFor();
  await observed(ctx, async () => await absent(vacant.cwd) && !(await existing(menu, vacant.cwd).count()),
    '确认清理后仍能访问目标目录或旧菜单入口', 5000);
  const after = gitSnapshot(ctx);
  check(after.head === before.head && after.refs === before.refs &&
    isDeepStrictEqual(after.trees, before.trees.filter(tree => !samePath(tree.cwd, vacant.cwd))) &&
    !(await absent(foreign)) && !(await absent(workspace)) &&
    git(ctx, workspace, 'status', '--porcelain=v1', '-z', '--untracked-files=all') === '' &&
    (await readFile(retainedHistory)).equals(saved), '清理越出目标目录、删除了 Git 分支或改写了其他会话的历史');
  await visibleDirectory(ctx, foreign);
  silent();
  await ctx.shot('worktrees-cleanup-preserved-branch');
}
