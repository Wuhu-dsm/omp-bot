/** M1-S1.1 第 2 类门禁入口：node apps/desktop/e2e/live-tools.mjs --live。 */
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isUnexpectedNotice, openWindow, send } from './desktop.mjs';
import { LiveCheckError, makeCases, requireCheck } from './live-tools-cases.mjs';
import { capture, chooseApproval, chooseSettings, coldTurn, fillAsk, inspectTurn, liveTurn, openCold, waitCard } from './live-tools-view.mjs';

const provider = 'workbuddy';
const model = 'cn:deepseek-v4-flash';
const timeout = 120000;
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const norm = (path) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
const samePath = (actual, expected) => typeof actual === 'string' && isAbsolute(actual) && norm(actual) === norm(expected);
const terminalType = (events, type) => events.filter(e => e.event?.type === type);
const requestEvents = (events) => events.filter(e => e.kind === 'ui_request' && !e.request.fireAndForget);

/** 磁盘独立于 UI 读取，检查整个夹具的状态，不能用工具的成功文案替代。 */
async function checkDisk(workspace, expected) {
  const entries = (await readdir(workspace)).sort();
  const files = Object.keys(expected).filter(file => expected[file] !== null).sort();
  requireCheck(JSON.stringify(entries) === JSON.stringify(files), '临时工作区出现意外文件或缺少预期文件');
  for (const file of files) requireCheck(await readFile(join(workspace, file), 'utf8') === expected[file], '临时文件的实际磁盘原文不符');
}

/** Playwright 的渲染确认与只读 IPC 观察是异步通道，短等真实事件到齐，不伪造事件。 */
async function afterEvents(win, offset, ready) {
  const deadline = Date.now() + 5000;
  do {
    const events = win.events.slice(offset);
    requireCheck(!events.some(e => e.kind === 'tab_crashed' || e.event?.payload?.error || isUnexpectedNotice(e.event, provider, model)),
      '模型或内核报告错误、重试或告警');
    if (ready(events)) return events;
    await delay(20);
  } while (Date.now() < deadline);
  throw new LiveCheckError('窗口与只读 IPC 观测未同时到达预期阶段');
}

function checkStart(events, step) {
  const calls = terminalType(events, 'tool_start');
  requireCheck(calls.length === 1, '本轮必须有且只有一次实际工具调用');
  const call = calls[0];
  let args = call.event.payload;
  if (step.name === 'read') {
    const { read, ...params } = args;
    requireCheck(read?.source === 'file' && read.target === params.path && !read.result, '读取开始事件的来源并非指定文件');
    args = params;
  }
  requireCheck(call.event.toolName === step.name && typeof call.event.toolCallId === 'string'
    && /^[a-z0-9._:-]{1,128}$/i.test(call.event.toolCallId) && step.check(args),
    '实际工具名或参数在本次验收白名单之外');
  return call;
}

/** 核对操作与请求同源。只允许 SDK 普通工具确认；供应商安全检查一律不由脚本提交。 */
function checkRequest(events, call, step, workspace) {
  const requests = requestEvents(events);
  requireCheck(requests.length === 1 && terminalType(events, 'tool_end').length === 0,
    '提交前必须只有一个未执行完毕的工具及其唯一待答请求');
  const envelope = requests[0];
  requireCheck(envelope.tabId === call.tabId && envelope.runtimeEpoch === call.runtimeEpoch
    && typeof envelope.requestId === 'string' && /^[a-z0-9._:-]{1,128}$/i.test(envelope.requestId),
    '请求和实际工具调用不在同一会话纪元');
  const { request } = envelope;
  if (step.approval === 'ask') {
    const q = request.meta?.questions;
    requireCheck(request.method === 'form' && q?.length === 1 && q[0].title === step.question
      && q[0].custom === true && q[0].options?.length === 0 && !q[0].multi, '实际 Ask 请求不等于预期的单题自由文本表单');
    return envelope;
  }
  requireCheck((request.method === 'confirm' || request.method === 'select') && request.meta?.approval === true,
    '请求不是 SDK 明确标记的工具审批');
  const { message, title, meta } = request;
  requireCheck(!meta.cwd || samePath(meta.cwd, workspace), '审批所示工作目录不是临时工作区');
  const shown = `${title ?? ''}\n${message ?? ''}`;
  requireCheck(!/provider safety checks|供应商安全检查/i.test(shown) && !meta.safetyChecks, '供应商安全检查不得自动批准');
  const args = call.event.payload;
  const lines = shown.split(/\r?\n/);
  if (step.name === 'bash') {
    requireCheck(meta.command === args.command || (meta.command === undefined && lines.some(line =>
      line === `命令：${args.command}` || line === `Command: ${args.command}`)), '审批命令与安全 printf 实参不一致');
  } else {
    requireCheck(!meta.command && meta.toolName === step.name, '审批提示中标识的工具与实际工具不一致');
    if (step.name === 'eval') {
      requireCheck(shown.includes(args.code.trim()), '审批提示的代码与已校验纯计算不符');
    } else {
      const file = step.snapshot?.file ?? step.unchanged.file;
      const displayPath = lines.find(line => /^(?:路径：|文件：|Path: |File: )/.test(line))?.replace(/^(?:路径：|文件：|Path: |File: )/, '');
      requireCheck(displayPath === file || displayPath === `./${file}` || samePath(displayPath, join(workspace, file)), '审批提示不是指定的临时文件');
      if (step.name === 'write') requireCheck(lines.includes(args.content.trimEnd()), '审批中的写入内容与参数不一致');
    }
  }
  return envelope;
}

