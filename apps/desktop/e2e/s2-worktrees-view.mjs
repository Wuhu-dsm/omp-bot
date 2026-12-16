/** 通过正式分支菜单、输入器和文件对话框操作，只读宿主/磁盘用于独立断言。 */
import { basename, join } from 'node:path';
import { send } from './desktop.mjs';
import { button, current, networkSnapshot, observed, sessionFile, turn } from './s2-drive.mjs';
import { approveExact, instruction, tab } from './s2-overview-fixture.mjs';
import { check } from './s2-profile.mjs';
import { attachedName, git, journal, samePath, shared, withinRoot, worktrees } from './s2-worktrees-git.mjs';

const attr = (key, value) => `[data-${key}=${JSON.stringify(value)}]`;
export const branchTrigger = page => page.locator('#branchTrigger');
export const branchMenu = page => page.getByRole('dialog', { name: '选择分支与工作树', exact: true });
export const branchChoice = (menu, name) => menu.locator(`${attr('choice', name)}, ${attr('value', name)}`);
export const toggle = menu => branchChoice(menu, 'new');
export const existing = (menu, cwd) => menu.locator(attr('tree-path', cwd));
export const remove = (menu, cwd) => menu.locator(attr('remove-tree', cwd));
export const confirmRemove = page => page.locator('[data-confirm-tree-remove]');
export const cancelRemove = page => page.locator('[data-cancel-tree-remove]');
export const draftAttachment = ctx => ctx.page.locator(`[data-input-attachments] ${attr('asset-name', attachedName(ctx))}`);
export const receipt = (root, name) => root.getByLabel('已发送的附件').locator('[data-input-asset=file]').getByText(name, { exact: true });
export const turnFor = (page, mark) => page.locator('.stream-turn').filter({ has: page.locator('.stream-user').filter({ hasText: mark }) });
export const responseFor = (page, mark) => turnFor(page, mark).locator('.stream-prose');

/** 菜单可能由斜杠路由打开；避免二次点击把已打开的菜单收起。 */
export async function openBranches(page) {
  const menu = branchMenu(page);
  if (!await menu.isVisible()) await branchTrigger(page).click();
  await menu.waitFor();
  return menu;
}

/** 收起分支弹层后再操作主输入器。 */
export async function closeBranches(page) {
  const menu = branchMenu(page);
  if (await menu.isVisible()) await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
}

/** 兼容按钮、选项或复选语义，检查渲染的用户可见选中状态。 */
export async function chosen(choice) {
  return choice.evaluate(node => ['aria-selected', 'aria-checked', 'aria-pressed'].some(attr => node.getAttribute(attr) === 'true'));
}

/** 等待收起触发器准确投影选中分支和待创建意图。 */
export async function intent(ctx, branch, pending) {
  const trigger = branchTrigger(ctx.page);
  await observed(ctx, async () => (await trigger.innerText()).includes(branch) &&
    (await trigger.getAttribute('data-worktree') === 'new') === pending, '触发器没有投影选中的分支或待创建状态', 5000);
  if (pending) check((await trigger.innerText()).includes('新工作树'), '折叠状态没有向用户显示新工作树');
}

/** 走现有侧栏命令，宽窄窗都不通过宿主桥切换工作目录。 */
export async function welcomeProject(page, cwd) {
  const expand = page.locator('#sidebarToggleBtn[aria-expanded=false]');
  if (await expand.isVisible()) await expand.click();
  await button(page, `在${basename(cwd)}中新建会话`).click();
  await page.locator('#welcomeInput').waitFor();
}

/** 以面包屑的真实目录核对项目归属，而不是用显示名称推断。 */
export async function visibleDirectory(ctx, cwd) {
  await observed(ctx, async () => samePath(await ctx.page.locator('#headerBreadcrumb').getAttribute('title'), cwd),
    '实际工作目录未显示在面包屑', 5000);
}

/** 标记只编码在附件名，不放入发送正文；文件经真实 Chromium 选择器交给桌面。 */
export async function attach(ctx) {
  const { page } = ctx;
  await button(page, '添加附件').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: '选择文件', exact: true }).click();
  await (await chooser).setFiles([join(ctx.workspace, attachedName(ctx))]);
  await draftAttachment(ctx).waitFor();
}

/** 创建之前保留的网络快照和宿主冷状态，用于证明 UI 选择和取消不启动会话。 */
export function quietWelcome(ctx) {
  const silent = networkSnapshot(ctx);
  return async () => {
    ctx.observe();
    silent();
    check(!(await ctx.page.evaluate(() => window.ompDesktop.host.listTabs())).length && !ctx.win.startups.length && !ctx.win.pids.size,
      '欢迎页操作提前登记或启动了会话');
  };
}

/** 本机命令使用正式发送按钮，不从页面脚本绕过分支状态。 */
export const command = (page, text) => send(page, text, 'button');

/** 以 Git 登记而非名称预测实际目录；拒绝读取隔离根外的意外工作树。 */
export function newTree(ctx, prior) {
  const added = worktrees(ctx).filter(row => !prior.some(old => samePath(row.cwd, old.cwd)));
  check(added.length === 1 && withinRoot(ctx.root, added[0].cwd), '一次操作没有在隔离根内恰好登记一棵工作树');
  const [tree] = added;
  check(git(ctx, tree.cwd, 'branch', '--show-current').trim() === tree.branch, '实际检出与登记分支不同');
  return tree;
}

/** 同时核验活动行、独立宿主目录和原生 SDK 历史头。 */
export async function liveHistory(ctx, run, cwd) {
  const state = await tab(ctx.page, run.id);
  check(samePath(state?.cwd, cwd) && await current(ctx.page).getAttribute('data-session-row') === run.id,
    '活动会话或宿主没有绑定实际工作树');
  await visibleDirectory(ctx, cwd);
  const file = await sessionFile(ctx, run);
  const rows = await journal(file);
  check(rows[0]?.type === 'session' && samePath(rows[0].cwd, cwd), 'SDK 历史没有绑定实际工作树');
  return { file, rows };
}

/** 只批准精确、隔离且预先声明的相对文件读取；答案标记未置入提示。 */
export async function readInTree(ctx, run, tree, answer) {
  check(withinRoot(ctx.root, tree.cwd), '读取不在隔离工作树内，未批准');
  await approveExact(ctx, run, 'read', { path: shared }, { cwd: tree.cwd });
  await run.done(answer);
  check(run.events('tool_start').length === 1 && run.events('tool_end').length === 1 && !run.events('tool_end')[0].isError,
    '模型的同名文件读取未恰好结算一次');
}

/** 第一轮同时给出可校验的隐藏文件任务，不将夹具正文作为提示一部分。 */
export function readTurn(ctx, mark) {
  return turn(ctx, `${mark}\n${instruction('read', { path: shared })} 结束后逐字回答文件中的唯一一行。`);
}
