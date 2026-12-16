/** 真正执行中的子代理验收桌面组合、键盘、滚动、主题和冷读。 */
import { join } from 'node:path';
import { approval, batch, button, cold, definition, detail, focusAgent, input, mainInput, networkSnapshot, pane,
  sessionFile, taskCall, tree, turn } from './s2-drive.mjs';
import { check, until } from './s2-profile.mjs';
import { settings } from './s2-settings.mjs';

const reader = 'view-agent';
const focus = locator => locator.evaluate(el => document.activeElement === el);
const sameBox = (a, b) => a && b && ['x', 'y', 'width', 'height'].every(key => Math.abs(a[key] - b[key]) <= 1);
const inside = (outer, inner) => outer && inner && inner.width > 0 && inner.height > 0 &&
  inner.x >= outer.x - 1 && inner.y >= outer.y - 1 &&
  inner.x + inner.width <= outer.x + outer.width + 1 && inner.y + inner.height <= outer.y + outer.height + 1;
const resize = (ctx, width, height) => ctx.win.app.evaluate(({ BrowserWindow }, size) => {
  BrowserWindow.getAllWindows()[0].setContentSize(size.width, size.height);
}, { width, height });

/** 从欢迎和冷读页确认标题栏接线、常规设置与未经授权的目录不能获得设置访问。 */
async function settingsShortcuts(ctx, file) {
  const { page } = ctx;
  const silent = networkSnapshot(ctx);
  const modal = page.locator('#overlay');
  const titlebar = page.locator('#titlebar');
  for (const [label, search] of [['模型角色', '搜索模型或供应商'], ['子代理设置', '搜索子代理']]) {
    const trigger = button(titlebar, label);
    await trigger.focus();
    await page.keyboard.press('Enter');
    await modal.getByRole('searchbox', { name: search }).waitFor();
    await page.keyboard.press('Escape');
    await modal.waitFor({ state: 'hidden' });
    await until(() => focus(trigger), '关闭快捷设置没有归还触发按钮焦点', 3000);
  }
  const result = await page.evaluate(async ({ outside, other, file }) => {
    const reject = async (cwd, scope) => {
      try { await window.ompDesktop.workspace.agentSettings(cwd, { type: 'read' }, scope); return false; }
      catch (error) { return /工作区|目录/.test(error.message); }
    };
    return await reject(outside) && (!file || await reject(other, { sessionPath: file }));
  }, { outside: ctx.outside, other: ctx.other, file });
  check(result, '桥接未拒绝未登记目录或冷会话与其他项目的配对');
  await resize(ctx, 540, 680);
  await until(() => page.evaluate(() => window.innerWidth <= 580), '实际窗口未变窄');
  check(!(await button(titlebar, '模型角色').isVisible()) && !(await button(titlebar, '子代理设置').isVisible()),
    '窄窗仍显示会挤压标题的快捷操作');
  await settings(ctx, '子代理');
  await modal.getByRole('searchbox', { name: '搜索子代理' }).waitFor();
  await button(modal, '模型角色').click();
  await modal.getByRole('searchbox', { name: '搜索模型或供应商' }).waitFor();
  await ctx.shot(file ? 'settings-cold-narrow' : 'settings-entry-narrow');
  await button(modal, '关闭设置').click();
  await resize(ctx, 1360, 860);
  await until(() => page.evaluate(() => window.innerWidth > 900), '实际窗口未恢复');
  check(!ctx.win.pids.size, '查看设置激活了欢迎页或冷历史的内核');
  silent();
  ctx.passed(file ? '冷历史快捷设置与目录授权，不激活会话' : '欢迎页两个标题栏键盘入口、Escape 归焦、窄窗普通导航和非法目录拒绝',
    file ? undefined : 'entry');
}

async function prepare(ctx) {
  await definition(join(ctx.workspace, '.omp', 'agents', `${reader}.md`), { name: reader, tools: ['write'], spawns: '', model: '@task:low',
    prompt: `仅执行一次 write，参数 ${JSON.stringify({ path: 'layout-proof.txt', content: ctx.marks.write })}。` +
      '等待真实确认，拒绝不重试，返回「布局检查任务结束」。' });
}