async function getTab(page, workspace, agent) {
  const tabs = await page.evaluate(() => window.ompDesktop.host.listTabs());
  requireCheck(tabs.length === 1 && samePath(tabs[0].cwd, workspace) && isAbsolute(tabs[0].sessionPath ?? ''),
    '没有唯一绑定到临时工作区的持久会话');
  const tab = tabs[0];
  const session = relative(join(agent, 'sessions'), tab.sessionPath);
  requireCheck(Boolean(session) && !isAbsolute(session) && !session.startsWith(`..${sep}`) && session.endsWith('.jsonl'),
    'SDK 会话没有写入隔离目录');
  return tab;
}

function checkEnd(events, call, step, workspace, record) {
  const ends = terminalType(events, 'tool_end');
  requireCheck(terminalType(events, 'agent_start').length === 1 && terminalType(events, 'agent_end').length === 1,
    '工具所在轮次没有唯一的真实开始和结束');
  requireCheck(ends.length === 1 && ends[0].tabId === call.tabId && ends[0].runtimeEpoch === call.runtimeEpoch
    && ends[0].event.toolCallId === record.callId && ends[0].event.toolName === step.name, '工具终态不能关联到相同的真实调用');
  requireCheck(requestEvents(events).length === (step.approval ? 1 : 0), '生成期间出现额外的请求或隐式回退');
  const result = ends[0].event;
  if (step.approval === 'deny') {
    requireCheck(result.isError && result.payload?.denied === true && !result.payload.snapshot && !result.payload.text,
      '拒绝没有获得 SDK 的未执行终态');
    record.outcome = 'denied';
    return;
  }
  requireCheck(!result.isError && !result.payload?.denied, '实际工具执行失败');
  const text = result.payload?.text;
  if (step.checkOutput) requireCheck(step.checkOutput(text), '真实工具输出缺少预期的随机校验值、计算值或问答值');
  if (step.snapshot) {
    const snap = result.payload?.snapshot;
    const { file, before, text: expected } = step.snapshot;
    requireCheck(snap && samePath(snap.path, join(workspace, file)) && snap.text === expected && snap.before === before,
      '实际工具快照的路径或前后版本不符');
    if (step.name === 'read') requireCheck(snap.start === 1 && snap.end === 1, '实际读取范围不是夹具的首行');
    record.snapshot = { file, before: snap.before, text: snap.text, start: snap.start, end: snap.end };
  }
  if (text) record.outputSha256 = sha256(text);
  if (step.displayedOutput) {
    requireCheck(result.payload.exitCode === undefined || result.payload.exitCode === 0, '已知退出码不是 0');
    record.displayedOutput = step.displayedOutput;
    record.exitCode = result.payload.exitCode ?? null;
  }
  if (step.approval === 'ask') record.answer = step.answer;
  record.outcome = 'executed';
}

