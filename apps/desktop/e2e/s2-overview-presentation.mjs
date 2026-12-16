/** 综合入口、互斥详情、双草稿、实际多文件快照及冷回看。 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { approval, button, cold, definition, detail, input, networkSnapshot, observed, pane, sessionFile, taskCall, turn } from './s2-drive.mjs';
import { check } from './s2-profile.mjs';
import { approveExact, call, composer, expandedOverview, focused, gone, instruction, jobs, narrow, overview, prepareProcesses,
  processPids, resize, signal, view, wide, within } from './s2-overview-fixture.mjs';

const role = 'overview-reader';
const settings = { task: { batch: true, eager: false, maxConcurrency: 1, maxRecursionDepth: 2, isolation: { enabled: false } } };
const alpha = 'a-overview.txt';
const beta = 'b-overview.txt';
const rejected = 'rejected-overview.txt';
const bash = { command: 'node overview-job.mjs left fail &' + '\nnode overview-job.mjs right pass &', timeout: 120 };

async function prepare(ctx) {
  await prepareProcesses(ctx);
  await Promise.all([
    writeFile(join(ctx.workspace, alpha), '保持\n移除的原始行\n'),
    writeFile(join(ctx.workspace, rejected), '保持拒绝的版本\n'),
    definition(join(ctx.workspace, '.omp', 'agents', `${role}.md`), { name: role, tools: ['write'], spawns: '',
      model: '@task:low', blocking: false,
      prompt: '只根据任务逐字调用一次 write。等待停驻审批；如果拒绝也不要重试。工具后仅答「子代理已返回」。' }),
  ]);
}

const diff = drawer => within(drawer, 'review-diff');

/** 由真实变更前后文本独立计算预期证据，不把磁盘现状当作差异起点。 */
async function checkReview(ctx, drawer) {
  const { marks } = ctx;
  const file = name => within(drawer, 'review-file').filter({ hasText: name });
  await file(alpha).click();
  check(await file(alpha).getAttribute('aria-current') === 'true' &&
    (await diff(drawer).locator('[data-mark=remove]').allTextContents()).some(s => s.includes('移除的原始行')) &&
    (await diff(drawer).locator('[data-mark=add]').allTextContents()).some(s => s.includes(marks.a)),
  '首个文件未按真实起止快照显示精确增删');
  const counts = within(file(alpha), 'review-counts');
  check(await counts.getAttribute('data-added') === '1' && await counts.getAttribute('data-removed') === '1',
    '首个文件的可证实变更数量不正确');
  await within(drawer, 'review-next-file').click();
  check(await file(beta).getAttribute('aria-current') === 'true' &&
    (await diff(drawer).locator('[data-mark=add]').allTextContents()).some(s => s.includes(marks.b)) &&
    !await diff(drawer).getByText(marks.a, { exact: false }).count(), '跨文件下一项仍显示上一文件或没有新文件内容');
  await within(drawer, 'review-prev-file').click();
  check(await file(alpha).getAttribute('aria-current') === 'true' && await file(rejected).count() === 0,
    '跨文件上一项未恢复，或显示了拒绝的写操作');
}

