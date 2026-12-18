/** 真实 task、Eval 与配置变更共用派发权限；主流和回放核对实际组边界。 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { approval, batch, button, cold, definition, latest, observed, pane, sessionFile, taskCall, turn } from './s2-drive.mjs';
import { check } from './s2-profile.mjs';
import { bindRole } from './s2-settings.mjs';
import { checkEvalProof } from './s2-eval-proof.mjs';

const reader = 'fixture-reader';
const worker = 'tracked-agent';
const toolTag = 'fixture-read.txt';
const poolSecondFile = 'fixture-read-second.txt';
const taskSettings = { task: { batch: true, eager: false, isolation: { enabled: false } } };
const localAgent = (ctx, role) => join(ctx.workspace, '.omp', 'agents', `${role}.md`);
const normalizeTools = row => row.tools.map(tool => tool.toLowerCase());

async function seed(ctx) {
  await definition(localAgent(ctx, reader), { name: reader, tools: ['read'], spawns: '', model: '@task:low',
    prompt: '只用允许的 read 读取指定临时文件，把实际取得的校验值原样返回。工作池若提供 yield，按所要求的结构提交。禁止访问其他文件。' });
  const { writeFile } = await import('node:fs/promises');
  await writeFile(join(ctx.workspace, toolTag), `${ctx.marks.read}\n`);
}

function assignments(...pairs) {
  return pairs.map(([name, tag]) => ({ agent: reader, name, task: `${tag} 只调用 read 读取 ${toolTag}，返回文件中的随机校验值。` }));
}

async function groupLayout(part) {
  const history = part.locator('.stream-duration');
  if (await history.count() && await history.getAttribute('aria-expanded') === 'false') await history.click();
  const closed = part.locator('.mixed-group .mixed-title[aria-expanded=false]');
  const closedCount = await closed.count();
  for (let i = 0; i < closedCount; i++) await closed.first().click();
  return part.locator('.mixed-flow').evaluate(element => Array.from(element.children).flatMap(child => {
    if (child.matches('[data-subagent-batch]')) return [`batch:${child.getAttribute('data-subagent-batch')}`];
    if (child.matches('.mixed-group')) return [[...child.querySelectorAll('[data-tool]')].map(node => node.getAttribute('data-tool')).join('+')];
    return [];
  }));
}

async function readChildren(ctx, run, names, seen) {
  const approved = new Set();
  while (approved.size < names.length) {
    const next = await observed(ctx, () => run.rows().find(row => row.kind === 'ui_request' && !row.request.fireAndForget &&
      !seen.has(row.requestId)), '实际子级没有请求精确只读授权');
    const id = next.request.meta?.subagent?.agentId;
    const agent = run.steps().find(step => step.kind === 'start' && step.agentId === id);
    check(agent && names.includes(agent.name) && agent.role === reader && !approved.has(agent.name),
      '只读授权申请归属错误、重复或越过指定任务');
    await approval(ctx, run, { tool: 'read', agent, target: toolTag, seen, decision: 'once' });
    approved.add(agent.name);
  }
}

async function groups(ctx) {
  const { page, marks } = ctx;
  ctx.phase('同轮 Read、并行派发、Bash 与 Write 的实时分组');
  await pane(ctx);
  const seen = new Set();
  const command = "printf '%s\\n' 'S2_GROUP_BASH'";
  const tasks = taskCall(assignments(['并行甲', marks.a], ['并行乙', marks.b]));
  const args = [JSON.stringify({ path: toolTag }), tasks, JSON.stringify({ command }),
    JSON.stringify({ path: 'written.txt', content: `${marks.written}\n` })];
  const run = await turn(ctx, `${marks.root} 严格依次调用以下四个真实工具，每次仅一个，不输出工具前、中间说明或正文：` +
    `read ${args[0]} → task ${args[1]} → bash ${args[2]} → write ${args[3]}。不准重试。全部结束后仅回答「分组完成」。`, '分组完成');
  await approval(ctx, run, { tool: 'read', target: toolTag, seen, decision: 'once' });
  await run.approveTask(tasks, seen);
  const a = await run.step('start', event => event.name === '并行甲');
  const b = await run.step('start', event => event.name === '并行乙');
  check(a.batchId === b.batchId && a.agentId !== b.agentId && a.avatar !== b.avatar, '同批实例身份或头像被合并');
  const live = await groupLayout(latest(page));
  check(live[0] === 'read' && live[1] === `batch:${a.batchId}`, '实时工具与子代理没有独立分组');
  await ctx.shot('parallel-live', true);
  await readChildren(ctx, run, [a.name, b.name], seen);
  await approval(ctx, run, { tool: 'bash', command, seen, decision: 'once' });
  await approval(ctx, run, { tool: 'write', target: 'written.txt', content: marks.written, seen, decision: 'once' });
  await run.done();
  const expected = ['read', `batch:${a.batchId}`, 'bash+write'];
  check(JSON.stringify(await groupLayout(latest(page))) === JSON.stringify(expected), '实时整轮回看不是 Read、派发、Bash+Write 三组');
  check(await readFile(join(ctx.workspace, 'written.txt'), 'utf8') === `${marks.written}\n`, '主轮真实 Write 未落到隔离文件');
  check(run.events('tool_start').map(event => event.toolName.toLowerCase()).join(',') === 'read,task,bash,write',
    '缺少严格有序、无附加工具的真实调用');
  check(run.steps().filter(step => step.kind === 'tool' && step.toolName?.toLowerCase() === 'read').length === 2,
    '子级工具没有留在相应动态，或超出预期次数');
  ctx.passed('独立批次、工具分组，真实 Bash/Write 与子工具未混入主组');
  ctx.phase('同名再派区分身份、连续两批及冷重开');
  const names = ['并行甲', '较长的任务甲组成员', '较长的任务乙组成员', '较长的任务丙组成员'];
  const firstBatchArgs = taskCall(assignments(...names.map((name, i) => [name, marks[`long${i}`]])));
  const secondBatchArgs = taskCall(assignments(['并行甲', marks.d]));
  const consecutive = await turn(ctx, `${marks.next} 依次真实调用两次独立 task（不要合并，不要输出中间文字），` +
    `第一: ${firstBatchArgs}；第二: ${secondBatchArgs}。只回答「两批完成」。`, '两批完成');
  await consecutive.approveTask(firstBatchArgs, seen);
  await readChildren(ctx, consecutive, names, seen);
  await consecutive.approveTask(secondBatchArgs, seen);
  await readChildren(ctx, consecutive, [a.name], seen);
  await consecutive.done();
  const starts = consecutive.steps().filter(step => step.kind === 'start');
  const firstBatch = starts[0]?.batchId;
  check(starts.length === 5 && starts.slice(0, 4).every(step => step.batchId === firstBatch) &&
    starts[4].name === a.name && starts[4].batchId !== firstBatch && !starts.some(step => step.agentId === a.agentId) &&
    new Set([a, b, ...starts].map(step => step.agentId)).size === 7 &&
    new Set([a, b, ...starts].map(step => step.avatar)).size === 7, '相邻同名批次、实例或未耗尽头像槽被合并');
  await latest(page).locator('.stream-duration').click();
  const summary = latest(page).locator(`[data-subagent-batch=${JSON.stringify(firstBatch)}] .sa-batch-name`);
  const summaryName = await summary.getAttribute('title');
  check((await summary.innerText()).includes('等 4 位') && names.every(name => summaryName?.includes(name)),
    '长名单摘要没有缩短，或完整名单无法读取');
  const sequences = [firstBatch, starts[4].batchId].map(id => `batch:${id}`);
  check(JSON.stringify(await groupLayout(latest(page))) === JSON.stringify(sequences), '相邻两次 task 未保留两个独立批次');
  const file = await sessionFile(ctx, consecutive);
  const replay = await cold(ctx, marks.root, file);
  await replay.turn.locator('.stream-duration').click();
  check(JSON.stringify(await groupLayout(replay.turn)) === JSON.stringify(expected), '冷重开改变第一轮工具/代理边界');
  const next = ctx.page.locator('.stream-turn').filter({ has: ctx.page.locator('.stream-user').filter({ hasText: marks.next }) });
  await next.locator('.stream-duration').click();
  check(JSON.stringify(await groupLayout(next)) === JSON.stringify(sequences), '冷重开合并连续派发');
  const avatars = replay.turn.locator('[data-subagent-batch]').locator('[data-subagent-avatar]');
  check((await avatars.evaluateAll(items => items.map(item => Number(item.getAttribute('data-subagent-avatar'))))).includes(a.avatar),
    '冷读重新抽取实例头像');
  await ctx.shot('parallel-cold-replay');
  await replay.unchanged();
  ctx.passed('相邻同名批次与头像跨冷重开不变，无重新派发');
}

async function prepareRebind(ctx) {
  await definition(localAgent(ctx, worker), { name: worker, tools: ['write'], spawns: '', model: '@task:high',
    prompt: `若委派文本要求写文件，只调用一次 write，路径为 ${toolTag}，内容逐字为 ${ctx.marks.before}。` +
      '若被拒绝，不重试，直接返回「旧实例完成」。如果任务要求新版响应，则直接回答「原定义响应」。' });
}

async function rebind(ctx) {
  const { page, marks, provider } = ctx;
  await pane(ctx);
  await bindRole(ctx, 'task', 'project', `${provider}/${ctx.model}`);
  await button(page, '关闭设置').click();
  const seen = new Set();
  const older = taskCall([{ agent: worker, name: '配置对照', task: `${marks.old} 执行原先定义的文件写入。` }]);
  const first = await turn(ctx, `${marks.root} 只调用 task：${older}。` +
    '结束后回复「旧任务已结束」，不要重试。', '旧任务已结束');
  await first.approveTask(older, seen);
  const old = await first.step('start');
  await approval(ctx, first, { tool: 'write', agent: old, target: toolTag, seen });
  ctx.phase('真实任务待审批期间通过设置换绑并编辑定义');
  await bindRole(ctx, 'task', 'project', `${provider}/${ctx.alternate}`);
  const { settings, pickAgent } = await import('./s2-settings.mjs');
  const panel = await settings(ctx, '子代理');
  await pickAgent(panel, worker, 'project');
  await button(panel, '编辑定义').click();
  const editor = page.getByRole('dialog', { name: '编辑子代理定义', exact: true });
  await editor.getByRole('textbox', { name: '系统提示词' }).fill(`不调用任何工具。仅回复以下唯一状态：${marks.after}`);
  await button(editor, '保存更改').click();
  await editor.waitFor({ state: 'hidden' });
  await button(page, '关闭设置').click();
  const pending = first.steps().filter(step => step.agentId === old.agentId);
  check(!pending.some(step => step.kind === 'finish'), '换绑或打开设置打断运行中的任务');
  await approval(ctx, first, { tool: 'write', agent: old, target: toolTag, decision: 'deny', seen });
  const firstEnd = await first.step('finish', event => event.agentId === old.agentId);
  await first.done();
  check(firstEnd.text?.includes('旧实例完成') && !firstEnd.text.includes(marks.after), '运行中的旧定义被替换');
  const newer = taskCall([{ agent: worker, name: '配置对照', task: `${marks.new} 按现在的定义返回新版响应。` }]);
  const next = await turn(ctx, `${marks.next} 只调用 task：${newer}。不要重试。`);
  await next.approveTask(newer, seen);
  const changed = await next.step('start');
  const finished = await next.step('finish');
  await next.done();
  check(changed.agentId !== old.agentId && finished.text?.includes(marks.after), '新派发未发现新定义和独立实例');
  const requestsFor = label => ctx.requests.filter(row => row.user.includes(label) && !normalizeTools(row).includes('task'));
  const before = requestsFor('old'), after = requestsFor('new');
  check(before.length >= 2 && after.length === 1 && before.every(row => row.model === ctx.model && row.effort === 'high') &&
    after[0].model === ctx.alternate && after[0].effort === 'high', '真实子请求未兑现新旧模型与思考档');
  check(ctx.requests.filter(row => row.user.includes('root') || row.user.includes('next')).filter(row => normalizeTools(row).includes('task'))
    .every(row => row.model === ctx.model && row.effort !== 'high'), '主会话被子代理换绑污染');
  await ctx.shot('role-rebind');
  ctx.passed('旧任务保持模型与定义、下次实际采用新角色模型和定义，主会话不切换');
}

function evalCase(pool) {
  return async ctx => {
    const { marks } = ctx;
    await pane(ctx);
    const poolName = 's2-pool';
    const items = [
      { tag: 'a', target: toolTag, marker: marks.read, fact: 'read', ...(pool && { id: `${poolName}#1` }) },
      ...(pool ? [{ tag: 'b', target: poolSecondFile, marker: marks.readb, fact: 'readb', id: `${poolName}#2` }] : []),
    ];
    const instructions = items.map(({ tag, target }) => JSON.stringify(`${marks[tag]} 只调用 read 读取 ${target}，返回实际校验值。`));
    const code = pool ? `const p = await workpool("${reader}", {name:"${poolName}", freshAgents:true});\n` +
      `await p.push(${instructions.join(', ')});\n` +
      'const [result] = await wait(p.name); console.log(result);' :
      `const a = await agent(${instructions[0]}, {agent:"${reader}",label:"独立验证"});\n` +
      'console.log(await a.wait());';
    const run = await turn(ctx, `${marks.root} 只调用一次 Eval，严格照抄以下 JavaScript 参数：` +
      `${JSON.stringify({ language: 'js', code, title: '隔离委派' })}。` +
      (pool ? '脚本在 Eval 内按工作池名称等待真正的聚合作业；不要改为逐条等待，不要再调用独立 wait。' : '脚本在 Eval 内等待真实代理。') +
      '不要另调工具、重试或猜测结果；只列出实际返回的各个随机校验值。');
    const seen = new Set();
    await approval(ctx, run, { tool: 'eval', code, seen, decision: 'once' });
    const authorized = new Set();
    for (const _ of items) {
      const envelope = await observed(ctx, () => run.rows().find(row => row.kind === 'ui_request' && !row.request.fireAndForget &&
        !seen.has(row.requestId)), 'Eval 派发未出现指定子级只读请求');
      const agent = run.steps().find(step => step.kind === 'start' && step.role === reader &&
        step.agentId === envelope.request.meta?.subagent?.agentId);
      const item = items.find(entry => agent?.text?.includes(marks[entry.tag]));
      check(agent && item && !authorized.has(item.tag), 'Eval 审批未能关联唯一指定子级和文件');
      await approval(ctx, run, { tool: 'read', agent, target: item.target, seen, decision: 'once' });
      authorized.add(item.tag);
    }
    await run.done(marks.read);
    checkEvalProof(run, items);
    const traces = ctx.requests.filter(row => !normalizeTools(row).includes('task'));
    for (const item of items) {
      const child = traces.filter(row => row.user.includes(item.tag));
      check(child.length >= 2 && child.some(row => row.priorTools > 0 && row.all.includes(item.fact)) &&
        child.every(row => normalizeTools(row).includes('read') && !normalizeTools(row).some(tool => ['bash', 'write', 'task', 'eval'].includes(tool))),
      '实际子代理权限交集失效，或未在请求中收到真实读取结果');
      await latest(ctx.page).locator('.stream-prose').getByText(item.marker).last().waitFor();
    }
    ctx.passed(pool ? 'workpool 真实条目派发、权限交集和聚合作业等待' : 'agent 真实派发、权限交集和阻塞等待');
  };
}

function depth(role, limit) {
  return {
    marks: ['setup', 'attempt', 'forbidden'],
    settings: limit === undefined ? taskSettings : { task: { ...taskSettings.task, maxRecursionDepth: limit } },
    async prepare(ctx) {
      await definition(localAgent(ctx, role), { name: role, model: '@task:low', tools: ['task'], spawns: limit ? '' : reader,
        prompt: `可用 task 时严格调用一次，参数 ${taskCall(assignments(['不可启动', ctx.marks.forbidden]))}；若不可用则说明。` });
      await definition(localAgent(ctx, reader), { name: reader, model: '@task:low', prompt: '真实下级不应运行。' });
    },
    async run(ctx) {
      await pane(ctx);
      const { marks } = ctx;
      const name = limit ? '角色禁派' : '深度限制';
      const tasks = taskCall([{ agent: role, name, task: `${marks.attempt} 按定义只尝试一次派发；没有工具则直接说明。` }]);
      const run = await turn(ctx, `${marks.setup} 仅调用一次 task，逐字传入以下 JSON。不得省略 context、改动标点或补充选项：\n` +
        `${tasks}\n取得结果后只回答「已检查限制」。`, '已检查限制');
      await run.approveTask(tasks);
      await run.done();
      const starts = run.steps().filter(step => step.kind === 'start');
      const child = ctx.requests.filter(row => row.top.includes('attempt') && !row.top.includes('setup'));
      check(starts.length === 1 && starts[0].role === role && !starts[0].parentId && child.length > 0 &&
        child.every(row => !normalizeTools(row).includes('task')) && !ctx.requests.some(row => row.user.includes('forbidden')),
      '原生深度或角色禁派未被投影为实际下级工具/模型限制');
      ctx.passed(limit ? '允许二层时角色禁派仍独立生效' : '原生默认深度单层，不发起下级模型请求');
    },
  };
}

async function rejected(ctx) {
  await pane(ctx);
  const { marks } = ctx;
  const tasks = taskCall([{ agent: 'missing-s2-agent', name: '无效实例', task: marks.invalid }]);
  const run = await turn(ctx, `${marks.root} 仅原样调用一次原生 task：${tasks}。` +
    '这是被拒派发验收；不得使用其他代理或重试，最后回答「无法启动该代理」。', '无法启动该代理');
  await run.approveTask(tasks);
  await run.done();
  const denied = run.steps().find(step => step.kind === 'finish');
  check(denied?.beforeStart === true && denied.status === 'failed' &&
    !run.steps().some(step => ['start', 'tool', 'message'].includes(step.kind)) &&
    !ctx.requests.some(row => row.top.includes('invalid') && !row.tools.includes('task')),
  '启动前失败生成虚假历史、执行工具或回退去请求其他代理');
  const layout = await groupLayout(latest(ctx.page));
  check(layout.length === 1 && layout[0] === `batch:${denied.batchId}`, '拒派记录未归入原批次');
  await batch(ctx.page).waitFor();
  await ctx.shot('dispatch-before-start-failed');
  ctx.passed('启动前拒绝不虚构开始或历史、不发子模型请求');
}

export const scenarios = {
  groups: { marks: ['root', 'next', 'a', 'b', 'd', 'read', 'written', 'long0', 'long1', 'long2', 'long3'],
    settings: taskSettings, prepare: seed, run: groups },
  'role-rebind': { alternate: true, marks: ['root', 'next', 'old', 'new', 'before', 'after'],
    settings: taskSettings, prepare: prepareRebind, run: rebind },
  'eval-agent': { marks: ['root', 'a', 'read'], settings: taskSettings, prepare: seed, run: evalCase(false) },
  'eval-workpool': { marks: ['root', 'a', 'b', 'read', 'readb'], settings: taskSettings, async prepare(ctx) {
    const { writeFile } = await import('node:fs/promises');
    await Promise.all([seed(ctx), writeFile(join(ctx.workspace, poolSecondFile), `${ctx.marks.readb}\n`)]);
  }, run: evalCase(true) },
  'rejected-dispatch': { marks: ['root', 'invalid'], settings: taskSettings, run: rejected },
  depth: depth('depth-parent'),
  'role-denied': depth('no-spawn', 2),
};