async function exercise(win, step, state, proof, shot) {
  const { page, events } = win;
  const { workspace, agent, expected } = state;
  const offset = events.length;
  await send(page, step.prompt);
  let request;
  let record;
  if (step.approval) {
    const card = await waitCard(page, step, timeout);
    const observed = await afterEvents(win, offset, slice => requestEvents(slice).length > 0 && terminalType(slice, 'tool_start').length > 0);
    const start = checkStart(observed, step);
    request = checkRequest(observed, start, step, workspace);
    const tab = await getTab(page, workspace, agent);
    requireCheck(start.tabId === tab.tabId && start.runtimeEpoch === tab.runtimeEpoch, '停驻请求不属于当前隔离会话');
    await checkDisk(workspace, expected);
    record = { step: step.id, callId: start.event.toolCallId, args: start.event.payload, requestId: request.requestId, requested: step.approval };
    proof.steps.push(record);
    await shot(`${step.id}-request`);
    if (step.approval === 'pending') {
      requireCheck(await card.isVisible(), '退出前审批请求已经消失');
      record.outcome = 'pending-at-close';
      return tab.sessionPath;
    }
    const commit = await card.locator('.qa-commit').elementHandle();
    try {
      if (step.approval === 'ask') await fillAsk(card, step);
      else await chooseApproval(card, request.request, step.approval);
      // 固定当前按钮节点；即使随后队首卸载更换，点击也不会重新匹配新卡。
      const current = events.slice(offset);
      const next = checkRequest(current, checkStart(current, step), step, workspace);
      requireCheck(next === request, '提交前审批或问答队首已经更换');
      await commit.click();
    } finally { await commit.dispose(); }
  }
  await page.locator('#sendChatBtn[data-action="send"]').waitFor({ timeout });
  const observed = await afterEvents(win, offset, slice => terminalType(slice, 'agent_end').length > 0);
  const call = checkStart(observed, step);
  if (!record) {
    record = { step: step.id, callId: call.event.toolCallId, args: call.event.payload };
    proof.steps.push(record);
  }
  if (step.snapshot?.before !== undefined) expected[step.snapshot.file] = step.snapshot.text;
  await checkDisk(workspace, expected);
  checkEnd(observed, call, step, workspace, record);
  // 查看上一轮差异后阅读位置可能停在顶部。用真实回底键挂载末轮，只检查助手正文，不能匹配用户提示。
  const bottom = page.locator('.stream-bottom');
  if (await bottom.isVisible()) await bottom.click();
  const turn = liveTurn(page, step).and(page.locator('[data-stage=done]'));
  await turn.waitFor();
  requireCheck(await turn.locator('.stream-error').count() === 0, '实际桌面轮次结束于错误状态');
  await turn.locator('.stream-prose').filter({ hasText: step.reply }).first().waitFor();
  await inspectTurn(page, step, turn, record, shot);
  return undefined;
}

function checkSdk(raw, steps, records) {
  const messages = raw.trimEnd().split(/\r?\n/).map(line => JSON.parse(line).message);
  const assistant = messages.filter(m => m?.role === 'assistant');
  requireCheck(assistant.length >= steps.length && assistant.every(m => m.model === model && m.provider === provider),
    'SDK 落盘记录没有证实整个链路使用指定的真实模型');
  const calls = assistant.flatMap(m => m.content.filter(block => block.type === 'toolCall'));
  requireCheck(calls.length === steps.length, 'SDK 轨迹记录的调用次数不符');
  for (const [index, step] of steps.entries()) {
    const { callId } = records[index];
    const call = calls.find(call => call.id === callId);
    requireCheck(call?.name === step.name && call.arguments, `SDK 轨迹未关联到 ${step.id} 的实际调用`);
    // SDK 保留模型的原始 i 意图说明，派发前将它与执行参数分离。两份执行参数均需逐项通过原白名单。
    const { i, ...args } = call.arguments;
    requireCheck((i === undefined || typeof i === 'string') && step.check(args), `SDK 轨迹中 ${step.id} 的工具参数不符合白名单`);
    if (step.checkOutput) {
      const result = messages.find(m => m?.role === 'toolResult' && m.toolCallId === callId && !m.isError);
      const text = result?.content.filter(b => b.type === 'text').map(b => b.text).join('');
      requireCheck(typeof text === 'string' && step.checkOutput(text), 'SDK 轨迹没有保留预期的真实工具输出');
    }
  }
}