/** 核对共享输入器的实际外观，以及实例模型只出现在自己的底栏。 */
async function composerDetails(page, rail, run, child) {
  const resolved = event => event.kind === 'update' && event.agentId === child.agentId && event.model && event.effort;
  await run.step('update', resolved);
  const facts = rail.locator('.sa-composer .cp-bar .sa-composer-facts');
  await until(async () => {
    const proof = run.steps().findLast(resolved);
    const metadata = await facts.evaluate(el => [
      el.querySelector('[data-subagent-model]')?.getAttribute('data-subagent-model'),
      el.querySelector('[data-subagent-effort]')?.getAttribute('data-subagent-effort'),
    ]);
    return metadata[0] === proof.model && metadata[1] === proof.effort;
  }, '实例实际模型和档位没有出现在定向输入器底栏', 3000);
  check(await rail.locator('[data-subagent-model]').count() === 1 &&
    await facts.getByText('等待确认', { exact: true }).count() === 1,
    '实例的模型标签不只在输入器内，或底栏未反映待确认状态');
  const editors = await page.locator('#chatInput, #subagentInput').evaluateAll(inputs => inputs.map(textarea => {
    const style = getComputedStyle(textarea);
    const editor = textarea.closest('.cp-edge > .cp-editor');
    const action = editor?.querySelector('.cp-bar .cp-send');
    return editor && action && [style.fontFamily, style.fontSize, style.lineHeight,
      getComputedStyle(editor).borderRadius, getComputedStyle(action).borderRadius];
  }));
  check(editors.length === 2 && editors[0] && JSON.stringify(editors[0]) === JSON.stringify(editors[1]),
    '主输入器与定向输入器的字体、外框或主键样式不一致');
}

