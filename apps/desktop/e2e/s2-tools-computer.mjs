/** 普通桌面仅发布能力或运行无 IO 的固定验收脚本；不列窗口、不读屏、不触发输入。 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cold, current, networkSnapshot, observed } from './s2-drive.mjs';
import { GateError, check, isProviderSafety } from './s2-profile.mjs';
import { chooseApproval } from './live-tools-view.mjs';
import { computerSettings, openRecords, request, rowFor, sdkHistory, theme } from './s2-tools-view.mjs';

const policies = ['fallback', 'foreground', 'always', 'refuse'];
const absentCode = 'print(typeof computer);';
const capabilitiesCode = 'print(JSON.stringify(await computer.capabilities()));';
const closeCode = 'await computer.close();';
const stopCode = 'await computer.run(async ({ wait }) => { await wait(15000); return "S2_NATIVE_SHOULD_NOT_FINISH"; }, { read_only: true, timeout: 20 });';
export const evalCall = code => ({ name: 'eval', args: { language: 'js', code } });
const rawText = result => result.content.filter(part => part.type === 'text').map(part => part.text).join('\n');

async function stored(ctx) {
  return JSON.parse(await readFile(join(ctx.root, 'profile', 'preferences.json'), 'utf8')).computer;
}

/** 同一用户设置立即生效；永远在发布能力之前选仅后台。 */
export async function enableReadOnly(ctx) {
  const control = await computerSettings(ctx);
  await control.policy('refuse').check();
  if (!await control.enable.isChecked()) await control.enable.click();
  await observed(ctx, async () => {
    const state = await stored(ctx);
    return state?.enabled === true && state.takeover === 'refuse';
  }, '电脑能力没有按仅后台策略持久化');
  await control.close();
}

async function settingsCase(ctx) {
  ctx.phase('隔离设置四种原生语义及持久化');
  const quiet = networkSnapshot(ctx);
  await theme(ctx, 'dark');
  const control = await computerSettings(ctx);
  check(!await control.enable.isChecked() && await control.policy('fallback').isChecked(), '新配置未默认关闭或默认策略非后台优先');
  for (const value of [...policies.slice(1), policies[0], 'refuse']) {
    await control.policy(value).check();
    const selected = await control.group.getByRole('radio', { checked: true }).count();
    check(selected === 1 && !await control.enable.isChecked(), '策略选择未保持互斥或擅自开启能力');
    await observed(ctx, async () => (await stored(ctx))?.takeover === value, '前台选项没有独立持久化');
  }
  await ctx.shot('computer-settings-disabled');
  await control.enable.click();
  check(await control.enable.isChecked(), '真实开关未启用');
  // 设置模态的遮罩不会让点击穿透到标题栏。
  await control.close();
  await theme(ctx, 'light', 760);
  const narrow = await computerSettings(ctx);
  check(await narrow.enable.isChecked() && await narrow.policy('refuse').isChecked(), '主题或窄窗切换丢失电脑偏好');
  await ctx.shot('computer-settings-enabled-narrow');
  await observed(ctx, async () => (await stored(ctx))?.enabled === true, '电脑开关没有即时写入配置');
  quiet();
  check(ctx.win.pids.size === 0, '修改电脑设置唤醒了工作内核');
  await ctx.close();
  await ctx.launch();
  const reopened = await computerSettings(ctx);
  check(await reopened.enable.isChecked() && await reopened.policy('refuse').isChecked(), '冷重开没有恢复原开关或策略');
  await reopened.enable.click();
  await observed(ctx, async () => (await stored(ctx))?.enabled === false, '禁用没有持久化');
  quiet();
  check(ctx.win.pids.size === 0, '冷重开电脑设置唤醒了工作内核');
  ctx.passed('所有原生策略、开关和冷重开均与独立配置相符，未创建 Worker 或请求模型');
}

/** 原生活动行可以用原来的用户界面展开，DOM 与宿主事件分别取证。 */
export async function computerRow(ctx, root, id, status, action) {
  await openRecords(root);
  const row = rowFor(root, id);
  const panel = row.locator('[data-computer-record]');
  await panel.waitFor();
  const summary = panel.locator('button[aria-expanded=false]').first();
  if (await summary.isVisible()) await summary.click();
  const activity = panel.locator(`[data-computer-status=${status}]${action ? `[data-computer-action=${action}]` : ''}`);
  await activity.waitFor();
  await activity.scrollIntoViewIfNeeded();
  return { panel, activity };
}

