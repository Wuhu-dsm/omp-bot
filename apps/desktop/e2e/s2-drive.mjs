/** 所有业务操作通过正式 DOM；只读桥事件与磁盘检查独立于页面。 */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { send } from './desktop.mjs';
import { chooseApproval, chooseSettings, openCold } from './live-tools-view.mjs';
import { check, isProviderSafety, until } from './s2-profile.mjs';

export const latest = page => page.locator('.stream-turn[data-latest]');
export const batch = page => latest(page).locator('[data-subagent-batch]');
export const tree = page => page.locator('[data-subagent-tree]');
export const detail = page => page.locator('[data-subagent-pane=detail]');
export const input = page => page.locator('#subagentInput');
export const mainInput = page => page.locator('#chatInput, #welcomeInput');
export const button = (root, label) => root.getByRole('button', { name: label, exact: true });
export const current = page => page.locator('[data-session-row][aria-current=true]');
export const byId = (root, id) => root.locator(`[data-subagent-id=${JSON.stringify(id)}]`);
export const subevents = events => events.flatMap(row => row.kind === 'session_event' && row.event.type === 'subagent' &&
  row.event.subagent ? [row.event.subagent] : []);
const norm = value => resolve(value).toLowerCase();

/** 助手只能通过真实发出的工具取得随机标记，不把答案置于主轮提示中。 */
export async function definition(file, { name, description = '验收用原生代理', tools = [], spawns, blocking = true,
  model, extra = '', prompt }) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `---\nname: ${name}\ndescription: ${description}\ntools: ${JSON.stringify(tools)}\n` +
    `${spawns === undefined ? '' : `spawns: ${JSON.stringify(spawns)}\n`}${model ? `model: ${JSON.stringify(model)}\n` : ''}` +
    `blocking: ${blocking}\n${extra}---\n\n${prompt}\n`);
  return file;
}

/** 原生 task 请求参数按 SDK schema 提示，任何模型偏离都由门禁失败暴露。 */
export function taskCall(tasks) {
  return JSON.stringify({ context: '隔离项目验收，不访问项目之外的路径。', tasks: tasks.map(row => ({
    solutionSpace: '仅执行任务说明；禁止重复工具、额外执行或访问其他目录。', ...row,
  })) });
}

/** 启动状态间观察转发边界与供应商确认，不等到页面超时才报告安全阻塞。 */
export function observed(ctx, test, message, timeout) {
  return until(async () => { ctx.observe(); return test(); }, message, timeout);
}

/** 使用现场注册模型和权限设置打开独立会话。 */
export async function pane(ctx, cwd = ctx.workspace) {
  const { page } = ctx;
  await button(page, `在${basename(cwd)}中新建会话`).click();
  await chooseSettings(page, ctx.provider, ctx.model);
}

/** 发送一轮并以真实 Tab ID 关联随后所有操作。 */
export async function turn(ctx, text, ready) {
  const { page } = ctx, offset = ctx.win.events.length;
  await send(page, text);
  const id = await observed(ctx, () => current(page).getAttribute('data-session-row'), '未登记新会话');
  const rows = () => ctx.win.events.slice(offset).filter(row => row.tabId === id);
  const steps = () => subevents(rows());
  const events = type => rows().filter(row => row.kind === 'session_event' && row.event.type === type).map(row => row.event);
  const run = { id, rows, steps, events, approved: new Set(),
    approveTask(expected, seen = run.approved, agent) {
      const args = typeof expected === 'string' ? JSON.parse(expected) : expected;
      return approval(ctx, run, { tool: 'task', taskArgs: args, seen, agent, decision: 'once' });
    },
    step(kind, filter = () => true) {
      return observed(ctx, () => steps().find(step => step.kind === kind && filter(step)), `未观察到指定的子代理 ${kind} 事实`);
    },
    async done(text = ready) {
      await observed(ctx, () => events('agent_end').length > 0, '真实主轮没有完成');
      check(events('agent_end').length === 1, '同一主轮收到多个终态');
      await latest(page).and(page.locator('[data-stage=done]')).waitFor();
      if (text) await latest(page).locator('.stream-prose').getByText(text, { exact: false }).last().waitFor();
      const evidence = steps();
      check(evidence.every(step => step.turnId === evidence[0].turnId), '单轮包含其他轮的代理事件');
      check(new Set(evidence.map(step => step.id)).size === evidence.length, '代理事件 ID 被重复投递');
      const finished = evidence.filter(step => step.kind === 'finish');
      check(new Set(finished.map(step => step.agentId)).size === finished.length, '同一实例得到重复终态');
    },
  };
  return run;
}