async function combined(ctx) {
  const { page, marks } = ctx;
  await pane(ctx);
  const first = await call(ctx, `${marks.root} ${marks.a}`, 'write', { path: alpha, content: `保持\n${marks.a}\n` });
  await first.done();
  const second = await call(ctx, marks.b, 'write', { path: beta, content: `${marks.b}\n` });
  await second.done();
  const denied = await call(ctx, '隔离拒绝测试：不要重试。', 'write', { path: rejected, content: `${marks.b}\n` }, { decision: 'deny' });
  await denied.done();
  check(await readFile(join(ctx.workspace, alpha), 'utf8') === `保持\n${marks.a}\n` &&
    await readFile(join(ctx.workspace, beta), 'utf8') === `${marks.b}\n` &&
    await readFile(join(ctx.workspace, rejected), 'utf8') === '保持拒绝的版本\n', '批准及拒绝的隔离文件副作用不匹配');

  const reading = Array.from({ length: 25 }, (_, n) => `${n + 1}. 这是独立阅读位置的验收文本，不应写入文件。`).join('\n\n');
  const tasks = taskCall(['甲', '乙'].map((name, n) => ({ agent: role, name: `概览任务${name}`,
    task: `${instruction('write', { path: `overview-child-${n}.txt`, content: marks.child })}${n ? '' : `\n\n${reading}`}` })));
  const run = await turn(ctx, `先精确调用一次 bash：${JSON.stringify(bash)}。\n` +
    `Bash 返回后精确调用一次 task：${tasks}。随后通过 wait 接收两个子代理结果；完成后回答「综合确认」。` +
    '禁止重复执行工具或等待这两条仅观察的 Bash 命令。', '综合确认');
  await approveExact(ctx, run, 'bash', bash);
  await run.approveTask(tasks);
  const child = await run.step('start', step => step.name === '概览任务甲');
  await approval(ctx, run, { tool: 'write', agent: child, target: 'overview-child-0.txt' });
  const siblings = await observed(ctx, async () => {
    const { running } = await jobs(page, run.id);
    const [left, right] = await Promise.all(['left', 'right'].map(name => processPids(ctx.workspace, name)));
    return running.filter(row => row.type === 'bash').length === 2 && left.length === 1 && right.length === 1 && [left[0], right[0]];
  }, '综合视图没有两条独立真实后台命令');

  ctx.phase('宽窗综合入口、任务排队与详情切换');
  await view(page, 'workspace-layout', 'wide').waitFor();
  let panel = expandedOverview(page);
  await panel.waitFor();
  const agentEntry = within(panel, 'overview-agent', child.agentId);
  await agentEntry.waitFor();
  await within(panel, 'review-summary').waitFor();
  const jobSummary = within(panel, 'job-summary');
  await jobSummary.waitFor();
  check(await within(jobSummary, 'job-row').count() === 2, '概览重复把子代理或服务计入普通作业，或缺少后台命令');
  await ctx.shot('overview-combined-wide', true);
  // 排队只由 SDK 的任务池真正产生；普通 Bash/Eval 无空槽时走前台，不能伪造排队状态。
  await button(panel, '子代理').click();
  const tree = view(page, 'subagent-tree');
  await tree.getByText('概览任务甲', { exact: true }).waitFor();
  await observed(ctx, () => run.events('jobs_changed').some(event => event.jobs?.known && event.jobs.running === 4),
    '上游任务调度没有记录被并发槽阻塞的第二位子代理');
  check(!run.steps().some(step => step.kind === 'start' && step.name === '概览任务乙') &&
    !await tree.getByText('概览任务乙', { exact: true }).isVisible(), '排队代理在获得实际并发槽前被当作已执行或重复计入作业');
  await ctx.shot('overview-agent-queue', true);
  panel = await overview(page);
  await within(panel, 'overview-agent', child.agentId).click();
  await view(page, 'workspace-drawer', 'subagent').waitFor();
  check(await detail(page).getAttribute('data-subagent-selected') === child.agentId, '综合入口未直接显示目标代理实例');
  await composer(page).fill(marks.main);
  await input(page).fill(marks.draft);
  const mainScroll = page.getByLabel('对话记录', { exact: true });
  await mainScroll.press('Control+Home');
  await observed(ctx, () => mainScroll.evaluate(node => node.scrollHeight > node.clientHeight + 40 && node.scrollTop === 0),
    '主对话未实际滚动到历史位置');
  const childMessage = within(detail(page), 'subagent-message', child.id);
  const childBody = childMessage.getByRole('region', { name: '消息正文' });
  await childBody.press('PageDown');
  let offset = 0;
  const childScroll = await observed(ctx, async () => {
    const actual = await childBody.evaluate(node => node.scrollTop);
    const settled = actual > 0 && Math.abs(actual - offset) < 1;
    offset = actual;
    return settled && actual;
  }, '键盘未在子代理长消息中建立独立阅读位置', 3000);
  await ctx.shot('overview-child-detail', true);

  panel = await overview(page);
  await within(panel, 'review-summary').click();
  let drawer = view(page, 'review-drawer');
  await drawer.waitFor();
  check(!await detail(page).isVisible() && !await view(page, 'job-drawer').isVisible(), '多抽屉同时占用工作区');
  await checkReview(ctx, drawer);
  await within(drawer, 'review-expand').click();
  check(await drawer.getAttribute('data-expanded') === 'true', '审阅未能真实放大');
  await ctx.shot('overview-review-expanded');
  await within(drawer, 'review-expand').click();
  check(await drawer.getAttribute('data-expanded') !== 'true', '审阅未还原');
 
  panel = await overview(page);
  await within(panel, 'overview-agent', child.agentId).click();
  await childBody.waitFor();
  check(await mainScroll.evaluate(node => node.scrollTop) < 4 &&
    Math.abs(await childBody.evaluate(node => node.scrollTop) - childScroll) < 4 &&
    await input(page).inputValue() === marks.draft && await composer(page).inputValue() === marks.main,
  '往返跨文件审阅改变了主副草稿或独立滚动位置');
  panel = await overview(page);
  await within(panel, 'job-row').first().click();
  drawer = view(page, 'job-drawer');
  await drawer.waitFor();
  await within(drawer, 'job-command').waitFor();
  check(!await view(page, 'review-drawer').isVisible() && await composer(page).inputValue() === marks.main,
    '切换后台详情留下审阅抽屉或清空主草稿');
  await ctx.shot('overview-job-details', true);
  await within(drawer, 'job-back').click();
  const close = within(drawer, 'job-close');
  await close.focus();
  await page.keyboard.press('Escape');
  await drawer.waitFor({ state: 'hidden' });
  await observed(ctx, async () => {
    const toggle = view(page, 'overview-toggle');
    return (await toggle.isVisible() && await focused(toggle)) ||
      (await panel.isVisible() && await panel.evaluate(node => node.contains(document.activeElement)));
  }, 'Esc 关闭未回焦真实概览入口');

  ctx.phase('窄窗、浅深主题和减少动态');
  await resize(ctx, narrow);
  await view(page, 'workspace-layout', 'narrow').waitFor();
  const toggle = view(page, 'overview-toggle');
  await toggle.waitFor();
  if (await expandedOverview(page).isVisible()) await toggle.click();
  await expandedOverview(page).waitFor({ state: 'hidden' });
  const oldWidth = (await composer(page).boundingBox())?.width;
  panel = await overview(page);
  await within(panel, 'overview-agent', child.agentId).click();
  await detail(page).waitFor();
  check(await input(page).inputValue() === marks.draft && await composer(page).inputValue() === marks.main &&
    (await composer(page).boundingBox())?.width === oldWidth && await page.locator('.sa-main').getAttribute('inert') !== null,
  '窄窗切换丢弃草稿、挤压主输入或覆盖态未隔离点击');
  await ctx.shot('overview-narrow-detail', true);
  await button(detail(page), '收起子代理').click();
  check(await composer(page).isEditable() && !await page.locator('.sa-main').evaluate(node => node.inert), '收起后主输入未恢复');
  await resize(ctx, wide);
  await view(page, 'workspace-layout', 'wide').waitFor();
  panel = await overview(page);
  const theme = page.locator('#themeToggleBtn');
  const before = await page.locator('html').getAttribute('data-theme');
  for (const name of [before === 'dark' ? 'light' : 'dark', before]) {
    await theme.click();
    await page.locator(`html[data-theme=${name}]`).waitFor();
    await ctx.shot(`overview-combined-${name}`, true);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const runningMotion = () => panel.evaluate(node => node.getAnimations({ subtree: true }).some(animation =>
    animation.playState === 'running' && animation.effect.getTiming().iterations === Infinity));
  await observed(ctx, async () => !await runningMotion(), '减少动态后概览状态动画仍持续播放');
  await ctx.shot('overview-reduced-motion');
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  await approval(ctx, run, { tool: 'write', agent: child, target: 'overview-child-0.txt', content: marks.child, decision: 'once' });
  const queued = await run.step('start', step => step.name === '概览任务乙' && step.agentId !== child.agentId);
  await approval(ctx, run, { tool: 'write', agent: queued, target: 'overview-child-1.txt', decision: 'deny' });
  await Promise.all(['left', 'right'].map(name => signal(ctx.workspace, `${name}-release`)));
  await observed(ctx, () => siblings.every(gone), '独立后台进程未按各自事实退出');
  await run.done();
  const recent = within(await overview(page), 'job-group', 'recent');
  await recent.waitFor();
  check(!await within(recent, 'job-row').first().isVisible(), '已结束作业未默认折叠');
  await ctx.shot('overview-recent-collapsed');
  ctx.passed('真实多文件、两个命令和多子代理同屏，排队不重复计数，互斥抽屉、窄窗、主题及焦点恢复');

  ctx.phase('重启后审阅使用旧快照，不扫描磁盘当前版本');
  const file = await sessionFile(ctx, run);
  await writeFile(join(ctx.workspace, alpha), '仅当前磁盘新版本\n');
  const coldView = await cold(ctx, marks.root, file);
  await coldView.turn.waitFor();
  const silent = networkSnapshot(ctx);
  await within(await overview(ctx.page), 'review-summary').click();
  drawer = view(ctx.page, 'review-drawer');
  await checkReview(ctx, drawer);
  check(!await drawer.getByText('仅当前磁盘新版本', { exact: false }).count(), '冷读使用当前磁盘内容伪造历史差异');
  await coldView.unchanged();
  silent();
  await ctx.shot('overview-review-cold');
  ctx.passed('重启后跨文件差异仍以真实操作快照为准；拒绝不进审阅，冷读零 Worker、零模型请求');
}

export const scenarios = {
  'overview-combined': { marks: ['root', 'a', 'b', 'child', 'main', 'draft'], budget: 25, settings, window: wide, prepare, run: combined },
};