function nativeState(run, id, status, action) {
  return [...run.events('tool_update'), ...run.events('tool_end')].some(event => event.toolCallId === id &&
    event.payload?.computer?.some(row => row.status === status && (!action || row.action === action)));
}

async function noPrelude(ctx, newSession, label) {
  const run = await request(ctx, label, [evalCall(absentCode)], { newSession });
  const [record] = await run.complete();
  const file = await run.file();
  const result = (await sdkHistory(file, [record])).get(record.id);
  check(!result.isError && /\bundefined\b/.test(rawText(result)) && !record.end.payload?.computer?.length && !record.end.payload?.evalImages?.length,
    '关闭时仍向同一个 Eval 内核暴露电脑操作');
  return run.id;
}

async function capabilityCase(ctx) {
  ctx.phase('现有会话实时开启、查询平台能力并撤销');
  const tab = await noPrelude(ctx, true, '缺省关闭');
  await enableReadOnly(ctx);
  const run = await request(ctx, '只读原生能力', [evalCall(capabilitiesCode)], { newSession: false });
  check(run.id === tab, '更改能力导致会话被重建');
  const [record] = await run.complete();
  const history = await run.file();
  const raw = (await sdkHistory(history, [record])).get(record.id);
  if (nativeState(run, record.id, 'unavailable', 'capabilities')) {
    await computerRow(ctx, run.current, record.id, 'unavailable', 'capabilities');
    await ctx.shot('computer-capabilities-unavailable');
    throw new GateError('原生电脑后端未提供能力；未尝试读屏或接管', '原生环境阻塞');
  }
  if (/native.*unavailable|unsupported platform|not supported|createDesktopSession/i.test(rawText(raw))) {
    throw new GateError('原生电脑后端不能初始化；未尝试读屏或接管', '原生环境阻塞');
  }
  const lines = rawText(raw).split(/\r?\n/);
  const json = lines.find(line => line.startsWith('{') && line.includes('"backend"'));
  check(json, 'SDK 实际能力结果没有原生后端');
  const native = JSON.parse(json);
  const projected = record.end.payload?.computer?.find(row => row.action === 'capabilities');
  check(!raw.isError && projected?.status === 'complete' && typeof native.backend === 'string' &&
    [native.capture, native.input, native.ax].every(value => typeof value === 'boolean') &&
    projected.capabilities?.capture === native.capture && projected.capabilities?.input === native.input &&
    projected.capabilities?.accessibility === native.ax, '电脑卡的能力与 SDK 原生事实不一致');
  check(!record.end.payload?.evalImages?.length, '能力查询错误产生了截图');
  const view = await computerRow(ctx, run.current, record.id, 'complete', 'capabilities');
  check(!await view.panel.locator('[data-computer-shot]').count(), '能力查询被错误渲染成读屏结果');
  await ctx.shot('computer-capabilities');
  const quiet = networkSnapshot(ctx);
  const control = await computerSettings(ctx);
  await control.enable.click();
  await observed(ctx, async () => (await stored(ctx))?.enabled === false, '禁用后没有写入配置');
  await control.close();
  quiet();
  check(await noPrelude(ctx, false, '现有会话撤销') === tab, '撤销后不是同一个真实会话');
  const reopened = await cold(ctx, run.tag, history);
  await computerRow(ctx, reopened.turn, record.id, 'complete', 'capabilities');
  await ctx.shot('computer-capabilities-cold');
  await reopened.unchanged();
  ctx.passed('开关在同一活动会话内发布与撤销能力；回看仍显示原生能力', { backend: native.backend,
    capture: native.capture, input: native.input, accessibility: native.ax });
}

