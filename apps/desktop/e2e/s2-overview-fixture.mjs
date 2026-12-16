/** C 门禁的临时项目、真实工具参数和严格单次批准。 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { approval, mainInput, observed, turn } from './s2-drive.mjs';
import { check } from './s2-profile.mjs';

export const wide = { initialSize: { width: 1440, height: 900 } };
export const narrow = { initialSize: { width: 600, height: 760 } };

/** 窗口尺寸由原生窗口操作，不写页面 DOM 或应用状态。 */
export const resize = (ctx, { initialSize }) => ctx.win.app.evaluate(({ BrowserWindow }, { width, height }) =>
  BrowserWindow.getAllWindows()[0].setContentSize(width, height), initialSize);

const attribute = (key, value) => `[${key}${value === undefined ? '' : `=${JSON.stringify(value)}`}]`;
export const view = (page, key, value) => page.locator(attribute(`data-${key}`, value));
export const within = (parent, key, value) => parent.locator(attribute(`data-${key}`, value));
export const focused = locator => locator.evaluate(node => node === document.activeElement);
export const expandedOverview = page => page.locator('[data-session-overview][data-open=true]');

/** 右抽屉和宽窄概览都从真实入口操作；避免把隐藏 DOM 当作消费。 */
export async function overview(page) {
  const panel = expandedOverview(page);
  if (!await panel.isVisible()) await view(page, 'overview-toggle').click();
  await panel.waitFor();
  return panel;
}

/** 只读桥与真实进程、事件和 DOM 交叉核对，不用于正常流程操控。 */
export const tab = (page, id) => page.evaluate(async id => (await window.ompDesktop.host.listTabs()).find(row => row.tabId === id), id);
export const jobs = (page, id) => page.evaluate(id => window.ompDesktop.host.listSessionJobs(id), id);
export const services = (page, id, epoch) => page.evaluate(({ id, epoch }) => window.ompDesktop.host.listProjectServices(id, epoch),
  { id, epoch });
export const hostRef = (owner, job) => ({ tabId: owner.tabId, runtimeEpoch: owner.runtimeEpoch, ...job.ref });
export const inspect = (page, ref) => page.evaluate(ref => window.ompDesktop.host.inspectSessionJob(ref), ref);
export const select = (page, id) => view(page, 'session-row', id).click();

/** 仅核实明确的无权请求；不得用于正向停止。 */
export const deniedJob = (page, ref) => page.evaluate(ref => window.ompDesktop.host.cancelSessionJob(ref), ref);
export const deniedService = (page, owner, item) => page.evaluate(({ owner, item }) =>
  window.ompDesktop.host.stopProjectService(owner.tabId, owner.runtimeEpoch, item), { owner, item });

/** 文件闩锁只在临时项目内驱动夹具进程，绝不接触用户项目。 */
export const signal = (cwd, name) => writeFile(join(cwd, `${name}.gate`), 'gate\n', { flag: 'wx' });
export const absent = path => readFile(path).then(() => false, error => {
  if (error.code !== 'ENOENT') throw error;
  return true;
});
export const gone = pid => {
  try { process.kill(pid, 0); return false; }
  catch (error) { if (error.code !== 'ESRCH') throw error; return true; }
};