async function view(ctx) {
  const { page, marks } = ctx;
  await settingsShortcuts(ctx);
  await pane(ctx);
  ctx.phase('长消息双端展开、独立滚动及窄窗覆盖');
  const tail = '这是宽幅阅读必须看见的唯一尾段。';
  const paragraphs = [...Array.from({ length: 32 }, (_, n) =>
    `${n + 1}. 这是一段长消息的验收正文。保留编号和换行，用来确认双侧滚动独立。`), tail].join('\n\n');
  const expected = taskCall([{ agent: reader, name: '长消息验证', task: `${marks.a} 严格执行定义。\n\n${paragraphs}` }]);
  const seen = new Set();
  const run = await turn(ctx, `${marks.root} 仅使用一次 task 真实派发，逐字传入以下 JSON，不许缩短任务字符串：` +
    `${expected}。结果返回后答「布局验收完成」。`, '布局验收完成');
  await run.approveTask(expected, seen);
  const child = await run.step('start');
  await approval(ctx, run, { agent: child, tool: 'write', target: 'layout-proof.txt', seen });
  const late = batch(page).locator('[data-subagent-active=true]').or(batch(page).and(page.locator('[data-subagent-active=true]')));
  await late.waitFor();
  await mainInput(page).fill(marks.main);
  const id = JSON.stringify(child.id);
  const parentMessage = page.locator(`[data-subagent-message=${id}][data-subagent-side=main]`);
  const mainDisclosure = parentMessage.locator('button[aria-expanded]');
  await mainDisclosure.click();
  const opener = button(parentMessage, '查看子代理');
  await opener.focus();
  await page.keyboard.press('Enter');
  const rail = detail(page);
  await rail.waitFor();
  await composerDetails(page, rail, run, child);
  const childMessage = rail.locator(`[data-subagent-message=${id}][data-subagent-side=detail]`);
  const childDisclosure = childMessage.locator('button[aria-expanded]');
  const mainBody = parentMessage.getByRole('region', { name: '消息正文' });
  const childBody = childMessage.getByRole('region', { name: '消息正文' });
  check(await childDisclosure.getAttribute('aria-expanded') === 'true' && await childMessage.getAttribute('data-direction') === 'in' &&
    await parentMessage.getAttribute('data-direction') === 'out', '首条任务方向或默认展开错误');
  check(await rail.locator('[data-subagent-message][data-subagent-from=parent]').count() === 1 &&
    !(await rail.getByText('当前任务', { exact: true }).count()), '首条委派重复显示为属性面板');
  const scrollbar = await childBody.evaluate(el => el.scrollHeight - el.clientHeight);
  check(scrollbar > 40, '长内容没有内部可滚动区域');
  await childBody.focus();
  await page.keyboard.press('PageDown');
  let previousOffset = 0;
  const scroll = await until(async () => {
    const offset = await childBody.evaluate(el => el.scrollTop);
    const settled = offset > 0 && Math.abs(offset - previousOffset) < 1;
    previousOffset = offset;
    return settled ? offset : 0;
  }, '键盘无法滚动长消息，或未到达稳定的阅读位置', 3000);
  check(await focus(childBody), '滚动长消息时焦点跳到了其他控件');
  check(await mainBody.evaluate(el => el.scrollTop) === 0, '子端滚动带动主端消息');
  await mainDisclosure.click();
  check(await childDisclosure.getAttribute('aria-expanded') === 'true', '折叠主侧影响子侧可见性');
  await mainDisclosure.click();
  await childDisclosure.click();
  await childDisclosure.click();
  check(Math.abs(await childBody.evaluate(el => el.scrollTop) - scroll) < 4, '收展长消息没有恢复子侧阅读位置');
  await button(rail, '放大动态').click();
  await rail.and(page.locator('[data-subagent-expanded=true]')).waitFor();
  check(await childBody.count() === 0 && await childMessage.getByText(tail, { exact: true }).count() === 1,
    '放大后仍需在嵌套区域滚动或不能通读末段');
  await ctx.shot('detail-expanded');
  await button(rail, '还原动态').click();
  await button(rail, '收起子代理').click();
  await until(() => focus(opener), '关闭侧栏未归还打开详情的控件焦点', 3000);
  await resize(ctx, 540, 680);
  await until(() => page.evaluate(() => window.innerWidth <= 580), '未到达实际窄窗宽度');
  const baseline = await mainInput(page).boundingBox();
  await focusAgent(ctx, child);
  await page.locator('[data-subagent-covered=true]').waitFor();
  check(sameBox(baseline, await mainInput(page).boundingBox()) && await page.locator('.sa-main').getAttribute('inert') !== null,
    '窄窗详情挤压主输入宽度或主内容仍可误触');
  const bounds = await rail.boundingBox(), viewport = await page.evaluate(() => ({ x: 0, y: 0, width: innerWidth, height: innerHeight }));
  check(inside(viewport, bounds) && inside(bounds, await input(page).boundingBox()) &&
    inside(bounds, await rail.locator('#subagentAction').boundingBox()), '窄窗覆盖层溢出或截断底部输入与主操作键');
  await ctx.shot('detail-narrow');
  await button(rail, '收起子代理').click();
  check(await mainInput(page).inputValue() === marks.main && !run.steps().some(step => step.kind === 'stopping' || step.kind === 'finish'),
    '开关窄窗详情丢失草稿或停止任务');
  ctx.passed('同消息方向与默认态、两侧收展/滚动独立、宽幅阅读、窄窗不挤压、关闭不停止与焦点归还', 'layout');

  ctx.phase('双主题、持久身份、动效和减少动态');
  await resize(ctx, 1360, 860);
  await until(() => page.evaluate(() => window.innerWidth > 900), '窗口未恢复至宽屏');
  const theme = page.locator('#themeToggleBtn');
  const initial = await page.locator('html').getAttribute('data-theme');
  const motion = page.locator(`[data-subagent-batch=${JSON.stringify(child.batchId)}]`);
  const avatar = motion.locator('.sa-batch-avatars [data-subagent-avatar]');
  const portrait = () => avatar.evaluate(svg => ({
    grid: svg.getAttribute('viewBox'), raster: svg.getAttribute('shape-rendering'),
    pixels: Array.from(svg.querySelectorAll('path'), path => [path.getAttribute('fill'), path.getAttribute('d')]),
  }));
  const pixels = await portrait();
  check(pixels.grid === '0 0 16 16' && pixels.raster === 'crispEdges' && pixels.pixels.length > 1,
    '批次没有显示已确认的像素画头像');
  for (let count = 0; count < 2; count++) {
    await theme.click();
    const requested = count ? initial : initial === 'dark' ? 'light' : 'dark';
    await page.locator(`html[data-theme=${requested}]`).waitFor();
    check(await avatar.getAttribute('data-subagent-avatar') === String(child.avatar) &&
      JSON.stringify(await portrait()) === JSON.stringify(pixels), '主题切换重新分发或更换了同一实例的像素头像');
    await ctx.shot(`active-${requested}`, true);
  }
  const motionState = () => motion.evaluate(el => {
    const status = el.querySelector('.sa-batch-status');
    const running = status.getAnimations({ subtree: true }).find(animation =>
      animation.playState === 'running' && animation.effect.getTiming().iterations === Infinity);
    return { name: getComputedStyle(status, '::before').animationName, time: running?.currentTime };
  });
  const started = await until(async () => {
    const state = await motionState();
    return state.name === 'sa-active' && typeof state.time === 'number' ? state : false;
  }, '正常动效模式下没有运行中的活动状态动效', 3000);
  await until(async () => (await motionState()).time > started.time, '活跃状态动画没有推进', 3000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await until(async () => {
    const state = await motionState();
    return state.name === 'none' && state.time === undefined;
  }, '减少动态偏好未禁止无穷活动动画', 4000);
  await focusAgent(ctx, child);
  check(await rail.evaluate(el => getComputedStyle(el).animationName) === 'none', '减少动态仍播放侧栏进场动画');
  await ctx.shot('active-reduced-motion');
  await button(rail, '收起子代理').click();
  await approval(ctx, run, { agent: child, tool: 'write', target: 'layout-proof.txt', content: marks.write, seen, decision: 'once' });
  await run.done();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const settledMotion = await motionState();
  check(settledMotion.name === 'none' && settledMotion.time === undefined, '结算后的非活动批次仍播放活动动画');
  await button(page, '子代理').click();
  await tree(page).getByRole('heading', { name: /已结束/ }).waitFor();
  await focusAgent(ctx, child);
  check(!await input(page).isEditable() && !(await button(rail, '停止此代理').count()), '完成任务仍能发送或停止');
  await ctx.shot('detail-settled');
  ctx.passed('双主题共用实例头像，活动动画在停驻/终态按偏好正确停止，详情只读', 'motion');

  ctx.phase('冷历史展示与冷设置路由');
  const completed = run.steps().find(event => event.kind === 'finish' && event.agentId === child.agentId);
  const file = await sessionFile(ctx, run);
  const replay = await cold(ctx, marks.root, file);
  await settingsShortcuts(ctx, file);
  const coldRail = await focusAgent(ctx, child);
  const result = await until(async () => !await input(ctx.page).isEditable(), '冷历史恢复了活动输入');
  const results = coldRail.locator('[data-subagent-result]');
  check(result && completed && await results.count() === 1 &&
    await results.getAttribute('data-subagent-result') === completed.id, '冷历史没有唯一保留原终态');
  check(await coldRail.locator(`[data-subagent-message=${id}]`).getByText(tail, { exact: true }).count() === 1,
    '冷重开后长任务没有在原消息中保留完整末段');
  await ctx.shot('detail-cold');
  await replay.unchanged();
  ctx.passed('冷端只读、唯一结算，无模型/内核/审批重启', 'replay');
}

export const scenarios = { view: { marks: ['root', 'a', 'write', 'main'], prepare, run: view,
  settings: { task: { batch: true, eager: false, isolation: { enabled: false } } },
  window: { initialSize: { width: 1360, height: 860 }, media: { reducedMotion: 'no-preference' } } } };
