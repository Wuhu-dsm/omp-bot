/** 欢迎页选择、取消、改分支与 stale HEAD 拒绝均从正式页面发生，不提前登记或写 Git。 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { button, mainInput, observed, pane } from './s2-drive.mjs';
import { wide } from './s2-overview-fixture.mjs';
import { check } from './s2-profile.mjs';
import { theme } from './s2-tools-view.mjs';
import { attachedName, foreignBranch, foreignPath, git, gitSnapshot, otherBranch, prepareRepo, settings, sourceBranch } from './s2-worktrees-git.mjs';
import {
  attach, branchChoice, branchMenu, branchTrigger, chosen, closeBranches, command, draftAttachment, existing, intent,
  openBranches, quietWelcome, remove, toggle, visibleDirectory, welcomeProject,
} from './s2-worktrees-view.mjs';

async function selection(ctx) {
  ctx.phase('欢迎页分支菜单、键盘与双主题窄窗');
  const { page, marks, workspace } = ctx;
  await pane(ctx);
  const quiet = quietWelcome(ctx);
  const original = gitSnapshot(ctx);
  const field = mainInput(page);
  const draft = `未发送的隔离正文 ${marks.draft}`;
  const model = await page.locator('#modelTrigger').innerText();
  await field.fill(draft);
  await attach(ctx);
  await theme(ctx, 'dark', 600);
  await branchTrigger(page).press('Enter');
  const menu = branchMenu(page);
  await menu.waitFor();
  check(await chosen(branchChoice(menu, sourceBranch)) && !await chosen(toggle(menu)), '当前分支没有默认勾选，或新建被意外选中');
  const foreign = foreignPath(ctx);
  check(await existing(menu, foreign).count() === 1 && !await remove(menu, foreign).count(), '未显示外部树或把其 wt/ 名称误认作可删除');
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await observed(ctx, async () => {
    const box = await menu.boundingBox();
    return box && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height;
  }, '窄窗工作树菜单被画布裁切', 5000);
  await ctx.shot('worktrees-selection-dark-narrow');
  // 底部已有树须可用原生按键导航；Escape 不是选择操作。
  await page.keyboard.press('End');
  check(await existing(menu, foreign).evaluate(node => node === document.activeElement || node.contains(document.activeElement)),
    '键盘未能到达已有工作树');
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  check(await branchTrigger(page).evaluate(node => node === document.activeElement), '关闭分支菜单未归还键盘焦点');

  await theme(ctx, 'light', 600);
  await openBranches(page);
  await toggle(menu).click();
  await intent(ctx, sourceBranch, true);
  await openBranches(page);
  check(await chosen(toggle(menu)) && await chosen(branchChoice(menu, sourceBranch)), '新建复选和当前分支未能同时区分');
  await branchChoice(menu, otherBranch).click();
  await intent(ctx, otherBranch, true);
  await openBranches(page);
  check(await chosen(branchChoice(menu, otherBranch)) && !await chosen(branchChoice(menu, sourceBranch)) && await chosen(toggle(menu)),
    '未检出本地分支没有启用新建意图或分支勾选错位');
  await ctx.shot('worktrees-selection-light-narrow');
  await toggle(menu).click();
  await intent(ctx, sourceBranch, false);
  await branchChoice(menu, otherBranch).click();
  await intent(ctx, otherBranch, true);
  await openBranches(page);
  await toggle(menu).click();
  await intent(ctx, sourceBranch, false);
  check(await field.inputValue() === draft && await draftAttachment(ctx).isVisible() && await page.locator('#modelTrigger').innerText() === model,
    '取消新建修改了草稿、附件或模型');
  check(isDeepStrictEqual(gitSnapshot(ctx), original), '切换分支意图或取消操作写入了 Git');
  await quiet();

  ctx.phase('真实切换到已有树与无提交项目');
  // 目标切换使用另一工作目录；先通过正式控件移除当前草稿的附件。
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  await button(draftAttachment(ctx), `移除 ${attachedName(ctx)}`).click();
  await field.fill('');
  await openBranches(page);
  await existing(menu, foreign).click();
  await visibleDirectory(ctx, foreign);
  await intent(ctx, foreignBranch, false);
  check(isDeepStrictEqual(gitSnapshot(ctx), original), '打开已有工作树改动了源检出或登记');
  await welcomeProject(page, ctx.other);
  await visibleDirectory(ctx, ctx.other);
  await branchTrigger(page).waitFor({ state: 'hidden' });
  await welcomeProject(page, workspace);
  await intent(ctx, sourceBranch, false);
  git(ctx, ctx.other, 'init', '--template=', '-b', 'unborn');
  await welcomeProject(page, ctx.other);
  await visibleDirectory(ctx, ctx.other);
  // 空仓库可显示分支占位，但不可提交新建意图。
  await observedUnborn();
  await quiet();

  await welcomeProject(page, workspace);
  await intent(ctx, sourceBranch, false);
  for (const alias of ['/wt', '/worktree']) {
    await command(page, alias);
    await menu.waitFor();
    await intent(ctx, sourceBranch, true);
    await toggle(menu).click();
    await intent(ctx, sourceBranch, false);
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
  }
  await quiet();

  ctx.phase('过期 HEAD 使首发失败但保留整份草稿');
  await field.fill(draft);
  await attach(ctx);
  await openBranches(page);
  await toggle(menu).click();
  await intent(ctx, sourceBranch, true);
  await closeBranches(page);
  git(ctx, workspace, 'switch', otherBranch);
  const externalChange = gitSnapshot(ctx);
  await command(page, draft);
  await page.getByText('当前检出已变化，请重新选择工作树分支', { exact: false }).last().waitFor();
  check(await field.inputValue() === draft && await draftAttachment(ctx).isVisible() && await page.locator('#modelTrigger').innerText() === model,
    '建树失败没有保留待修改的正文、附件或模型');
  check(isDeepStrictEqual(gitSnapshot(ctx), externalChange), '过期计划仍修改 Git 或留下半成品');
  await quiet();
  ctx.passed('双主题窄窗、键盘、取消、别名、已有树、非 Git 与无提交仓库均经正式页面验证；过期计划无出站且保留草稿',
    { requests: 0, workers: 0 });

  async function observedUnborn() {
    const trigger = branchTrigger(page);
    // 等待该项目异步 Git 查询到达；分支名是夹具的可辨识结果。
    await trigger.filter({ hasText: 'unborn' }).waitFor();
    await openBranches(page);
    const choice = toggle(menu);
    check(!await choice.isVisible() || await choice.isDisabled(), '没有提交的仓库允许新建工作树');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
  }
}

/** 无真实模型出站的欢迎页独立场景。 */
export const selectionCase = { marks: ['draft', 'attachment'], budget: 0, offline: true, window: wide, settings,
  async prepare(ctx) {
    await prepareRepo(ctx, { foreign: true });
    // 附件只由正式文件选择器纳入草稿，不读取用户磁盘。
    await writeFile(join(ctx.workspace, attachedName(ctx)), '隔离附件\n');
  },
  run: selection,
};
