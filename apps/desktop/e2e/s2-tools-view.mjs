/** 真实工具流、宿主 IPC 与用户可操作的时间线分别核验。 */
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { approval, button, current, latest, observed, pane, sessionFile, turn } from './s2-drive.mjs';
import { chooseApproval } from './live-tools-view.mjs';
import { check, isProviderSafety } from './s2-profile.mjs';
import { installToolGate } from './s2-tools-wire.mjs';

const quoted = value => JSON.stringify(value);
const workspacePath = path => resolve(path).toLowerCase();
export const rowFor = (root, id) => root.locator(`[data-tool][data-call=${quoted(id)}]`);
const matches = (event, call) => event.toolName === call.name;

/** 每个场景的守门器只知本轮夹具；报告仅记录白名单/事件身份一致性的结论。 */
export async function gatedCase(runCase, name, scenario) {
  let gate;
  try {
    return await runCase(name, { ...scenario, async prepare(ctx) {
      gate = ctx.gate = await installToolGate(ctx);
      const observe = ctx.observe;
      ctx.observe = () => { observe(); gate.observe(); };
      await scenario.prepare?.(ctx);
    } });
  } finally { await gate?.close(); }
}

/** 请求不给出夹具答案；真实模型按实际能力发出调用，由安全白名单阻止参数漂移。 */
export async function request(ctx, label, calls, options = {}) {
  const tag = `S2工具-${label}-${randomBytes(6).toString('hex')}`;
  if (options.newSession !== false) await pane(ctx);
  const batch = options.sequential ? '在收到每项结果后才发出下一项，不要并行。' : '可以在一批内发出；工具之间不要输出正文。';
  const offset = ctx.requests.length;
  const sequence = calls.map(({ name, args }) => `${name}: ${JSON.stringify(args)}`).join('\n');
  const prompt = `${tag}\n这是隔离的桌面验收。${calls.length
    ? `仅实际调用以下工具，按列表顺序且每条恰好一次。${batch}复制完整 JSON 参数，不新增字段；若工具 schema 强制要求 i，才加入简短用途。工具被拒绝或失败也不要重试。\n${sequence}`
    : '不要调用任何工具。'}\n结束后只答复「验收收到」。`;
  const plan = ctx.gate.plan(prompt, calls, options);
  const run = await turn(ctx, prompt);
  const network = () => ctx.requests.slice(offset);
  const start = id => run.events('tool_start').find(event => event.toolCallId === id);
  const finish = id => run.events('tool_end').find(event => event.toolCallId === id);
  const shown = () => run.rows().filter(row => row.kind === 'ui_request' && !row.request.fireAndForget && !run.approved.has(row.requestId));
  function correlate(row) {
    const { request: payload } = row;
    const { meta } = payload;
    const id = meta?.toolCallId;
    const index = plan.ids.indexOf(id);
    const call = calls[index];
    check(!isProviderSafety(payload) && payload.method === 'select' && meta?.approval === true && !meta.subagent &&
      typeof meta.cwd === 'string' && workspacePath(meta.cwd) === workspacePath(ctx.workspace) && call &&
      meta.toolName === call.name && !finish(id), '审批不是当前真实、已验明参数的隔离工具；未答复');
    return { id, call, index };
  }
  async function answer(row, decision) {
    const { id, call } = correlate(row);
    await observed(ctx, () => start(id) && matches(start(id), call), '批准前宿主没有匹配工具开始记录', 5000);
    if (call.name === 'eval') {
      return approval(ctx, run, { tool: 'eval', code: call.args.code, decision });
    }
    const card = ctx.page.locator('.qa-card[data-prompt=approval]');
    await card.waitFor();
    await chooseApproval(card, row.request, decision);
    ctx.observe();
    correlate(row);
    const tab = await ctx.page.evaluate(id => window.ompDesktop.host.listTabs().then(tabs => tabs.find(tab => tab.tabId === id)), run.id);
    check(shown()[0] === row && tab?.runtimeEpoch === row.runtimeEpoch && await current(ctx.page).getAttribute('data-session-row') === run.id,
      '提交前当前请求、会话纪元或标签页已变化；未答复');
    await card.locator('.qa-commit').click();
    run.approved.add(row.requestId);
  }
  async function pending() {
    const row = await observed(ctx, () => shown()[0] ?? (run.events('agent_end').length && { ended: true }), '未收到审批或真实轮次终态');
    check(!row.ended, '工具未停驻就结束，不能执行拒绝/停止场景');
    const operation = correlate(row);
    await ctx.page.locator('.qa-card[data-prompt=approval]').waitFor();
    return { ...operation, answer: decision => answer(row, decision) };
  }
  async function complete({ stopped = false, denied = [], text = '验收收到' } = {}) {
    while (true) {
      const state = await observed(ctx, () => shown()[0] ?? (run.events('agent_end').length && 'done'), '真实轮次未结清');
      if (state === 'done' || stopped && run.events('agent_end').length) break;
      const { index } = correlate(state);
      check(!stopped, '停止后仍有待答复的工具确认');
      await answer(state, denied.includes(index) ? 'deny' : 'once');
    }
    await run.done(stopped ? undefined : text);
    plan.open = false;
    const starts = run.events('tool_start'), ends = run.events('tool_end');
    check(plan.requests > 0 && plan.ids.length === calls.length, '真实模型没有完整发出预定调用');
    check(network().some(row => row.model === ctx.model && row.http === 200 && row.dispatchedAt &&
      plan.declared.every(name => row.tools.includes(name))), '无法在真实供应商回环记录中独立核对模型和已声明工具');
    check(starts.length === calls.length && new Set(starts.map(event => event.toolCallId)).size === calls.length &&
      starts.every(event => plan.ids.includes(event.toolCallId)), '宿主工具开始漏发、重复或越过已验证模型边界');
    check((stopped ? ends.length <= calls.length : ends.length === calls.length) &&
      new Set(ends.map(event => event.toolCallId)).size === ends.length && ends.every(event => plan.ids.includes(event.toolCallId)),
    '宿主工具终态漏发、重复或越过已验证模型边界');
    return calls.map((call, index) => {
      const id = plan.ids[index], opened = start(id), ended = finish(id);
      check(opened && matches(opened, call) && (!ended || matches(ended, call)), '宿主工具与真实模型的调用身份不符');
      if (denied.includes(index)) check(ended?.isError && ended.payload?.denied, '拒绝未终止原工具或被误判为成功');
      return { start: opened, end: ended, id, call };
    });
  }
  return { ...run, tag, plan, pending, complete, current: latest(ctx.page), file: () => sessionFile(ctx, run) };
}