/** 独立 Bash 进程报告 PID、输出及退出；服务以专用就绪日志和实例启动账本验证。 */
export async function prepareProcesses(ctx) {
  const fixture = `import {appendFileSync, existsSync, writeFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
const [name, mode] = process.argv.slice(2);
if (!/^[a-z][a-z0-9-]+$/.test(name)) throw Error('invalid fixture name');
appendFileSync(name + '.pids', process.pid + '\\n');
const emit = value => process.stdout.write(value + '\\n');
const progress = n => emit('Progress: ' + n + '/200 - phase ' + String.fromCharCode(65 + (n % 26)) + ' ' +
  ${JSON.stringify(ctx.marks?.longsample ?? 'line')} + '界'.repeat(400));
if (mode === 'service') {
  for (let n = 0; n < 800 && !existsSync(name + '-ready.gate'); n++) await sleep(40);
  if (!existsSync(name + '-ready.gate')) process.exit(12);
  emit('READY');
} else {
  emit('  ' + ${JSON.stringify(ctx.marks?.sample ?? 'START')} + ' : first');
  if (${JSON.stringify(Boolean(ctx.marks?.samplesecret))}) emit('  ' + ${JSON.stringify(ctx.marks?.sampleRedacted ?? 'CREDENTIAL')} + ' ' + ${JSON.stringify(ctx.sampleSecret ?? '')});
  for (let n = 1; n <= 120; n++) {
    progress(n);
    if (n % 10 === 0) await sleep(30);
  }
}
for (let n = 0; n < 3600; n++) {
  if (existsSync(name + '-update.gate')) {
    // 延续首批日志的格式，让根据真实样本编写的同一规则能增量读取。
    for (let k = 175; k <= 190; k++) progress(k);
    emit('  ' + ${JSON.stringify(ctx.marks?.sampleUpdate ?? 'update')});
    writeFileSync(name + '-update-seen', 'yes');
    break;
  }
  if (existsSync(name + '-release.gate')) break;
  await sleep(45);
}
if (existsSync(name + '-update-seen')) {
  for (let n = 0; n < 3600 && !existsSync(name + '-release.gate'); n++) await sleep(45);
}
if (!existsSync(name + '-release.gate')) process.exit(13);
writeFileSync(name + '-result', ${JSON.stringify(ctx.marks?.sampleFinal ?? 'finished')}, {flag: 'wx'});
emit(${JSON.stringify(ctx.marks?.sampleFinal ?? 'finished')});
process.exit(mode === 'fail' ? 7 : 0);
`;
  await Promise.all([ctx.workspace, ctx.other].map(cwd => writeFile(join(cwd, 'overview-job.mjs'), fixture)));
}

/** 每个实际启动写入一次账本；缺少账本时不会把模型文本误认为真实启动。 */
export async function processPids(cwd, name) {
  try {
    const pids = (await readFile(join(cwd, `${name}.pids`), 'utf8')).trim().split(/\r?\n/).map(Number);
    check(pids.every(pid => Number.isSafeInteger(pid) && pid > 0) && new Set(pids).size === pids.length,
      '进程启动账本没有记录独立的有效进程');
    return pids;
  } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

/** 精确核对参数、调用身份与项目；不能只依赖模型自己写的说明。 */
export async function approveExact(ctx, run, tool, args, { cwd = ctx.workspace, decision = 'once' } = {}) {
  const project = cwd === ctx.workspace ? ctx : { ...ctx, workspace: cwd };
  const expected = { tool, command: args.command, code: args.code, target: args.path };
  if (tool === 'write' && decision === 'once') expected.content = args.content.trimEnd().split('\n').at(-1);
  const request = await approval(project, run, expected);
  const event = await observed(ctx, () => run.events('tool_start').find(row => row.toolName === tool &&
    row.toolCallId === request.request.meta.toolCallId), '没有收到审批对应的真实工具入参');
  const { i, ...payload } = event.payload ?? {};
  // Read 开始帧同时投影目标与选择器；不接受额外行段、批量目标或不同资源类型。
  const projected = tool === 'read' ? { ...args, read: { source: 'file', target: args.path } } : args;
  check(isDeepStrictEqual(payload, projected), '实际工具参数与完整隔离夹具不一致，未批准');
  return approval(project, run, { ...expected, decision });
}

/** 夹具命令不由测试执行，必须由真实模型通过相应工具调用并由页面授权。 */
export const instruction = (tool, args) => `只精确调用一次 ${tool}，参数为 ${JSON.stringify(args)}。绝不可调整参数、重试或调用其他工具。`;
export async function call(ctx, marker, tool, args, options) {
  const run = await turn(ctx, `${marker}\n${instruction(tool, args)} 调用返回后仅回答「操作已返回」。`, '操作已返回');
  await approveExact(ctx, run, tool, args, options);
  return run;
}

/** 读出真实未发送草稿，不用桥发送输入。 */
export const composer = page => mainInput(page);
