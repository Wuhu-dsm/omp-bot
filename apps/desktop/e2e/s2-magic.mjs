/** B 门禁可独立复跑，不改变 A 的场景和评分范围。 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { approval, button, definition, detail, focusAgent, input, mainInput, networkSnapshot, observed, pane, taskCall, turn } from './s2-drive.mjs';
import { check } from './s2-profile.mjs';
import { editors } from './s2-magic-editor.mjs';
import { delivery, dependencies, effort, enabled, fixture, limits, paint, rich, switchModel, words } from './s2-magic-turns.mjs';
import { fingerprint } from './s2-magic-wire.mjs';

const role = 'magic-note-reader';
const leaseFile = 'magic-approval.txt';

async function prepareChild(ctx) {
  await definition(join(ctx.workspace, '.omp', 'agents', `${role}.md`), { name: role, tools: ['write'], spawns: '',
    model: '@task:low', prompt: '严格按单一任务执行。若操作拒绝，不得重试。合并等待时收到的定向补充，并逐字返回其中的回显标记。' });
}

async function subagent(ctx) {
  const { page, marks } = ctx;
  await pane(ctx);
  await effort(page, 'high');
  const childPrompt = `${marks.child}\n只调用一次 write，逐字参数 ${JSON.stringify({ path: leaseFile, content: marks.child })}。` +
    '\n父级任务含 ultrathink，但它只作字形反例。若操作被拒绝切勿重试。收到定向补充时请逐字回显其中标记。';
  // 子级工具由代理定义收窄。原生 tasks[].tools 是 Eval 自定义工具声明而不是执行器权限。
  const command = taskCall([{ agent: role, name: '原词定向验收', task: childPrompt }]);
  const root = `${marks.root}\n只调用一次 task，参数逐字为 \`${command}\`。收到实际结果后仅回答「定向已确认」。\n${marks.root}`;
  const run = await turn(ctx, root, '定向已确认');
  await run.approveTask(command);
  const child = await run.step('start', row => row.role === role && row.name === '原词定向验收');
  const pending = await approval(ctx, run, { tool: 'write', agent: child, target: leaseFile, seen: run.approved });
  await focusAgent(ctx, child);
  const panel = detail(page);
  const parent = panel.locator('[data-subagent-from=parent]').filter({ hasText: '父级任务含 ultrathink' });
  await parent.waitFor();
  check(!await parent.locator('[data-magic-word]').count(), '父级任务被装饰为用户的原词');
  const direct = fixture(ctx, 'direct', '请 chillax！再说 ultrathink。', ' ultrathink chillax');
  const mainDraft = '主输入独立草稿';
  const childInput = input(page);
  await mainInput(page).fill(mainDraft);
  await childInput.fill(direct.body);
  await paint(ctx, panel.locator('[data-magic-preview]'), ['chillax', 'ultrathink']);
  await ctx.shot('magic-subagent-preview');
  const userMessages = () => run.steps().filter(row => row.kind === 'message' && row.from === 'user');
  const before = ctx.requests.length;
  await button(panel, '发送给子代理').click();
  // 点击只启动 IPC；产品收到已受理回执后，才删除该实例原先发送的草稿。
  const ready = panel.locator('#subagentAction[data-action=stop]:enabled');
  const rejected = page.getByText('补充未送达，已保留草稿', { exact: true });
  await observed(ctx, async () => {
    check(await mainInput(page).inputValue() === mainDraft, '异步定向发送覆盖了主输入草稿');
    check(!await rejected.isVisible(), '真实子代理拒绝定向补充并保留草稿');
    return await ready.count() === 1 && await childInput.inputValue() === '';
  }, '没有收到真实受理回执并清空指定子代理的草稿', 8000);
  // 原生 joinActiveTurn 只确认入队；工具等待批准期间不得先产生用户消息或启动下一模型请求。
  const stillPending = await approval(ctx, run, { tool: 'write', agent: child, target: leaseFile, seen: run.approved });
  check(stillPending.requestId === pending.requestId && !run.events('ui_cancelled').some(event => event.requestId === pending.requestId) &&
    before === 2 && ctx.requests.length === before && !userMessages().length && !run.events('agent_end').length,
  '定向补充没有等待实际批准边界，或已代答、派发模型或结算');
  await ctx.shot('magic-subagent-queued');
  const denied = await approval(ctx, run, { tool: 'write', agent: child, target: leaseFile, seen: run.approved, decision: 'deny' });
  check(denied.requestId === pending.requestId, '拒批未匹配等待边界上的同一请求');
  const sent = await run.step('message', row => row.agentId === child.agentId && row.from === 'user' && row.text === direct.body);
  const bubble = panel.locator(`[data-subagent-message=${JSON.stringify(sent.id)}] .sa-message-body`);
  await paint(ctx, bubble, ['chillax', 'ultrathink']);
  check(await bubble.innerText() === direct.body, '定向补充改写了原文');
  await ctx.shot('magic-subagent-sent');
  await run.done();
  check(userMessages().length === 1 && userMessages()[0]?.id === sent.id, '定向原文重复投递或串入其他子代理');
  await run.step('finish', row => row.agentId === child.agentId && row.status === 'done' && row.text?.includes(direct.answer));
  const directed = fingerprint(direct.body);
  const actual = await observed(ctx, () => ctx.requests.find(row => row.terminal && row.magic.originals.direct?.includes(directed)),
    '实际子模型没有收到完整定向补充或缺少真实 SSE 终态');
  check(actual.id === 3 && actual.priorTools === 1 && actual.http === 200 && actual.forwardedHash === actual.magic.hash &&
    actual.tools.map(name => name.toLowerCase()).join(',') === 'write' &&
    ctx.requests.length === 4 && ctx.requests.every(row => row.http === 200 && row.forwardedHash === row.magic.hash && row.terminal),
  '定向补充未随拒绝结果投递给指定子级，或产生额外模型请求、缺少真实上游终态');
  const result = panel.locator('.sa-final').filter({ hasText: direct.answer });
  await result.waitFor();
  check(!await result.locator('[data-magic-word]').count() &&
    !await panel.locator('[data-subagent-from=child] [data-magic-word]').count(), '子代理回答被当作用户原词装饰');
  check(await readFile(join(ctx.workspace, leaseFile)).then(() => false, error => error.code === 'ENOENT'), '拒绝操作仍写入隔离项目');
  ctx.passed('定向草稿和真实用户补充着色；父级任务、子级回答不着色；拒绝保持无副作用');
}

async function off(ctx) {
  const silent = networkSnapshot(ctx);
  const input = mainInput(ctx.page);
  await input.fill(rich);
  check(await input.inputValue() === rich && !await ctx.page.locator('[data-magic-preview], [data-magic-word]').count(),
    '总开关关闭后不是未经装饰的原生原文');
  await ctx.shot('magic-disabled');
  check(!ctx.win.pids.size && (await ctx.page.evaluate(() => window.ompDesktop.host.listTabs())).length === 0,
    '关闭魔法词的离线输入仍创建了运行会话');
  silent();
  ctx.passed('全局关闭不绘制、不启动内核、不联网');
}

export const scenarios = {
  ...editors,
  'magic-words': { marks: ['first', 'both', 'chill', 'ignored'], budget: 4, magic: limits, settings: enabled, run: words },
  'magic-model-switch': { alternate: true, marks: ['before', 'after'], budget: 2, magic: limits, settings: enabled, run: switchModel },
  'magic-tools-closed': dependencies(false, false),
  'magic-tools-task': dependencies(true, false),
  'magic-tools-eval': dependencies(false, true),
  'magic-tools-open': dependencies(true, true),
  'magic-queue': delivery('queue'),
  'magic-withdraw': delivery('withdraw'),
  'magic-steer': delivery('steer'),
  'magic-switch-off': { offline: true, budget: 0, magic: limits, run: off },
  'magic-subagent': { marks: ['root', 'child', 'direct'], budget: 4, magic: limits, settings: {
    ...enabled, task: { batch: true, eager: false, maxRecursionDepth: 2, isolation: { enabled: false } },
  }, prepare: prepareChild, run: subagent },
};
