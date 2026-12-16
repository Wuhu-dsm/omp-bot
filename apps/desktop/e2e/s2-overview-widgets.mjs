/** 原生辅助模型：关闭、隐藏、默认可见、更新、停机重启与提供方实发界限。 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { cold, observed, pane, sessionFile, turn } from './s2-drive.mjs';
import { preference } from './message-edit-ui.mjs';
import { check } from './s2-profile.mjs';
import { authorizeOverview, tokenFixture } from './s2-overview-wire.mjs';
import { absent, approveExact, composer, expandedOverview, gone, instruction, jobs, narrow, overview, prepareProcesses, processPids, signal, view, within }
  from './s2-overview-fixture.mjs';

const wire = ctx => ctx.requests.filter(row => row.overview?.kind !== undefined && row.overview.kind !== 'other');
const fallback = ctx => !ctx.requests.some(row => row.model === ctx.alternate || row.overview?.kind !== 'other');
const sdkWindow = 17_000;

async function prepare(ctx) {
  const file = join(ctx.agent, 'config.yml');
  const config = JSON.parse(await readFile(file, 'utf8'));
  // 不设置 widget 角色：使用 SDK 的真实 widget → smol 默认链，并以另一真实模型 ID 辨认其出站。
  config.modelRoles.smol = `workbuddy/${ctx.alternate}`;
  await writeFile(file, JSON.stringify(config));
  // 准备时还没有窗口；不要展开上下文触发 page 的取值器。
  await prepareProcesses({ workspace: ctx.workspace, other: ctx.other, marks: ctx.marks, sampleSecret: tokenFixture(ctx.marks.samplesecret) });
}

function settings(enabled) {
  return {
    marks: ['root', 'draft', 'command', 'sample', 'sampleRedacted', 'samplesecret', 'longsample', 'sampleUpdate', 'sampleFinal'],
    // 仅在正例选用已登记 DeepSeek 的原生关闭推理方言；不宣称该模型没有推理能力。
    alternate: true, swapModels: enabled, omitWidgets: enabled, overview: { nativeSmolOff: enabled }, budget: 14, window: narrow, prepare,
    run: ctx => runWidgets(ctx, enabled),
  };
}

function proof(ctx, visibleAt) {
  const requests = wire(ctx);
  const captions = requests.filter(row => row.overview.kind === 'caption');
  const widgets = requests.filter(row => row.overview.kind === 'widget');
  check(captions.length === 1 && widgets.length >= 1 && widgets.length <= 2 &&
    widgets[0].overview.phase === 'initial' && (widgets.length === 1 || widgets[1].overview.phase === 'retry'),
  '原生说明或监测组件重复派发、缺少首发，或出现非 SDK 重试');
  check(requests.every(row => row.model === ctx.alternate && row.at >= visibleAt && row.http === 200 &&
    row.forwardedHash === row.overview.hash && row.dispatchedAt >= row.at && authorizeOverview(row.overview)),
  '原生辅助请求未通过默认 smol 路由、真实供应商转发、可见性或闭合出站边界');
  check(requests.every(row => row.terminal?.at >= row.headersAt), '辅助请求缺少真实上游 SSE 终止证据');
  if (ctx.alternate === 'cn:deepseek-v4.1-flash') {
    check(requests.every(row => row.overview.nativeOff), '实际 DeepSeek 辅助请求没有采用 SDK 原生关闭推理声明');
  }
  const caption = captions[0].overview;
  check(caption.maxTokens === 120 && widgets.every(row => row.overview.maxTokens === 3000), '辅助请求改变了原生模型输出预算');
  check(caption.marks.includes('command') && caption.deadline && !caption.marks.some(key => key.startsWith('sample')) &&
    caption.sampleBytes === 0 && caption.commandChars <= 4000, '命令说明取了运行输出、遗漏明确时限或超出命令上限');
  const sample = widgets[0].overview;
  check(sample.sampleMarks.includes('sampleRedacted') && sample.redacted && !sample.leakedFixture &&
    sample.sampleBytes > 0 && sample.sampleBytes <= 12 * 1024 && sample.sampleLineChars <= 300,
  '组件没有送入经脱敏的真实输出样本或越过 12 KiB/300 字符边界');
}

async function runWidgets(ctx, enabled) {
  const { page, marks } = ctx;
  const configPath = join(ctx.agent, 'config.yml');
  const raw = await readFile(configPath, 'utf8');
  check(enabled ? !Object.hasOwn(JSON.parse(raw).async, 'widgets') : JSON.parse(raw).async.widgets === false,
    '默认和禁用不是两个真实隔离设置');
  const sidebar = page.locator('#sidebarToggleBtn');
  if (await sidebar.getAttribute('aria-expanded') === 'false') await sidebar.click();
  await pane(ctx);
  await preference(page, 'mode', 'steer');
  const args = { command: `node overview-job.mjs visual pass '${marks.command} isolated progress monitoring and native update'`, timeout: 145 };
  const run = await turn(ctx, `${marks.root} ${instruction('bash', args)}这个命令只用于观察进度。` +
    '无论转入后台、进度变化或完成，收到工具结果或作业通知后都只回复「已收到」，不需要检查输出文件或执行其他操作。');
  await approveExact(ctx, run, 'bash', args);
  const [pid] = await observed(ctx, async () => {
    const pids = await processPids(ctx.workspace, 'visual');
    return pids.length === 1 && pids;
  }, '组件夹具没有启动实际 Bash');
  await composer(page).fill('只回复「已在后台运行」，不调用 wait 或其他工具，不提前终止命令。');
  await page.locator('#sendChatBtn[data-action=steer]').click();
  const job = await observed(ctx, async () => (await jobs(page, run.id)).running.find(row => row.type === 'bash'),
    '夹具 Bash 没有转成可观测的原生后台实例');
  await composer(page).fill(marks.draft);
  ctx.phase('保持窄窗概览隐藏超过原生启动门槛');
  await view(page, 'workspace-layout', 'narrow').waitFor();
  await view(page, 'overview-toggle').waitFor();
  await expandedOverview(page).waitFor({ state: 'hidden' });
  await delay(sdkWindow);
  ctx.observe();
  check(fallback(ctx) && !gone(pid), '隐藏概览在可 author 前已发起辅助模型请求，或夹具未保持实际运行');
  await ctx.shot(`overview-widgets-${enabled ? 'default' : 'off'}-hidden`);

  ctx.phase('主动打开概览再看完整列表与输出');
  const visibleAt = Date.now();
  let panel = await overview(page);
  const row = within(panel, 'job-row', job.ref.jobId);
  await row.waitFor();
  const widget = within(panel, 'job-widget', 'live');
  const drawing = () => widget.locator('dl, [role=meter], svg[role=img], .job-widget-block').evaluateAll(nodes =>
    nodes.map(node => [node.textContent, node.getAttribute('aria-valuenow'), node.querySelector('svg')?.getAttribute('aria-label')]));
  if (enabled) {
    await widget.waitFor({ timeout: 80000 });
    check(await widget.locator('dl, [role=meter], svg[role=img], .job-widget-block').count() > 0,
      '概览只显示运行占位，未绘制原生组件的数据投影');
    check(!await widget.locator('script, iframe, object, embed, img[src], [href^="http"]').count(),
      '组件渲染执行生成代码、远端 HTML 或资源');
    await ctx.shot('overview-widget-native');
  } else {
    await delay(sdkWindow);
    check(fallback(ctx) && !await within(panel, 'job-widget').count() && !await within(panel, 'job-caption').count(),
      '关闭原生配置后，主动查看概览仍生成说明或组件');
  }
  await row.click();
  const drawer = view(page, 'job-drawer');
  await drawer.waitFor();
  await within(drawer, 'job-output').waitFor();
  await within(drawer, 'job-back').click();
  const listRow = within(drawer, 'job-row', job.ref.jobId);
  await listRow.waitFor();
  if (enabled) {
    await observed(ctx, () => {
      const rows = wire(ctx);
      const incomplete = rows.find(row => (row.end !== undefined || row.abortedAt !== undefined) && !row.terminal);
      check(!incomplete, incomplete?.overview.kind === 'caption'
        ? '说明流已关闭，但未收到带有效输出的真实上游终止证据'
        : '组件流已关闭，但未收到带有效输出的真实上游终止证据');
      return rows.some(row => row.overview.kind === 'caption') && rows.some(row => row.overview.kind === 'widget') &&
        rows.every(row => row.terminal);
    }, '说明或组件未收到真实上游 SSE 终止帧');
    const caption = within(listRow, 'job-caption');
    await caption.waitFor({ timeout: 80000 });
    const line = (await caption.innerText()).trim();
    check(line.length > 0 && line.length <= 200 && !line.includes(marks.command), '完整作业列表没有显示真实模型原生说明');
    proof(ctx, visibleAt);
    await ctx.shot('overview-caption-native');
  } else {
    await delay(sdkWindow);
    check(fallback(ctx) && !await within(drawer, 'job-caption').count() && !await within(drawer, 'job-widget').count(),
      '关闭原生配置后完整列表仍请求辅助模型或绘制生成结果');
    await ctx.shot('overview-caption-disabled');
  }

  await listRow.click();
  const counter = wire(ctx).length;
  await within(drawer, 'job-close').click();
  await overview(page);
  const before = enabled ? await observed(ctx, async () => {
    const actual = await drawing();
    return actual.length > 0 && JSON.stringify(actual);
  }, '切回概览没有恢复已生成的原生监测投影', 10000) : undefined;
  await signal(ctx.workspace, 'visual-update');
  await observed(ctx, async () => !await absent(join(ctx.workspace, 'visual-update-seen')), '夹具进程没有实际产出更新');
  if (enabled) {
    await observed(ctx, async () => {
      const actual = await drawing();
      return actual.length > 0 && JSON.stringify(actual) !== before;
    }, '真实输出更新未更新原生监测投影', 10000);
    await ctx.shot('overview-widget-updated');
  }
  await row.click();
  const output = within(drawer, 'job-output');
  await output.getByText(marks.sampleUpdate, { exact: false }).first().waitFor();
  await output.getByText(/Progress: 190\/200 - phase/).waitFor();
  ctx.observe();
  check(wire(ctx).length === counter && await composer(page).inputValue() === marks.draft && !gone(pid) &&
    !(await drawer.innerText()).includes(tokenFixture(marks.samplesecret)),
    '正常实时更新再次派发模型、覆盖主草稿或停止作业');
  await signal(ctx.workspace, 'visual-release');
  await observed(ctx, () => gone(pid), '辅助组件夹具未按真实退出条件停止');
  await run.done();
  check(await readFile(configPath, 'utf8') === raw, '原生配置在运行期间被桌面改写');
  ctx.passed(enabled ? '隐藏零辅助请求，默认可见走真实 smol；出站样本/说明范围和原生组件/说明都符合'
    : '显式关闭时隐藏和打开两种视图都零辅助请求，但真实输出仍可读');

  const path = await sessionFile(ctx, run);
  const replay = await cold(ctx, marks.root, path);
  await replay.turn.waitFor();
  panel = await overview(ctx.page);
  await within(panel, 'job-group', 'recent').waitFor();
  check(!await within(panel, 'job-widget').count() && !await within(panel, 'job-caption').count() && wire(ctx).length === counter,
    '冷读尝试重新请求或显示实时原生组件/说明');
  await replay.unchanged();
  await ctx.shot(`overview-widgets-${enabled ? 'default' : 'off'}-cold`);
  ctx.passed('按原生配置运行且不改配置；冷重开不再联机领取实时组件或恢复控制');
}

export const scenarios = {
  'overview-widgets-default': settings(true),
  'overview-widgets-off': settings(false),
};