async function main() {
  requireCheck(process.argv.includes('--live'), '此验收必须显式传入 --live');
  const fixture = makeCases();
  const output = resolve(import.meta.dirname, '../../../out/m1-s1.1/live-tools');
  const screenshots = join(output, fixture.run);
  await mkdir(screenshots, { recursive: true });
  const proof = { run: fixture.run, provider, model, permission: 'always-ask-cached', steps: [], screenshots: [], passed: false };
  const root = await mkdtemp(join(tmpdir(), 'omp-live-tools-'));
  let win;
  let phase = '隔离配置';
  try {
    const workspace = join(root, '验收项目');
    const agent = join(root, 'agent');
    const expected = { ...fixture.files, 'pending.txt': null };
    await Promise.all([agent, workspace, join(root, 'natives')].map(path => mkdir(path, { recursive: true })));
    const config = process.env.OMP_BOT_AGENT_DIR || join(homedir(), '.omp', 'agent');
    for (const name of ['models.yml', 'models.db']) await copyFile(join(config, name), join(agent, name));
    for (const [file, text] of Object.entries(fixture.files)) await writeFile(join(workspace, file), text);
    phase = '启动并显式选择请求批准';
    win = await openWindow(root, workspace, screenshots);
    await chooseSettings(win.page, provider, model);
    const shot = (name) => capture(win.page, screenshots, proof.screenshots, `live-${name}`);
    await shot('permission');
    let path;
    for (const step of fixture.steps) {
      phase = `实时工具 ${step.id}`;
      path = await exercise(win, step, { workspace, agent, expected }, proof, shot);
    }
    requireCheck(terminalType(win.events, 'tool_start').length === fixture.steps.length
      && terminalType(win.events, 'tool_end').length === fixture.steps.length - 1, '退出前工具调用总量不符');
    phase = '在实际审批未决时退出应用';
    const workers = win.pids.size;
    requireCheck(workers > 0, '没有记录到真实 Worker');
    await win.close();
    win = undefined;
    await checkDisk(workspace, expected);
    const raw = await readFile(path, 'utf8');
    checkSdk(raw, fixture.steps, proof.steps);
    const transcriptSha256 = sha256(raw);
    proof.diskAfterExit = { ...expected };
    // 用独立的新磁盘值排除冷读时偷偷重读工作文件来凑预览，也使工具重放可观测。
    for (const file of ['probe.txt', 'change.txt']) {
      expected[file] = `仅磁盘有的新版本=${fixture.run}\n`;
      await writeFile(join(workspace, file), expected[file]);
    }
    proof.diskBeforeColdRead = { ...expected };
    phase = '冷搜索打开原会话';
    win = await openWindow(root, workspace, screenshots);
    await openCold(win.page, fixture.steps.at(-1));
    for (let i = fixture.steps.length - 1; i >= 0; i--) {
      const step = fixture.steps[i];
      phase = `冷读工具 ${step.id}`;
      await inspectTurn(win.page, step, await coldTurn(win.page, step), proof.steps[i],
        name => capture(win.page, screenshots, proof.screenshots, `cold-${name}`));
      proof.steps[i].coldVerified = true;
    }
    requireCheck(await win.page.locator('.qa-card').count() === 0, '冷重开恢复了未答复的错误请求');
    const tabs = await win.page.evaluate(() => window.ompDesktop.host.listTabs());
    requireCheck(tabs.length === 0 && win.pids.size === 0 && requestEvents(win.events).length === 0
      && terminalType(win.events, 'tool_start').length === 0, '冷重开启动了 Worker、重发请求或执行了工具');
    phase = '核对冷读未改写文件与会话';
    await win.close();
    win = undefined;
    await checkDisk(workspace, expected);
    requireCheck(sha256(await readFile(path, 'utf8')) === transcriptSha256, '冷读改写了原始 SDK 会话');
    proof.reopen = { transcriptSha256, originalTranscriptUnchanged: true, workersExited: workers, coldWorkers: 0,
      pendingRestored: false, pageErrors: 0, diskUnchangedByReplay: true };
    proof.passed = true;
  } catch (error) {
    const reason = error instanceof LiveCheckError ? error.message : error.name === 'TimeoutError' ? '实窗操作或渲染等待超时' :
      error.code === 'ENOENT' ? '所需配置、生产产物或临时会话文件不存在' : '实窗、配置或 I/O 失败（未输出原始负载）';
    const frame = error.stack?.split('\n').find(line => /live-tools(?:-view)?\.mjs:\d+/.test(line));
    proof.failure = { phase, reason, location: frame?.match(/live-tools(?:-view)?\.mjs:\d+/)?.[0],
      events: win?.events.slice(-6).map(e => [e.kind, e.event?.type, e.request?.method]) };
  } finally {
    try { if (win) await win.app.close(); }
    finally { await rm(root, { recursive: true, force: true, maxRetries: 3 }); }
  }
  await writeFile(join(output, 'result.json'), JSON.stringify(proof, null, 2));
  requireCheck(proof.passed, `${proof.failure?.phase}：${proof.failure?.reason}`);
  console.log(`真实工具及冷读回归通过；证据 out/m1-s1.1/live-tools/${fixture.run}`);
}

try { await main(); }
catch (error) {
  console.error(`真实工具验收失败：${error instanceof LiveCheckError ? error.message : '环境准备或清理失败（未输出原始负载）'}`);
  process.exitCode = 1;
}
