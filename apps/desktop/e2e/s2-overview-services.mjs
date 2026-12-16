/** 项目守护进程及租约不与普通作业或其他项目混用；同名代次可真实替换。 */
import { join } from 'node:path';
import { cold, current, networkSnapshot, observed, pane, sessionFile } from './s2-drive.mjs';
import { check } from './s2-profile.mjs';
import { absent, call, deniedService, gone, jobs, overview, prepareProcesses,
  processPids, select, services, signal, tab, view, wide, within } from './s2-overview-fixture.mjs';

const name = 'overview-service';
const args = process => ({ command: `node overview-job.mjs ${process} service`, name, pty: false,
  ready: { log: '^READY$', timeout: 60 } });

async function ownedService(ctx, run, matches, message) {
  const owner = await observed(ctx, () => tab(ctx.page, run.id), '服务未绑定到真实 Tab');
  const item = await observed(ctx, async () => {
    const directory = await services(ctx.page, run.id, owner.runtimeEpoch);
    return directory.status === 'ready' && directory.items.find(item => item.name === name && matches(item));
  }, message);
  return { owner, item };
}

async function openService(page, item) {
  const panel = await overview(page);
  const row = within(panel, 'service-row', item.id);
  await row.waitFor();
  check(await row.getAttribute('data-service-status') === item.status &&
    (await within(row, 'service-leases').innerText()).includes(String(item.leases)), '服务列表未显示真实就绪状态或租约数量');
  await row.click();
  const drawer = view(page, 'job-drawer');
  await drawer.waitFor();
  check((await drawer.innerText()).includes(item.project), '服务详情未显示独立项目归属');
  return drawer;
}

async function confirmation(ctx, drawer, { owner, item }) {
  const { page } = ctx;
  await within(drawer, 'service-stop').click();
  const modal = page.getByRole('dialog', { name: '停止项目服务？' });
  const confirm = within(modal, 'service-confirm');
  await confirm.waitFor();
  const shown = await modal.innerText();
  const active = await tab(page, owner.tabId);
  check([item.name, item.project, item.id, item.generation, '受影响租约'].every(value => shown.includes(value)) &&
    (await within(modal, 'service-leases').innerText()).includes(String(item.leases)) &&
    active?.runtimeEpoch === owner.runtimeEpoch && await current(page).getAttribute('data-session-row') === owner.tabId,
  '停止确认未说明精确目标、租约影响和当前会话');
  return confirm;
}

async function start(ctx, tag, process, cwd) {
  const run = await call(ctx, tag, 'bash', args(process), { cwd });
  const [pid] = await observed(ctx, async () => {
    const pids = await processPids(cwd, process);
    return pids.length === 1 && pids;
  }, '命名服务没有真实启动');
  return { run, pid };
}

async function ready(ctx, run, process, cwd = ctx.workspace) {
  await signal(cwd, `${process}-ready`);
  await run.done();
  return ownedService(ctx, run, item => item.status === 'running' && item.leases > 0 && item.canStop === true,
    '实际服务未通过就绪与租约观测');
}