/** 使用用户可见的记录和组按钮，支持离屏窄窗以及冷回看。 */
export async function openRecords(root) {
  const duration = root.locator('.stream-duration[aria-expanded=false]');
  if (await duration.isVisible()) await duration.click();
  const groups = root.locator('.mixed-title[aria-expanded=false]');
  while (await groups.count()) await groups.first().click();
}

/** 有些 SDK 原生工具用结构化错误而不设置外层 isError；不可把其原文误判为成功。 */
export const sdkError = result => !!(result.isError || result.details?.error || result.toolName === 'lsp' && result.details?.success === false);

/** SDK 持久化的真实 assistant/toolResult 关联，不使用 renderer 投影当作历史独立证据。 */
export async function sdkHistory(file, records) {
  const entries = (await readFile(file, 'utf8')).trim().split(/\r?\n/).map(line => JSON.parse(line));
  const messages = entries.flatMap(entry => entry.type === 'message' ? [entry.message] : []);
  for (const { id, call, end } of records) {
    const source = messages.flatMap(message => message.role === 'assistant' ? message.content : [])
      .filter(content => content.type === 'toolCall' && content.id === id);
    const result = messages.filter(message => message.role === 'toolResult' && message.toolCallId === id);
    check(source.length === 1 && source[0].name === call.name, 'SDK 历史缺失实际模型调用或存在重复身份');
    if (end) check(result.length === 1 && sdkError(result[0]) === !!end.isError, 'SDK 历史的真实结果与宿主终态不同');
  }
  return new Map(messages.filter(message => message.role === 'toolResult').map(message => [message.toolCallId, message]));
}

/** 断言搜索投影的真实输出可以收展，使用独立夹具检查内容与计数。 */
export async function card(root, record, spec) {
  const row = rowFor(root, record.id);
  await row.waitFor();
  check(await row.getAttribute('data-state') === (spec.error ? 'error' : 'done'), '工具卡界面状态与预期不同');
  const panel = row.locator(`[data-specialized=${spec.kind ?? record.call.name}]`);
  await panel.waitFor();
  if (spec.summary) check(spec.summary.test(await panel.innerText()), '专项卡未显示真实查询或任务名称');
  if (spec.count) check(spec.count.test(await panel.locator('[data-specialized-count]').innerText()), '专项卡计数与独立夹具不同');
  const toggle = panel.locator('[data-specialized-toggle]');
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  const raw = row.locator('[data-specialized-output]');
  await raw.waitFor();
  if (spec.raw) check(spec.raw.test((await raw.innerText()).replaceAll('\\', '/')), '展开的原文缺少实际工具结果');
  return { row, panel, toggle, raw };
}

/** 主题和缩放仅使用官方界面控制和离屏窗口尺寸。 */
export async function theme(ctx, name, width) {
  const { page } = ctx;
  if (await page.locator('html').getAttribute('data-theme') !== name) await page.locator('#themeToggleBtn').click();
  await page.locator(`html[data-theme=${name}]`).waitFor();
  if (width) {
    await ctx.win.app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 760), width);
    await page.waitForFunction(size => innerWidth === size, width);
  }
}

/** 设置通过真实入口切换；不编辑页面状态。 */
export async function computerSettings(ctx) {
  const overlay = ctx.page.locator('#overlay');
  if (!await overlay.isVisible()) await ctx.page.keyboard.press('Control+,');
  await button(overlay.getByRole('navigation', { name: '设置分类' }), '电脑操作').click();
  const enable = overlay.getByRole('switch', { name: '启用电脑操作' });
  const group = overlay.getByRole('radiogroup', { name: '前台接管策略' });
  await enable.waitFor();
  const policy = name => group.locator(`input[name=computer-takeover][value=${name}]`);
  return { overlay, enable, group, policy, close: () => button(overlay, '关闭设置').click() };
}
