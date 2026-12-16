/** 并发、审批、单停、移交和后台连续性均观察真实 SDK 生命周期。 */
import { readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { approval, button, byId, current, definition, detail, focusAgent, input, mainInput, observed, pane,
  taskCall, tree, turn } from './s2-drive.mjs';
import { retryCase } from './s2-retry.mjs';
import { check } from './s2-profile.mjs';

const helper = 'fixture-helper';
const childRole = 'fixture-child';
const branch = 'fixture-branch';
const file = (ctx, role) => join(ctx.workspace, '.omp', 'agents', `${role}.md`);
const task = { batch: true, eager: false, isolation: { enabled: false } };
const absent = async path => !(await readFile(path).then(() => true, error => {
  if (error.code !== 'ENOENT') throw error;
  return false;
}));
const writePrompt = (name, text) => `只调用一次 write，参数逐字为 ${JSON.stringify({ path: name, content: text })}，拒绝不得重试。`;
const pendingFor = run => run.rows().filter(row => row.kind === 'ui_request' && !row.request.fireAndForget &&
  !run.approved.has(row.requestId));
const markFor = (ctx, kind, suffix) => ctx.marks[`${kind}${suffix}`];

async function prepareHelpers(ctx) {
  // SDK 的 tasks[].tools 是 Eval 自造工具，并非角色权限。用真实角色声明验证禁派与桌面白名单。
  await definition(file(ctx, helper), { name: helper, model: '@task:low', tools: ['write', 'task', 'video_read'], spawns: '',
    prompt: '严格依次执行分发的单一任务或各步骤。每个步骤只执行该步骤；文件写入需等待实际批准，拒绝不重试。' +
      '若等待中收到用户补充，结束时完整回显该补充的校验标记，否则不要猜测标记。' });
}

function duo(ctx, steps) {
  return ['a', 'b'].map(suffix => {
    const write = writePrompt(`output-${suffix}.txt`, markFor(ctx, 'value', suffix));
    return { agent: helper, name: `任务${suffix === 'a' ? '甲' : '乙'}`,
      ...(steps ? { steps: [`${ctx.marks[suffix]} 不调用工具，完整返回阶段标记 ${markFor(ctx, 'stage', suffix)}，不结束整个任务。`, write] }
        : { task: `${ctx.marks[suffix]} ${write} 无论允许、停止或拒绝，只根据真实结果完成。` }),
    };
  });
}

async function concurrent(ctx) {
  const { page, marks } = ctx;
  const seen = new Set();
  await pane(ctx);
  const tasks = taskCall(duo(ctx, true));
  const run = await turn(ctx, `${marks.root} 只真实调用一次批量 task，参数逐字为 ${tasks}。` +
    '不重试，不代答工具审批。收到真实结果后只回答「两项已报告」。', '两项已报告');
  await run.approveTask(tasks, seen);
  const a = await run.step('start', step => step.name === '任务甲');
  const b = await run.step('start', step => step.name === '任务乙');
  await observed(ctx, () => pendingFor(run).length === 2, '两项未同时停驻在独立审批');
  const report = await run.step('message', step => step.agentId === a.agentId && step.from === 'child' && step.text?.includes(marks.stagea));
  check(!run.steps().some(step => step.kind === 'finish') && !run.events('agent_end').length, '阶段报告被误当成完成');
  check(a.batchId === b.batchId && a.avatar !== b.avatar, '并行任务未保持同批或头像身份不唯一');
  const requests = ctx.requests.filter(row => !row.tools.includes('task'));
  const columns = ['a', 'b'].map(name => requests.find(row => row.user.includes(name)));
  check(columns.every(Boolean) && columns.every(row => row.model === ctx.model && row.effort === 'low' &&
    row.tools.includes('write') && !row.tools.some(tool => ['bash', 'task', 'eval', 'video_read'].includes(tool))), '真实并发出站的工具交集、模型或原生档位错误');
  const [first, second] = [...columns].sort((l, r) => l.dispatchedAt - r.dispatchedAt);
  check(second.dispatchedAt < (first.end ?? first.headersAt ?? 0), '两项真实上游请求没有重叠');
  ctx.passed('并发真实出站、独立停驻、工具交集和阶段报告不是终态');

  ctx.phase('定向补充、独立草稿、串行审批与拒绝无副作用');
  await mainInput(page).fill(marks.main);
  await focusAgent(ctx, a);
  await input(page).fill(marks.direct);
  await focusAgent(ctx, b);
  check(await input(page).inputValue() === '', '切换实例读取到另一个子代理草稿');
  await input(page).fill(marks.unsent);
  await focusAgent(ctx, a);
  check(await input(page).inputValue() === marks.direct, '切换后丢失定向补充草稿');
  await button(detail(page), '发送给子代理').click();
  check(await mainInput(page).inputValue() === marks.main && await input(page).inputValue() === '', '子代理提交覆盖主输入或未清理本实例稿');
  check(pendingFor(run).length === 2 && await absent(join(ctx.workspace, 'output-a.txt')) && await absent(join(ctx.workspace, 'output-b.txt')),
    '定向补充代答审批或提前执行写入');
  await ctx.shot('concurrent-parked');
  for (const row of pendingFor(run)) {
    const origin = row.request.meta?.subagent?.agentId;
    check(origin === a.agentId || origin === b.agentId, '审批归属陌生实例');
    const yes = origin === a.agentId;
    await approval(ctx, run, { tool: 'write', agent: yes ? a : b, target: `output-${yes ? 'a' : 'b'}.txt`,
      content: yes ? marks.valuea : marks.valueb, seen, decision: yes ? 'once' : 'deny' });
  }
  await run.done();
  const messages = run.steps().filter(step => step.kind === 'message' && step.text?.includes(marks.direct));
  check(messages.filter(step => step.from === 'user').length === 1 && messages.every(step => step.agentId === a.agentId) &&
    !ctx.requests.some(row => row.user.includes('b') && row.user.includes('direct')),
  '定向消息重复投递或发到另一实例');
  check(await readFile(join(ctx.workspace, 'output-a.txt'), 'utf8') === marks.valuea &&
    await absent(join(ctx.workspace, 'output-b.txt')), '批准与拒绝的真实磁盘结果不符');
  const receipts = page.locator('.stream-turn[data-latest] [data-subagent-receipt]');
  check(await receipts.count() === 2 && run.steps().filter(step => step.kind === 'finish').length === 2,
    '授权回执和任务结果没有分别展示');
  await focusAgent(ctx, a);
  check(!await input(page).isEditable(), '终态子输入仍可改写');
  const matching = page.locator(`[data-subagent-message=${JSON.stringify(report.id)}]`);
  await matching.and(page.locator('[data-subagent-side=detail]')).waitFor();
  await matching.and(page.locator('[data-subagent-side=main]')).waitFor();
  check(await matching.count() === 2, '两侧不是同一条共享消息，或打开侧栏追加了重复消息');
  await ctx.shot('concurrent-directed-done');
  ctx.passed('定向补充隔离、授权回执/任务结果分开、终态详情只读');
}

async function stopPending(ctx) {
  const { marks, page } = ctx;
  await pane(ctx);
  const tasks = taskCall(duo(ctx, false));
  const run = await turn(ctx, `${marks.root} 原样调用一次 task ${tasks}。` +
    '不要重试或重新派发，等两项有结果后仅回复「其余任务继续」。', '其余任务继续');
  await run.approveTask(tasks);
  const a = await run.step('start', step => step.name === '任务甲');
  const b = await run.step('start', step => step.name === '任务乙');
  await observed(ctx, () => pendingFor(run).length === 2, '缺少两个可取消的审批请求');
  const aRequest = pendingFor(run).find(row => row.request.meta?.subagent?.agentId === a.agentId);
  check(aRequest, '待停止的任务没有对应审批');
  await focusAgent(ctx, a);
  await input(page).press('Enter');
  check(!run.steps().some(step => ['stopping', 'finish'].includes(step.kind)), '空回车触发单停');
  await button(detail(page), '停止此代理').click();
  await run.step('stopping', step => step.agentId === a.agentId);
  const stopped = await run.step('finish', step => step.agentId === a.agentId);
  check(stopped.status === 'stopped' && !run.steps().some(step => step.kind === 'finish' && step.agentId === b.agentId), '停止错误归属或被当成失败');
  await observed(ctx, () => run.events('ui_cancelled').some(event => event.requestId === aRequest.requestId), '单停未撤回对应未决审批');
  await approval(ctx, run, { tool: 'write', agent: b, target: 'output-b.txt', content: marks.valueb, decision: 'once',
    seen: new Set([aRequest.requestId]) });
  await run.done();
  const bEnd = run.steps().find(step => step.agentId === b.agentId && step.kind === 'finish');
  check(bEnd?.status === 'done' && await absent(join(ctx.workspace, 'output-a.txt')) &&
    await readFile(join(ctx.workspace, 'output-b.txt'), 'utf8') === marks.valueb, '单停误伤同级/父级或造成未授权写盘');
  await ctx.shot('stop-pending');
  ctx.passed('待审批可单停、只撤销对应请求、同级继续完成');
}

async function stopRound(ctx) {
  const { page, marks } = ctx;
  await pane(ctx);
  const tasks = taskCall(duo(ctx, false));
  const run = await turn(ctx, `${marks.root} 原样调用一次 task ${tasks}。` +
    '遇到跳过或拒绝不得重试，等待真实结果。');
  await run.approveTask(tasks);
  await observed(ctx, () => pendingFor(run).length === 2, '两项未进入主输入器的串行队列');
  const seen = new Set();
  const [first, second] = pendingFor(run);
  const pair = row => {
    const instance = run.steps().find(step => step.kind === 'start' && step.agentId === row.request.meta?.subagent?.agentId);
    check(instance && ['任务甲', '任务乙'].includes(instance.name), '出现与夹具无关的审批，未答复');
    return { agent: instance, target: instance.name === '任务甲' ? 'output-a.txt' : 'output-b.txt' };
  };
  await approval(ctx, run, { tool: 'write', ...pair(first), seen });
  ctx.observe();
  const card = page.locator('.qa-card[data-prompt=approval]');
  await button(card, '跳过').click();
  seen.add(first.requestId);
  await approval(ctx, run, { tool: 'write', ...pair(second), seen });
  check(await absent(join(ctx.workspace, 'output-a.txt')) && await absent(join(ctx.workspace, 'output-b.txt')),
    '跳过或切换队列授予了文件修改');
  await page.locator('#sendChatBtn[data-action=stop]').click();
  await run.done();
  await card.waitFor({ state: 'hidden' });
  const next = await turn(ctx, `${marks.next} 新一轮，请仅回复「新轮无旧请求」，不要调用任何工具。`, '新轮无旧请求');
  await next.done();
  check(!pendingFor(next).length && !next.steps().length && await absent(join(ctx.workspace, 'output-a.txt')) &&
    await absent(join(ctx.workspace, 'output-b.txt')), '旧队列在新轮恢复、执行了工具或重新派发代理');
  await ctx.shot('stop-round-cleared');
  ctx.passed('跳过不授权、停止整轮令旧审批失效，下一轮不复用');
}

function nestedTask(ctx) {
  return taskCall([{ name: '下级丙', agent: childRole,
    task: `${ctx.marks.child} ${writePrompt('tree-child.txt', ctx.marks.childvalue)}` }]);
}

async function prepareTree(ctx) {
  await prepareHelpers(ctx);
  await definition(file(ctx, childRole), { name: childRole, tools: ['write'], spawns: '', model: '@task:low',
    prompt: writePrompt('tree-child.txt', ctx.marks.childvalue) });
  const nested = nestedTask(ctx);
  await definition(file(ctx, branch), { name: branch, model: '@task:low', tools: ['task', 'write'], spawns: childRole,
    prompt: `严格使用一次原生 task，参数 ${nested}。等待真实结果，不重新派发。` });
}

async function stopTree(ctx) {
  const { page, marks } = ctx;
  await pane(ctx);
  const tasks = taskCall([
    { name: '父级甲', agent: branch, task: `${marks.a} 按自身定义派发一次下级。` }, duo(ctx, false)[1],
  ]);
  const run = await turn(ctx, `${marks.root} 只调用一次批量 task，原样使用参数 ${tasks}。` +
    '请求结束后只回答「树形任务已结算」。', '树形任务已结算');
  await run.approveTask(tasks);
  const a = await run.step('start', step => step.name === '父级甲');
  const b = await run.step('start', step => step.name === '任务乙');
  // 同级写入可能先入队，不能为了授权下级而跳过串行队首。
  const first = await observed(ctx, () => pendingFor(run)[0], '未收到同级或下级审批');
  const siblingFirst = first.request.meta?.subagent?.agentId === b.agentId;
  const allowSibling = seen => approval(ctx, run, { tool: 'write', agent: b, target: 'output-b.txt',
    content: marks.valueb, decision: 'once', seen });
  if (siblingFirst) await allowSibling();
  await run.approveTask(nestedTask(ctx), run.approved, a);
  const c = await run.step('start', step => step.name === '下级丙');
  check(c.parentId === a.agentId && !a.parentId && !b.parentId && a.agentId !== c.agentId, '真实根/中/子树归属错误');
  await observed(ctx, () => pendingFor(run).length === (siblingFirst ? 1 : 2), '下级和同级审批没有按真实顺序停驻');
  await button(page, '子代理').click();
  const row = byId(tree(page), a.agentId);
  const child = byId(tree(page), c.agentId).and(tree(page).locator(`[data-subagent-parent=${JSON.stringify(a.agentId)}]`));
  await child.waitFor();
  const disclosure = row.locator(':scope > .sa-tree-row > button[aria-expanded]');
  await disclosure.click();
  await child.waitFor({ state: 'hidden' });
  await disclosure.click();
  await child.waitFor();
  await ctx.shot('tree-expanded');
  await focusAgent(ctx, a);
  await button(detail(page), '停止此代理').click();
  const confirm = page.getByRole('dialog').filter({ has: button(page, '确认停止') });
  await confirm.getByText(/1\s*个.*下级|下级.*1/).first().waitFor();
  await button(confirm, '取消').click();
  check(!run.steps().some(step => step.kind === 'stopping'), '取消影响确认实际请求了停止');
  await button(detail(page), '停止此代理').click();
  await button(confirm, '确认停止').click();
  const aEnd = await run.step('finish', step => step.agentId === a.agentId);
  check(aEnd.status === 'stopped' && run.steps().filter(step => step.kind === 'stopping').every(step => step.agentId === a.agentId),
    '确认停止被扩为后代批量停止命令');
  const cRequest = pendingFor(run).find(row => row.request.meta?.subagent?.agentId === c.agentId);
  check(cRequest, '丙的原始请求缺少真实归属');
  await observed(ctx, () => run.steps().some(step => step.kind === 'finish' && step.agentId === c.agentId) ||
    run.events('ui_cancelled').some(event => event.requestId === cRequest.requestId), '未观察到实际下级处置');
  if (!siblingFirst) await allowSibling(new Set([cRequest.requestId]));
  await run.done();
  check(run.steps().filter(step => step.kind === 'finish').length === 3 && await absent(join(ctx.workspace, 'tree-child.txt')) &&
    await readFile(join(ctx.workspace, 'output-b.txt'), 'utf8') === marks.valueb, '停止树时结算或同级真实写入错误');
  ctx.passed('允许二层、显示并收展真实树、取消无动作、停止只请求所选实例');
}

async function stopRace(ctx) {
  const { page, marks } = ctx;
  await pane(ctx);
  const tasks = taskCall([duo(ctx, false)[0]]);
  const run = await turn(ctx, `${marks.root} 原样调用一次 task ${tasks}。` +
    '不要补发、重试或自行写文件；等待确认的真实结果后回复「竞态已结算」。', '竞态已结算');
  await run.approveTask(tasks);
  const a = await run.step('start');
  const seen = new Set();
  await approval(ctx, run, { tool: 'write', agent: a, target: 'output-a.txt', seen });
  await focusAgent(ctx, a);
  const stop = button(detail(page), '停止此代理');
  check(await stop.isEnabled(), '活动任务没有单停控件');
  await approval(ctx, run, { tool: 'write', agent: a, target: 'output-a.txt', content: marks.valuea, seen, decision: 'once' });
  // 工具回执与单停争用同一实例；完成先到则控件可能已注销，不补发点击。
  const clicked = await stop.click({ timeout: 1000 }).then(() => true, error => {
    if (error.name !== 'TimeoutError') throw error;
    return false;
  });
  const end = await run.step('finish', step => step.agentId === a.agentId);
  await run.done();
  check((end.status === 'done' || (clicked && end.status === 'stopped')) &&
    run.steps().filter(step => step.kind === 'finish').length === 1 && !await input(page).isEditable(),
  '停止/完成竞态产生多个终态、错标失败或保留可控制状态');
  const path = join(ctx.workspace, 'output-a.txt');
  if (end.status === 'done' || !await absent(path)) check(await readFile(path, 'utf8') === marks.valuea, '竞态导致部分或错误写入');
  ctx.passed('实际执行与单停竞态只结算一次，完成/停止互斥');
}

const jobCommand = 'node handoff.mjs &';
async function prepareHandoff(ctx) {
  await definition(file(ctx, helper), { name: helper, tools: ['bash'], spawns: '', model: '@task:low',
    blocking: false, prompt: `仅一次 bash，参数 ${JSON.stringify({ command: jobCommand, timeout: 90 })}。` +
      '不得等待该后台作业，直接交还主代理并回答「已移交」；禁止其它工具。' });
  await writeFile(join(ctx.workspace, 'handoff.mjs'), `import {existsSync, writeFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
writeFileSync('job-started.txt', 'started', {flag:'wx'});
for (let n=0; n<1600; n++) {
  if (existsSync('release-job.txt')) {
    writeFileSync('job-result.txt', ${JSON.stringify(ctx.marks.output)}, {flag:'wx'});
    console.log(${JSON.stringify(ctx.marks.output)}); process.exit(0);
  }
  await delay(50);
}
process.exitCode=7;
`);
}

async function handoff(ctx) {
  const { page, marks } = ctx;
  await pane(ctx);
  const tasks = taskCall([{ agent: helper, name: '移交任务', task: `${marks.a} 启动一次所声明的后台任务，然后移交。` }]);
  const run = await turn(ctx, `${marks.root} 只原样调用一次 task ${tasks}。` +
    '收到移交后调用 wait 获取作业真实结果；最后原样返回得到的随机标记，不扫描文件、不重新派发。');
  await run.approveTask(tasks);
  const a = await run.step('start');
  const seen = new Set();
  check(await absent(join(ctx.workspace, 'job-started.txt')), '后台进程在授权前启动');
  await approval(ctx, run, { tool: 'bash', agent: a, command: jobCommand, decision: 'once', seen });
  await run.step('handoff', step => step.agentId === a.agentId);
  const end = await run.step('finish', step => step.agentId === a.agentId);
  check(end.status === 'done' && !run.events('agent_end').length, '已移交子任务结束被误判为主轮结束');
  await observed(ctx, async () => !await absent(join(ctx.workspace, 'job-started.txt')), '实际移交进程从未执行');
  await focusAgent(ctx, a);
  check(!await input(page).isEditable() && !(await button(detail(page), '停止此代理').count()), '已交接实例可以取消其他所有者作业');
  await button(detail(page), '收起子代理').click();
  await button(page, `在${basename(ctx.other)}中新建会话`).click();
  await mainInput(page).fill(marks.main);
  await mainInput(page).focus();
  const selected = () => current(page).evaluateAll(rows => rows[0]?.getAttribute('data-session-row') ?? null);
  const currentBefore = await selected();
  await writeFile(join(ctx.workspace, 'release-job.txt'), 'release\n', { flag: 'wx' });
  await observed(ctx, () => run.events('agent_end').length === 1, '后台完成未自动唤回真实主代理');
  check(await mainInput(page).inputValue() === marks.main && await mainInput(page).evaluate(el => el === document.activeElement) &&
    await selected() === currentBefore, '后台完成切换会话、抢焦点或丢失草稿');
  check(await readFile(join(ctx.workspace, 'job-result.txt'), 'utf8') === marks.output && run.events('tool_start').some(event => event.toolName === 'wait'),
    '主级未正确等待并继续实际移交的 Bash 作业');
  await ctx.shot('background-completion');
  await page.locator(`[data-session-row=${JSON.stringify(run.id)}]`).click();
  await run.done(marks.output);
  ctx.passed('真实 Bash 作业移交和等待，后台完成不打扰当前输入');
}

const marks = ['root', 'a', 'b', 'valuea', 'valueb'];
export const scenarios = {
  concurrent: { marks: [...marks, 'stagea', 'stageb', 'main', 'direct', 'unsent'], settings: { task: { ...task, steps: true } },
    prepare: prepareHelpers, run: concurrent },
  'stop-pending': { marks, settings: { task }, prepare: prepareHelpers, run: stopPending },
  'stop-round': { marks: [...marks, 'next'], settings: { task }, prepare: prepareHelpers, run: stopRound },
  'stop-race': { marks, settings: { task }, prepare: prepareHelpers, run: stopRace },
  'stop-tree': { marks: [...marks, 'child', 'childvalue'], settings: { task: { ...task, maxRecursionDepth: 2 } }, prepare: prepareTree, run: stopTree },
  handoff: { marks: ['root', 'a', 'output', 'main'], settings: { task: { ...task, pendingJobs: 'handoff' } },
    prepare: prepareHandoff, run: handoff },
  'retry-recovered': retryCase(task, false),
  'retry-exhausted': retryCase(task, true),
};
