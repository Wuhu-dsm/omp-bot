/** 真实 Bash / Eval、作业输出尾部、停止、交付、移交及旧所有者拒绝。 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { approval, button, cold, current, definition, detail, input, networkSnapshot, observed, pane, sessionFile, taskCall, turn } from './s2-drive.mjs';
import { preference } from './message-edit-ui.mjs';
import { check } from './s2-profile.mjs';
import { absent, approveExact, composer, deniedJob, focused, gone, hostRef, inspect, instruction, jobs, overview, prepareProcesses,
  processPids, select, signal, tab, view, wide, within } from './s2-overview-fixture.mjs';

async function listed(ctx, run, find, message) {
  return observed(ctx, async () => {
    const list = await jobs(ctx.page, run.id);
    return [...list.running, ...list.recent].find(find);
  }, message);
}

async function openJob(page, id) {
  await within(await overview(page), 'job-row', id).click();
  const drawer = view(page, 'job-drawer');
  await drawer.waitFor();
  return drawer;
}

async function steer(page, text) {
  await composer(page).fill(text);
  await page.locator('#sendChatBtn[data-action=steer]').click();
}

async function runtime(ctx) {
  const { page, marks } = ctx;
  await pane(ctx);
  await preference(page, 'mode', 'steer');
  const bash = { command: 'node overview-job.mjs durable fail', timeout: 160, notify: marks.sampleUpdate };
  const evaluation = { language: 'js', title: '离屏后台评估', timeout: 120,
    code: `print(${JSON.stringify(marks.eval)});\nawait Bun.sleep(100000);\nprint(${JSON.stringify(marks.shouldnotfinish)});` };
  const run = await turn(ctx, `${marks.root} ${instruction('bash', bash)} 如果收到新消息，只遵循最新指令。`);
  await approveExact(ctx, run, 'bash', bash);
  const [pid] = await observed(ctx, async () => {
    const pids = await processPids(ctx.workspace, 'durable');
    return pids.length === 1 && pids;
  }, 'Bash 未真实启动');
  await steer(page, `${marks.steer} ${instruction('eval', evaluation)} 新消息到来前不要停止后台 Bash。`);
  const first = await listed(ctx, run, row => row.type === 'bash' && row.status === 'running', '插话没有将 Bash 转入后台');
  await approveExact(ctx, run, 'eval', evaluation);
  await observed(ctx, () => run.events('tool_update').some(row => row.toolName === 'eval' && JSON.stringify(row.payload).includes(marks.eval)),
    '没有观察到真实执行中的 Eval 初始输出');
  await steer(page, `${marks.wait} 既有 Bash 与 Eval 正在后台；用 wait 观察结果，忽略仅取消 Eval 的结果。` +
    '直至收到 Bash 的实际退出结果和最终标记才作答：逐字回显 Bash 最终标记及「退出码 7」。不可额外启动工具或进程。');
  const second = await listed(ctx, run, row => row.type === 'eval' && row.status === 'running', 'Eval 没有真实转入后台');
  check(first.ref.jobId !== second.ref.jobId && first.canCancel && second.canCancel && !first.queued && !second.queued &&
    (first.holdsRun || second.holdsRun), '后台可控归属、阻塞本轮或运行态不是原生事实');

  ctx.phase('原始行、实时跟随、上滚暂停和通知');
  let drawer = await openJob(page, first.ref.jobId);
  const output = within(drawer, 'job-output');
  await output.waitFor();
  await within(drawer, 'job-command').getByText(bash.command, { exact: false }).waitFor();
  await within(drawer, 'job-truncated').waitFor();
  const number = await within(output, 'job-line').first().getAttribute('data-job-line');
  check(Number(number) > 1 && await output.getAttribute('data-following') === 'true', '截断后重排了原始行号或未默认跟随末尾');
  await ctx.shot('overview-output-following', true);
  await output.hover();
  await page.mouse.wheel(0, -1400);
  await observed(ctx, async () => await output.getAttribute('data-following') === 'false', '上滚没有暂停实时跟随');
  const before = await output.innerText();
  await signal(ctx.workspace, 'durable-update');
  await observed(ctx, async () => !await absent(join(ctx.workspace, 'durable-update-seen')), '实际 Bash 未输出更新批次');
  await observed(ctx, () => ctx.requests.some(row => row.dispatchedAt && row.all.includes('sampleUpdate') && !row.user.includes('sampleUpdate')) ||
    run.events('tool_end').some(event => event.toolName === 'wait' && JSON.stringify(event.payload).includes(marks.sampleUpdate)),
  '实际通知没有进入同一运行轮的 wait 或真实供应商上下文');
  check(await output.innerText() === before && await output.getAttribute('data-following') === 'false', '暂停时实时输出置换了当前阅读快照');
  await ctx.shot('overview-output-paused', true);
  await within(drawer, 'job-follow').click();
  await output.getByText(marks.sampleUpdate, { exact: false }).first().waitFor();
  check(await output.getAttribute('data-following') === 'true', '回到最新未恢复跟随或未显示新的真实输出');

  ctx.phase('单停 Eval、另一作业继续和非零退出码');
  drawer = await openJob(page, second.ref.jobId);
  await within(drawer, 'job-output').getByText(marks.eval, { exact: false }).waitFor();
  await within(drawer, 'job-stop').click();
  await listed(ctx, run, row => row.ref.jobId === second.ref.jobId && row.status === 'cancelled', 'Eval 停止请求未变成真实终态');
  check(!gone(pid) && (await jobs(page, run.id)).running.some(row => row.ref.jobId === first.ref.jobId),
    '停止单个 Eval 同时终止了未选中的 Bash');
  await within(drawer, 'job-detail').and(view(page, 'job-status', 'cancelled')).waitFor();
  // 命令原文本身就包含第二次 print 的参数，只有输出区能证明它运行过。
  const stopped = await within(drawer, 'job-output').innerText();
  check(!await within(drawer, 'job-stop').isVisible() && !await drawer.getByText('已请求停止', { exact: false }).count() &&
    stopped.includes(marks.eval) && !stopped.includes(marks.shouldnotfinish), '已停止 Eval 仍待结束、有控制或执行到了最终输出');
  await ctx.shot('overview-eval-stopped');
  drawer = await openJob(page, first.ref.jobId);
  await signal(ctx.workspace, 'durable-release');
  await observed(ctx, () => gone(pid), '实际 Bash 未独立结束');
  await run.done(marks.sampleFinal);
  await within(drawer, 'job-detail').and(view(page, 'job-status', 'failed')).waitFor();
  check((await within(drawer, 'job-exit').innerText()).includes('7') &&
    (await readFile(join(ctx.workspace, 'durable-result'), 'utf8')) === marks.sampleFinal, '失败作业没有显示来自真实进程的退出码和结果');
  check(run.events('tool_start').filter(row => row.toolName === 'bash' || row.toolName === 'eval').length === 2 &&
    (await processPids(ctx.workspace, 'durable')).length === 1, '同一隔离作业被重复执行');
  const deliveredByWait = run.events('tool_end').some(row => row.toolName === 'wait' &&
    row.payload?.text?.includes(first.ref.jobId) && row.payload.text.includes(marks.sampleFinal));
  const finishedBash = await inspect(page, hostRef(await tab(page, run.id), first));
  // wait 可跳过排队，自动推送也可能在宿主下一次摘要前已完成；两者都必须有实际交付证据。
  check(deliveredByWait || finishedBash.item?.resultConsumed ||
    run.events('jobs_changed').some(event => event.jobs?.pendingDelivery > 0),
    '缺少原生 SDK 交付状态或同一 wait 返回该作业的最终输出');
  check(ctx.requests.some(row => row.dispatchedAt && row.top.includes('root') && row.all.includes('sampleFinal') &&
    !row.top.includes('sampleFinal')), '实际输出没有进入同一主轮的供应商上下文');
  await ctx.shot('overview-job-failed');
  ctx.passed('真实后台转入、保活、通知、跟随、行号截断、单停和不同退出事实；实际结果进入供应商上下文');

  const file = await sessionFile(ctx, run);
  // 推送已到供应商不等于 SDK 已确认消费，且在途交付可能保留完整的五分钟。
  ctx.phase('原生 wait 确认消费后的短保留期');
  const expiryCommand = { command: 'node overview-job.mjs expiry &', timeout: 120 };
  const expireRun = await turn(ctx, `${marks.expiry} 先且只调用一次 bash，参数为 ${JSON.stringify(expiryCommand)}。` +
    '必须原样保留 &。返回后立刻用 wait 等待该后台进程实际完成；等待结果显示结束后只回答「保留样本结束」。不得启动其他工具。');
  check(expireRun.id === run.id, '保留期样本未使用原会话');
  await approveExact(ctx, expireRun, 'bash', expiryCommand);
  const expiring = await listed(ctx, expireRun, row => row.type === 'bash' && row.status === 'running' &&
    row.ref.jobId !== first.ref.jobId && row.origin === 'shellChild', '未观察到用于原生保留期的实际后台作业');
  const [expiryPid] = await observed(ctx, async () => {
    const pids = await processPids(ctx.workspace, 'expiry');
    return pids.length === 1 && pids;
  }, '保留期作业没有启动独立进程');
  drawer = await openJob(page, expiring.ref.jobId);
  const keptTail = within(drawer, 'job-output');
  const waitCall = await observed(ctx, () => {
    const ended = new Set(expireRun.events('tool_end').map(row => row.toolCallId));
    // wait 的初始进度由 SDK 在 watchJobs 之后发出，不只等到工具开始。
    return expireRun.events('tool_update').find(row => row.toolName === 'wait' && !ended.has(row.toolCallId));
  }, '原生 wait 未开始观察保留期作业');
  const old = await tab(page, run.id);
  check(old?.pid > 0, '保留期样本未绑定运行中的 Worker');
  const ref = hostRef(old, expiring);
  await signal(ctx.workspace, 'expiry-release');
  await observed(ctx, () => expireRun.events('tool_end').some(row => row.toolCallId === waitCall.toolCallId &&
    row.payload?.text?.includes(expiring.ref.jobId) && row.payload.text.includes(marks.sampleFinal)),
  '真实 wait 未直接返回此作业及其输出');
  const consumed = await observed(ctx, async () => {
    const detail = await inspect(page, ref);
    return detail.status === 'ok' && detail.item?.status === 'completed' && detail.item.resultConsumed &&
      !detail.item.pendingDelivery && detail;
  }, '原生 SDK 未确认此确切作业已消费且没有滞留交付');
  check(consumed.exitCode === 0 && consumed.outputTail?.includes(marks.sampleFinal) && gone(expiryPid),
    '短保留期的参考记录未对应真实完成的隔离进程');
  await keptTail.getByText(marks.sampleFinal, { exact: false }).waitFor();
  const outputBeforeExpiry = await keptTail.innerText();
  await expireRun.done('保留样本结束');
  const silent = networkSnapshot(ctx);
  const transcript = await readFile(file, 'utf8');
  await observed(ctx, async () => {
    const { status } = await inspect(page, ref);
    check(status === 'ok' || status === 'expired', `原生过期前实际作业失去归属或 Worker 已离线：${status}`);
    return status === 'expired';
  }, '原生 wait 已消费且无滞留交付的作业未真正过期', 45_000);
  await within(drawer, 'job-output-status', 'expired').waitFor();
  const live = await tab(page, run.id);
  check(live?.pid === old.pid && live.runtimeEpoch === old.runtimeEpoch &&
    (await deniedJob(page, ref)).outcome === 'expired' && await readFile(file, 'utf8') === transcript &&
    await keptTail.innerText() === outputBeforeExpiry && !await within(drawer, 'job-stop').isVisible(),
    '过期依赖 Worker 换代、恢复了控制、改写历史或丢失正在阅读的输出');
  silent();
  const replay = await cold(ctx, marks.root, file);
  await replay.turn.waitFor();
  const panel = await overview(ctx.page);
  const recent = within(panel, 'job-group', 'recent');
  if (!await within(panel, 'job-row', first.ref.jobId).isVisible()) await recent.locator('summary').click();
  drawer = await openJob(ctx.page, first.ref.jobId);
  await within(drawer, 'job-detail').and(view(ctx.page, 'job-status', 'failed')).waitFor();
  check(!await within(drawer, 'job-stop').isVisible() && !await within(drawer, 'job-widget').count(), '冷重开恢复了失败作业的控制或组件');
  if (!await within(await overview(ctx.page), 'job-row', expiring.ref.jobId).isVisible()) await recent.locator('summary').click();
  drawer = await openJob(ctx.page, expiring.ref.jobId);
  await within(drawer, 'job-detail').and(view(ctx.page, 'job-status', 'completed')).waitFor();
  check((await within(drawer, 'job-exit').innerText()).includes('0') && !await within(drawer, 'job-output').count() &&
    !await within(drawer, 'job-stop').isVisible() && !await within(drawer, 'job-widget').count(), '冷读未只保留已过期作业的脱敏终态');
  const rejected = await deniedJob(ctx.page, ref).then(result => ['inactive', 'not_found', 'expired'].includes(result.outcome),
    error => error instanceof Error && error.message.includes('未找到目标 Tab'));
  check(rejected, '冷重开仍允许旧实例控制');
  await replay.unchanged();
  await ctx.shot('overview-job-cold');
  ctx.passed('原生 wait 直接消费后同一 Worker 真实过期，打开的详情保留已读输出；冷读仅保留终态且无控制或出站');
}

const delegate = 'overview-handoff';
const childCommand = 'node overview-job.mjs moved pass &';
async function prepareHandoff(ctx) {
  await prepareProcesses(ctx);
  await definition(join(ctx.workspace, '.omp', 'agents', `${delegate}.md`), { name: delegate, tools: ['bash', 'write'],
    spawns: '', model: '@task:low', blocking: false, prompt: `先精确调用一次 bash：${JSON.stringify({ command: childCommand, timeout: 120 })}。` +
      `再精确调用一次 write：${JSON.stringify({ path: 'moved-proof.txt', content: ctx.marks.child })}。` +
      '等待这次普通审批，无论拒绝还是同意都不可重试；然后直接回答「移交就绪」以移交后台 Bash，不要 wait。' });
}

async function handoff(ctx) {
  const { page, marks } = ctx;
  await pane(ctx);
  const tasks = taskCall([{ agent: delegate, name: '移交中的所有者', task: '严格按定义开始隔离进程并移交。' }]);
  const run = await turn(ctx, `${marks.root} 只精确调用一次 task：${tasks}。随后 wait，直到后台作业被手动停止。` +
    '禁止重复派发；根据结果只答「移交验收完成」。', '移交验收完成');
  await run.approveTask(tasks);
  const child = await run.step('start', step => step.role === delegate);
  const approved = await approval(ctx, run, { tool: 'bash', agent: child, command: childCommand, decision: 'once' });
  await approval(ctx, run, { tool: 'write', agent: child, target: 'moved-proof.txt' });
  const session = await tab(page, run.id);
  const [pid] = await observed(ctx, async () => {
    const pids = await processPids(ctx.workspace, 'moved');
    return pids.length === 1 && pids;
  }, '被移交的进程没有真实启动');
  // 桌面代理实例 UUID 与 SDK owner ID 是不同的身份空间；用已批准调用和真实进程连接两端。
  const original = await observed(ctx, async () => {
    for (const row of (await jobs(page, run.id)).running) {
      if (row.type !== 'bash' || row.origin !== 'shellChild' || row.ownerPath?.length !== 2 ||
        row.ownerPath[1].id !== row.ref.ownerId || (row.toolCallId && row.toolCallId !== approved.request.meta.toolCallId)) continue;
      const inspected = await inspect(page, hostRef(session, row));
      if (inspected.status === 'ok' && inspected.pids?.includes(pid)) return row;
    }
  }, '移交之前未观察到该子代理确切启动进程的 SDK 所有权');
  const rootOwnerId = original.ownerPath[0].id;
  let drawer = await openJob(page, original.ref.jobId);
  check(!original.canCancel && !await within(drawer, 'job-stop').isVisible() &&
    (await deniedJob(page, hostRef(session, original))).outcome === 'not_found' && !gone(pid), '父级在移交前能取消仅有观察权的子级进程');
  await ctx.shot('overview-job-before-handoff');
  await approval(ctx, run, { tool: 'write', agent: child, target: 'moved-proof.txt', decision: 'deny' });
  await run.step('handoff', step => step.agentId === child.agentId);
  await run.step('finish', step => step.agentId === child.agentId);
  const moved = await listed(ctx, run, row => row.ref.jobId === original.ref.jobId && row.ref.ownerId === rootOwnerId &&
    row.originOwnerId === original.ref.ownerId && row.canCancel, '移交后控制未随真实所有权变化');
  const movedInspection = await inspect(page, hostRef(session, moved));
  check(moved.ref.generation === original.ref.generation && movedInspection.pids?.includes(pid) &&
    (await deniedJob(page, hostRef(session, original))).outcome === 'not_found' &&
    (await deniedJob(page, hostRef({ ...session, runtimeEpoch: session.runtimeEpoch - 1 }, moved))).outcome !== 'cancel_requested' && !gone(pid),
  '过期所有权/纪元能控制移交后的真实进程，或移交错误地重新派发');
  await within(drawer, 'job-handoff').waitFor();
  await within(drawer, 'job-stop').waitFor();
  await ctx.shot('overview-job-after-handoff');
  const panel = await overview(page);
  const originalAgent = within(panel, 'overview-agent', child.agentId);
  if (!await originalAgent.isVisible()) await within(panel, 'overview-agent-group', 'settled').locator('summary').click();
  await originalAgent.click();
  check(!await input(page).isEditable() && !await button(detail(page), '停止此代理').isVisible(), '交接后原子代理仍可控制');
  await pane(ctx, ctx.other);
  const other = await turn(ctx, `${marks.other} 不使用任何工具，只回答「独立项目」。`, '独立项目');
  await other.done();
  await composer(page).fill(marks.draft);
  const otherOwner = await tab(page, other.id);
  check(other.id !== run.id && !await view(page, 'job-row', moved.ref.jobId).isVisible() &&
    !(await jobs(page, other.id)).running.length && (await deniedJob(page, hostRef(otherOwner, moved))).outcome === 'not_found' &&
    !gone(pid), '其他项目打开或控制了别的会话的作业');
  await select(page, run.id);
  drawer = await openJob(page, moved.ref.jobId);
  await within(drawer, 'job-stop').click();
  await select(page, other.id);
  await composer(page).focus();
  await observed(ctx, () => gone(pid), '新所有者通过 UI 停止后，真实进程没有退出');
  await listed(ctx, run, row => row.ref.jobId === moved.ref.jobId && row.status === 'cancelled', '新所有者停止后没有记录终态');
  await observed(ctx, () => run.events('agent_end').length === 1, '移交后实际主轮未结束');
  check(await current(page).getAttribute('data-session-row') === other.id && await composer(page).inputValue() === marks.draft &&
    await focused(composer(page)) && !await view(page, 'job-row', moved.ref.jobId).isVisible(), '后台结算串入对照会话、抢焦点或修改独立草稿');
  await select(page, run.id);
  await run.done();
  ctx.passed('原所有者、旧纪元和他项目不能控制；移交不重跑，新所有者由正式 UI 停止实际进程');
}

const enabled = { eval: { py: false, js: true, autoProvision: false } };
export const scenarios = {
  'overview-runtime': { marks: ['root', 'steer', 'wait', 'eval', 'shouldnotfinish', 'sample', 'sampleUpdate', 'sampleFinal', 'expiry'], budget: 20,
    settings: enabled, window: wide, prepare: prepareProcesses, run: runtime },
  'overview-handoff': { marks: ['root', 'child', 'draft', 'other'], budget: 14, window: wide,
    settings: { task: { batch: true, eager: false, pendingJobs: 'handoff', maxRecursionDepth: 2, isolation: { enabled: false } } },
    prepare: prepareHandoff, run: handoff },
};