function withoutIntent(payload) {
  const { i, ...args } = payload;
  return args;
}

function checkDelegation(request, expected) {
  const actual = request.meta?.delegation;
  check(actual && typeof actual === 'object' && !Array.isArray(actual) && isDeepStrictEqual(actual, expected),
    '实际 Task 审批参数与隔离夹具不一致；未答复');
}

/** 只批准精确的隔离夹具且仅限本次；授权前再次核对当前卡。 */
export async function approval(ctx, run, { tool, agent, target, command, code, content, taskArgs, seen = run.approved, decision }) {
  check(!decision || decision === 'deny' || decision === 'once', '不进行会话或持久授权');
  check(tool !== 'task' || taskArgs, 'Task 需要完整的预定参数');
  const candidates = () => run.rows().filter(row => row.kind === 'ui_request' && !row.request.fireAndForget &&
    !seen.has(row.requestId) && !run.approved.has(row.requestId));
  const row = await observed(ctx, () => candidates()[0], '没有产生预期的普通审批请求');
  const { request, requestId } = row;
  const rootStart = () => run.rows().find(candidate => candidate.kind === 'session_event' &&
    candidate.event.type === 'tool_start' && candidate.event.toolName === tool && candidate.event.toolCallId === request.meta?.toolCallId &&
    candidate.runtimeEpoch === row.runtimeEpoch);
  const hasRootArgs = taskArgs && !agent || code !== undefined;
  if (hasRootArgs) await observed(ctx, rootStart, '未观察到同会话同调用的真实工具参数；未答复', 4000);
  const match = () => {
    ctx.observe();
    const { meta, method, title, message } = request;
    const origin = meta?.subagent;
    check(!isProviderSafety(request) && (method === 'select' || method === 'confirm') && meta?.approval === true &&
      meta.toolName === tool && (agent ? origin?.agentId === agent.agentId && origin.turnId === agent.turnId : !origin),
    '不是指定实例和工具的普通审批；未答复');
    check(typeof meta.cwd === 'string' && norm(meta.cwd) === norm(ctx.workspace) && typeof meta.toolCallId === 'string',
      '审批工作目录或工具调用身份无法核实；未答复');
    if (command !== undefined) check(meta.command === command, '审批未精确匹配隔离命令；未答复');
    if (target !== undefined) check(typeof meta.target === 'string' && norm(resolve(ctx.workspace, meta.target)) === norm(join(ctx.workspace, target)),
      '审批不匹配精确隔离文件；未答复');
    if (taskArgs) checkDelegation(request, taskArgs);
    if (hasRootArgs) {
      const event = rootStart()?.event;
      check(event?.payload && !run.events('tool_end').some(finished => finished.toolCallId === event.toolCallId),
        '审批无法关联到仍在等待的真实工具调用；未答复');
      const actual = withoutIntent(event.payload);
      if (taskArgs) check(isDeepStrictEqual(actual, taskArgs), '真实 Task 参数与隔离夹具不一致；未答复');
      if (code !== undefined) check(actual.language === 'js' && typeof actual.code === 'string' &&
        actual.code.replaceAll('\r\n', '\n') === code && (actual.reset === undefined || actual.reset === false) &&
        (actual.timeout === undefined || Number.isFinite(actual.timeout) && actual.timeout > 0 && actual.timeout <= 120) &&
        `${title}\n${message}\n${meta.target}`.replaceAll('\r\n', '\n').includes(code), 'Eval 审批不匹配准确脚本；未答复');
    }
    if (content !== undefined && decision !== 'deny' && decision) check(message?.includes(content), '审批内容不匹配精确写入值；未答复');
  };
  match();
  const card = ctx.page.locator('.qa-card[data-prompt=approval]');
  await card.waitFor();
  if (agent) {
    const source = ctx.page.locator(`#dockRequest [data-subagent-origin=${JSON.stringify(agent.agentId)}]`);
    await source.waitFor();
    check(await source.locator('[data-subagent-avatar]').getAttribute('data-subagent-avatar') === String(agent.avatar),
      '审批来源和真实子代理没有共用头像');
  }
  if (!decision) return row;
  const commit = await card.locator('.qa-commit').elementHandle();
  try {
    await chooseApproval(card, request, decision);
    match();
    const tab = await ctx.page.evaluate(async id => (await window.ompDesktop.host.listTabs()).find(item => item.tabId === id), run.id);
    check(candidates()[0] === row && tab?.runtimeEpoch === row.runtimeEpoch &&
      await current(ctx.page).getAttribute('data-session-row') === run.id,
      '确认前当前请求、会话纪元或标签页已变化；未答复');
    if (agent) check(await ctx.page.locator(`#dockRequest [data-subagent-origin=${JSON.stringify(agent.agentId)}]`).isVisible(),
      '确认前可见审批来源已变化；未答复');
    await commit.click();
    seen.add(requestId);
    run.approved.add(requestId);
  } finally { await commit.dispose(); }
  return row;
}