async function scenario(ctx) {
  const { page, marks } = ctx;
  await pane(ctx);
  const primary = await start(ctx, marks.root, 'primary', ctx.workspace);
  const beginning = await ownedService(ctx, primary.run, item => item.status === 'starting', '没有看到原生服务启动未就绪状态');
  await within(await overview(page), 'service-row', beginning.item.id).and(view(page, 'service-status', 'starting')).waitFor();
  check(!(await jobs(page, primary.run.id)).running.length && !gone(primary.pid), '正在启动的命名服务被计入普通作业或未运行');
  await ctx.shot('overview-service-starting');
  const original = await ready(ctx, primary.run, 'primary');
  let drawer = await openService(page, original.item);
  await confirmation(ctx, drawer, original);
  await ctx.shot('overview-service-confirmation');
  const silent = networkSnapshot(ctx);
  await view(page, 'service-decline').click();
  const kept = await ownedService(ctx, primary.run, item => item.id === original.item.id && item.generation === original.item.generation &&
    item.status === 'running' && item.leases === original.item.leases, '取消确认改变服务实例或释放租约');
  check(!gone(primary.pid) && !await view(page, 'service-confirm').isVisible(), '取消确认仍停止了真实进程或留下确认状态');
  silent();

  ctx.phase('同名项目隔离与代次更换');
  await pane(ctx, ctx.other);
  const contrast = await start(ctx, marks.other, 'contrast', ctx.other);
  const distinct = await ready(ctx, contrast.run, 'contrast', ctx.other);
  const foreign = await deniedService(page, distinct.owner, kept.item);
  check(distinct.item.id !== kept.item.id && distinct.item.project !== kept.item.project &&
    foreign.outcome === 'changed' && !gone(primary.pid) && !gone(contrast.pid), '同名服务越过项目边界或停止了任一实例');
  drawer = await openService(page, distinct.item);
  check(!await view(page, 'service-row', kept.item.id).isVisible(), '对照项目显示了原项目同名实例');
  await ctx.shot('overview-service-other-project');

  await select(page, primary.run.id);
  drawer = await openService(page, kept.item);
  await confirmation(ctx, drawer, kept);
  await view(page, 'service-decline').click();
  await pane(ctx);
  const replacement = await start(ctx, marks.replacement, 'replacement', ctx.workspace);
  const fresh = await ready(ctx, replacement.run, 'replacement');
  await observed(ctx, () => gone(primary.pid), '真实同名替换没有回收原进程');
  const stale = await deniedService(page, kept.owner, kept.item);
  const oldEpoch = await deniedService(page, { ...fresh.owner, runtimeEpoch: fresh.owner.runtimeEpoch - 1 }, fresh.item);
  check(fresh.item.name === kept.item.name && fresh.item.project === kept.item.project && fresh.item.generation !== kept.item.generation &&
    stale.outcome === 'changed' && oldEpoch.outcome === 'inactive' && !gone(replacement.pid) && !gone(contrast.pid),
  '陈旧确认/旧纪元误停新实例、其他项目，或没有更换真实代次');

  ctx.phase('新代次界面确认、停止只影响当前项目');
  drawer = await openService(page, fresh.item);
  const stop = await confirmation(ctx, drawer, fresh);
  const stopSilent = networkSnapshot(ctx);
  await stop.click();
  await observed(ctx, () => gone(replacement.pid), '正式服务停止回执未导致真实实例退出');
  check(!gone(contrast.pid) && (await services(page, contrast.run.id, distinct.owner.runtimeEpoch)).items.some(item =>
    item.id === distinct.item.id && item.generation === distinct.item.generation && item.status === 'running'),
  '停止当前项目服务同时释放了其他项目租约或停止同名进程');
  check(await absent(join(ctx.workspace, 'replacement-result')), '未出现正常完成闩锁却写入了完成产物');
  stopSilent();
  await ctx.shot('overview-service-stopped');
  ctx.passed('按真实项目、租约、同名实例和代次核对；取消无副作用，精确停止不影响对照项目');

  ctx.phase('独立服务回收及冷读');
  const saved = await sessionFile(ctx, replacement.run);
  const replay = await cold(ctx, marks.replacement, saved);
  await replay.turn.waitFor();
  await observed(ctx, () => gone(contrast.pid), '桌面真正退出后未释放对照项目的独立租约');
  check(!await view(ctx.page, 'service-row', distinct.item.id).isVisible() && !await view(ctx.page, 'service-stop').isVisible(),
    '冷会话重建项目服务或恢复停止权');
  await replay.unchanged();
  ctx.passed('退出回收独立租约；冷读不访问守护进程、模型或还原控制');
}

export const scenarios = {
  'overview-services': { marks: ['root', 'other', 'replacement'], budget: 12, window: wide,
    settings: { launch: { enabled: true, persist: false, ownerNotifications: false } }, prepare: prepareProcesses, run: scenario },
};
