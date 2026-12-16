/** 只终止本场景正式窗口自行启动的 Worker；旧终态回看不得复活崩溃中作业。 */
import { readFile } from 'node:fs/promises';
import { cold, observed, pane, sessionFile, turn } from './s2-drive.mjs';
import { check, until } from './s2-profile.mjs';
import { approveExact, gone, jobs, overview, prepareProcesses, processPids, signal, tab, view, wide, within }
  from './s2-overview-fixture.mjs';

async function start(ctx, process, marker, ending) {
  const args = { command: `node overview-job.mjs ${process} pass &`, timeout: 120 };
  const run = await turn(ctx, `${marker} 只精确调用一次 bash，参数 ${JSON.stringify(args)}。` +
    `随后使用 wait，等待真正的执行结果，不可重试或调用其他工具；收到结果后只回答「${ending}」。`, ending);
  await approveExact(ctx, run, 'bash', args);
  const [pid] = await observed(ctx, async () => {
    const pids = await processPids(ctx.workspace, process);
    return pids.length === 1 && pids;
  }, '恢复夹具没有实际启动');
  const job = await observed(ctx, async () => (await jobs(ctx.page, run.id)).running.find(row => row.type === 'bash'),
    '恢复夹具未进入真实作业列表');
  return { run, pid, job };
}

/** 只从已落盘的作业条目核对本实例，不用运行态去补造历史终态。 */
function recordedJob(source, job) {
  // SIGKILL 可能中断最后一次写入；未以换行结束的片段不是可回放证据。
  const entries = source.split(/\r?\n/);
  entries.pop();
  return entries.flatMap(line => {
    const entry = JSON.parse(line);
    const row = entry.data;
    return entry.customType === 'omp-bot.job.v1' && row?.jobId === job.ref.jobId &&
      row.generation === job.ref.generation && row.startedAt === job.startedAt ? [row] : [];
  });
}

const unknownStart = row => row.status === 'unknown' && row.endedAt === undefined && row.exitCode === undefined;

async function scenario(ctx) {
  const { page, marks } = ctx;
  await pane(ctx);
  const settled = await start(ctx, 'settled', marks.root, '旧工作结算');
  await signal(ctx.workspace, 'settled-release');
  await settled.run.done();
  check(gone(settled.pid), '已有终态与实际进程不一致');
  const active = await start(ctx, 'interrupted', marks.crash, '不应该执行到此');
  const session = await tab(page, active.run.id);
  const file = await sessionFile(ctx, active.run);
  const panel = await overview(page);
  await within(panel, 'job-row', active.job.ref.jobId).and(view(page, 'job-status', 'running')).waitFor();
  await observed(ctx, async () => recordedJob(await readFile(file, 'utf8'), active.job).some(unknownStart),
    '崩溃前未落盘该实例的实际启动证据');
  await ctx.shot('overview-job-before-crash');
  check(active.run.id === settled.run.id && ctx.win.pids.has(session.pid) && session.sessionPath === file && !gone(active.pid) &&
    !active.run.events('agent_end').length, '没有可安全中断的隔离内核和真实未完成作业');
  ctx.observe();
  process.kill(session.pid, 'SIGKILL');
  const waitCrash = () => ctx.win.events.find(event => event.kind === 'tab_crashed' && event.tabId === active.run.id &&
    event.runtimeEpoch === session.runtimeEpoch);
  await until(waitCrash, '实际 Worker 退出未经过正式崩溃反馈', 15_000);
  try {
    await until(async () => !(await jobs(page, active.run.id)).running.length && gone(active.pid),
      '崩溃后仍报告真实运行或未回收隔离子进程', 15_000);
    check(!await view(page, 'job-stop').isVisible() && (await processPids(ctx.workspace, 'interrupted')).length === 1,
      '崩溃恢复提供陈旧控制或静默重跑');
  } finally {
    // 失败路径也可以让仅属于夹具的进程自行退出，不对其他进程发送信号。
    if (!gone(active.pid)) await signal(ctx.workspace, 'interrupted-release');
  }
  const source = await readFile(file, 'utf8');
  const recorded = recordedJob(source, active.job);
  check(recorded.length > 0 && recorded.every(unknownStart), '崩溃作业日志没有真实启动证据或写入了无依据的终态');
  const replay = await cold(ctx, marks.root, file);
  await replay.turn.waitFor();
  const restored = await overview(ctx.page);
  await within(restored, 'job-group', 'recent').locator('summary').click();
  await within(restored, 'job-row', settled.job.ref.jobId).and(view(ctx.page, 'job-status', 'completed')).waitFor();
  const interrupted = within(restored, 'job-row', active.job.ref.jobId).and(view(ctx.page, 'job-status', 'unknown'));
  await interrupted.waitFor();
  check(!await within(restored, 'job-group', 'active').isVisible(), '冷重开伪造崩溃作业仍在运行');
  await interrupted.click();
  const detail = view(ctx.page, 'job-detail').and(view(ctx.page, 'job-status', 'unknown'));
  await detail.waitFor();
  check(!await detail.locator('[data-job-stop], [data-job-exit], [data-job-output], [data-job-widget]').count(),
    '崩溃作业恢复了停止权、退出码、输出或实时组件');
  check(await readFile(file, 'utf8') === source, '冷重开改写了原始日志');
  await replay.unchanged();
  await ctx.shot('overview-job-after-crash-cold');
  ctx.passed('实际崩溃后的冷重开准确显示先前完成事实及未结算作业的未知状态，无重跑、控制或出站');
}

export const scenarios = {
  'overview-recovery': { marks: ['root', 'crash'], budget: 12, window: wide, prepare: prepareProcesses, run: scenario },
};