/** 从列表定位到真正执行的实例，而不是由同名显示文字猜测身份。 */
export async function focusAgent(ctx, instance) {
  const { page } = ctx;
  if (!await tree(page).count()) {
    if (await detail(page).isVisible()) await button(detail(page), '返回子代理列表').click();
    else {
      const toggle = page.locator('[data-overview-toggle][aria-expanded=false]');
      if (await toggle.isVisible()) await toggle.click();
      await button(page, '子代理').click();
    }
  }
  const row = byId(tree(page), instance.agentId);
  await row.waitFor();
  const entry = row.locator(':scope > .sa-tree-row > .sa-tree-agent');
  check(await entry.locator('[data-subagent-avatar]').getAttribute('data-subagent-avatar') === String(instance.avatar),
    '代理树未使用实际实例头像');
  await entry.click();
  const drawer = detail(page);
  await drawer.and(page.locator(`[data-subagent-selected=${JSON.stringify(instance.agentId)}]`)).waitFor();
  check(await drawer.locator('.sa-pane-header [data-subagent-avatar]').getAttribute('data-subagent-avatar') === String(instance.avatar),
    '代理详情未使用实际实例头像');
  return drawer;
}

/** 断言 SDK 历史文件仍在隔离根；禁止通过 API 将历史重写或伪造回放。 */
export async function sessionFile(ctx, run) {
  const tabs = await ctx.page.evaluate(() => window.ompDesktop.host.listTabs());
  const file = tabs.find(tab => tab.tabId === run.id)?.sessionPath;
  check(typeof file === 'string' && isAbsolute(file), '实际会话没有持久化路径');
  const local = relative(join(ctx.agent, 'sessions'), file);
  check(local.endsWith('.jsonl') && !isAbsolute(local) && !local.startsWith('..'), '实际会话落盘越过隔离目录');
  return file;
}

/** 冷读必须经搜索和 UI，不能开始新 Worker、推理、审批或子代理。 */
export async function cold(ctx, tag, file) {
  const tabs = await ctx.page.evaluate(() => window.ompDesktop.host.listTabs());
  const hadWriter = tabs.some(tab => tab.pid > 0 && typeof tab.sessionPath === 'string' && norm(tab.sessionPath) === norm(file));
  const live = await readFile(file);
  const count = ctx.requests.length, catalog = ctx.report.catalog;
  // SDK 在正常 dispose 追加 session_exit，关闭屏障同时确认 Electron 和实际 Worker 都已退出。
  await ctx.close();
  const before = await readFile(file);
  check(before.subarray(0, live.length).equals(live), '退出时已有历史记录被改写或截断');
  if (before.length !== live.length) {
    const suffix = before.subarray(live.length).toString('utf8');
    let exit;
    try { exit = JSON.parse(suffix); } catch { /* 缺少完整单行退出记录时不得当作正常落盘。 */ }
    check(hadWriter && suffix.endsWith('\n') && exit?.type === 'custom' && exit.customType === 'session_exit' &&
      exit.data?.reason === 'dispose' && exit.data.kind === 'normal' && exit.data.pendingToolCalls === undefined,
    '退出追加了非预期历史数据');
  }
  const journal = await stat(file, { bigint: true });
  await ctx.launch();
  await openCold(ctx.page, { tag });
  const turn = ctx.page.locator('.stream-turn').filter({ has: ctx.page.locator('.stream-user').filter({ hasText: tag }) });
  return { turn, async unchanged() {
    const events = ctx.win.events;
    ctx.observe();
    check(ctx.requests.length === count && ctx.report.catalog === catalog && !ctx.win.pids.size &&
      !events.some(row => row.kind === 'ui_request' || row.event?.type === 'agent_start' || row.event?.type === 'subagent'),
    '冷读重新派发、开启模型请求、审批或运行内核');
    const disk = await readFile(file);
    const current = await stat(file, { bigint: true });
    check(disk.equals(before) && current.ino === journal.ino && current.mtimeNs === journal.mtimeNs, '冷读改写了持久化历史');
  } };
}

/** 未授权、取消、保存、重开等操作的出站检查同时覆盖目录刷新和模型请求。 */
export function networkSnapshot(ctx) {
  const before = [ctx.report.catalog, ctx.requests.length];
  return () => check(ctx.report.catalog === before[0] && ctx.requests.length === before[1], '无模型操作出现意外出站请求');
}