async function denyCase(ctx) {
  ctx.phase('拒绝原生电脑调用但不接管');
  await enableReadOnly(ctx);
  const run = await request(ctx, '原生关闭审批', [evalCall(closeCode)]);
  const row = await observed(ctx, () => run.rows().find(entry => entry.kind === 'ui_request' && !entry.request.fireAndForget) ??
    (run.events('agent_end').length ? { ended: true } : false), '原生电脑调用无停驻或终态');
  check(!row.ended, '精确的无输入 close 未停驻，无法验收真实拒绝路径');
  const verify = () => {
    ctx.observe();
    const { request } = row, outerId = run.plan.ids[0];
    check(!isProviderSafety(request) && request.method === 'confirm' && request.title === '允许本次电脑操作？' &&
      request.meta?.approval === true && request.meta?.toolName === 'computer' && request.meta.toolCallId === outerId &&
      run.events('tool_start').some(event => event.toolCallId === outerId && event.toolName === 'eval') &&
      !run.events('tool_end').length, '不是已验证的原生电脑请求；未提交拒绝');
  };
  verify();
  const prompt = ctx.page.locator('.qa-card[data-prompt=approval]');
  await prompt.waitFor();
  await ctx.shot('computer-native-awaiting', true);
  await chooseApproval(prompt, row.request, 'deny');
  verify();
  const tab = await ctx.page.evaluate(id => window.ompDesktop.host.listTabs().then(tabs => tabs.find(tab => tab.tabId === id)), run.id);
  check(tab?.runtimeEpoch === row.runtimeEpoch && await current(ctx.page).getAttribute('data-session-row') === run.id,
    '拒绝前真实会话或运行纪元变化，未提交答复');
  await prompt.locator('.qa-commit').click();
  run.approved.add(row.requestId);
  const [record] = await run.complete();
  const history = await run.file();
  const result = (await sdkHistory(history, [record])).get(record.id);
  check(/prelude call denied.*computer/i.test(rawText(result)) &&
    nativeState(run, record.id, 'denied') && !nativeState(run, record.id, 'complete', 'close'), '拒绝没有阻止原生电脑调用');
  await computerRow(ctx, run.current, record.id, 'denied');
  await ctx.shot('computer-denied');
  const reopened = await cold(ctx, run.tag, history);
  await computerRow(ctx, reopened.turn, record.id, 'denied');
  await ctx.shot('computer-denied-cold');
  await reopened.unchanged();
  ctx.passed('普通原生电脑请求被精确拒绝，未授予接管、执行或供应商确认');
}

async function stopCase(ctx) {
  ctx.phase('停止正在运行的原生只读等待');
  await enableReadOnly(ctx);
  const run = await request(ctx, '停止原生等待', [evalCall(stopCode)]);
  const id = await observed(ctx, () => {
    const value = run.plan.ids[0];
    return value && nativeState(run, value, 'running', 'run') && value;
  }, '未观察到真正开始的原生等待');
  const { panel } = await computerRow(ctx, run.current, id, 'running', 'run');
  await ctx.shot('computer-running', true);
  await panel.getByRole('button', { name: '停止当前操作' }).click();
  const [record] = await run.complete({ stopped: true });
  check(!record.end?.payload?.text?.includes('S2_NATIVE_SHOULD_NOT_FINISH') && !nativeState(run, id, 'complete', 'run'), '用户停止之后原生等待仍完成');
  check(nativeState(run, id, 'stopped', 'run'), '宿主未收到原生运行已中止的事实');
  await computerRow(ctx, run.current, id, 'stopped', 'run');
  await ctx.shot('computer-stopped');
  const history = await run.file();
  const reopened = await cold(ctx, run.tag, history);
  await computerRow(ctx, reopened.turn, id, 'stopped', 'run');
  await ctx.shot('computer-stopped-cold');
  await reopened.unchanged();
  ctx.passed('停止中止的是已开始的原生只读等待；关闭后不重新派发');
}

const allowEval = { tools: { approval: { eval: 'allow' } } };
export const scenarios = {
  'tools-computer-settings': { offline: true, budget: 0, run: settingsCase },
  'tools-computer-capabilities': { budget: 8, settings: allowEval, run: capabilityCase },
  'tools-computer-deny': { budget: 4, settings: allowEval, run: denyCase },
  'tools-computer-stop': { budget: 2, settings: allowEval, run: stopCase },
};
