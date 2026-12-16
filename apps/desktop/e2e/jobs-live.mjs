/** G：从正式离屏界面审批、运行与冷重开；模型、Worker、SDK 作业及冷读均走真实链路。 */
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { openWindow, send } from './desktop.mjs';
import { LiveCheckError, requireCheck as check } from './live-tools-cases.mjs';
import { chooseApproval, chooseSettings, openCold } from './live-tools-view.mjs';
import { pidAlive, readTabs } from './stress-sessions.mjs';

const temp = 'D:/tmp';
const bunExecutable = process.env.OMP_S15_BUN;
check(bunExecutable && isAbsolute(bunExecutable) && ['TEMP', 'TMP', 'TMPDIR'].every(key => process.env[key] === temp) &&
  /omp-daemon-smoke-/.test(process.env.OMP_DAEMON_DIR ?? ''), '请设置 OMP_S15_BUN 并在 D 盘通过 verification/desktop.mjs jobs-live 运行');
process.argv.push('--live');
const root = await mkdtemp(join(temp, 'omp-s15-desktop-live-'));
const agent = join(root, 'agent');
const workspace = join(root, 'jobs-a');
const contrast = join(root, 'jobs-b');
const nonce = randomBytes(10).toString('hex');
const jobTag = `JOBS_${nonce}`;
const otherTag = `OTHER_${nonce}`;
const probe = `READ_${randomBytes(10).toString('hex')}`;
const output = resolve(import.meta.dirname, '../../../out/m2-s1.5/unit-g/jobs-live', nonce);
const proof = { passed: false, requests: [], screenshots: [] };
const fixture = { fail: undefined, pass: undefined };
const onceLabel = '仅允许这一次';
const activeCard = '.qa-card[data-prompt=approval]';
const currentTab = '[data-session-row][aria-current=true]';
const sessionEvents = win => win.events.filter(e => e.kind === 'session_event');
const eventsOf = (win, id) => sessionEvents(win).filter(e => e.tabId === id).map(e => e.event);
const requestsOf = win => win.events.filter(e => e.kind === 'ui_request' && !e.request.fireAndForget);
const pathEqual = (a, b) => typeof a === 'string' && isAbsolute(a) && resolve(a).toLowerCase() === resolve(b).toLowerCase();
const sha = data => createHash('sha256').update(data).digest('hex');
const contains = (text, expected) => typeof text === 'string' && text.includes(expected);
const approvals = new Set();
let relay, relayExit, relayFailure, configured, win, idA, idB;
let phase = '隔离配置和产物';

/** 只等待真实观测；没有补发会话、模型请求或合成事件的后备分支。 */
async function until(test, message, timeout = 12000) {
  const deadline = Date.now() + timeout;
  do {
    const result = await test();
    if (result) return result;
    await delay(30);
  } while (Date.now() < deadline);
  throw new LiveCheckError(message);
}

function checkRunning({ allowPending = false } = {}) {
  check(!relayFailure, '回环模型转发已异常退出');
  check(!proof.requests.some(row => row.kind === 'session' && row.http !== undefined && row.http !== 200),
    '实际对话模型请求返回非 200（见 HTTP 证据）');
  check(!win.events.some(e => e.kind === 'tab_crashed' || e.event?.payload?.error || e.event?.type === 'notice'),
    '正式桌面事件报告内核崩溃、模型错误、告警或重试');
  if (!allowPending) check(requestsOf(win).every(e => approvals.has(e)), '出现额外审批、非白名单交互或供应商检查；未答复');
}

async function observed(test, message, timeout, options) {
  return until(async () => { checkRunning(options); return test(); }, message, timeout);
}

async function hidden() {
  const state = await win.app.evaluate(({ BrowserWindow }) => {
    const [w] = BrowserWindow.getAllWindows();
    return { painting: w.webContents.isPainting(), visible: w.isVisible(), focused: w.isFocused(),
      electron: process.versions.electron };
  });
  check(state.painting && !state.visible && !state.focused, '正式窗口并非从创建起离屏且未获得焦点');
  proof.electron = state.electron;
}

/** 只截取已验证且不含真实用户路径的界面；临时夹具参数和作业答案保留原样。 */
async function shot(name) {
  await win.page.mouse.move(1, 1);
  const visible = await win.page.locator('body').innerText();
  check(!/[a-z]:[\\/]Users[\\/]|Bearer\s+\S+|api[_-]?key\s*[:=]/i.test(visible), '截图包含不应展示的配置或用户路径');
  await win.shot(name);
  proof.screenshots.push(`${name}.png`);
}

async function pane(cwd) {
  const button = win.page.getByRole('button', { name: `在${basename(cwd)}中新建会话`, exact: true });
  await button.click();
  await win.page.locator('#welcomeInput').waitFor();
  await chooseSettings(win.page, configured.provider, configured.model);
}

async function currentId() {
  const id = await win.page.locator(currentTab).getAttribute('data-session-row');
  check(id, '窗口未登记当前会话');
  return id;
}

async function focusTab(id) {
  const tab = win.page.locator(`[data-session-row=${JSON.stringify(id)}]`);
  await tab.click();
  await tab.and(win.page.locator('[aria-current=true]')).waitFor();
}

function tabOwner(tab, cwd) {
  return tab?.status === 'ready' && tab.pid > 0 && pidAlive(tab.pid) && pathEqual(tab.cwd, cwd);
}

async function launches(label) {
  try { return (await readFile(join(root, `${label}.starts`), 'utf8')).trim().split(/\r?\n/).filter(Boolean).map(Number); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

function release(label) {
  return writeFile(join(root, `${label}.release`), '1');
}

async function safeApproval(tool, command) {
  const pending = () => requestsOf(win).filter(e => !approvals.has(e));
  const request = await observed(() => pending()[0], `模型未生成预期的 ${tool} 审批请求`, 90000, { allowPending: true });
  const checkExact = () => {
    const { request: body, tabId, runtimeEpoch } = request;
    const starts = sessionEvents(win).filter(e => e.event.type === 'tool_start');
    const start = starts.at(-1);
    const { meta } = body;
    const args = start?.event.payload;
    check(pending().length === 1 && pending()[0] === request && tabId === idA &&
      body.method === 'select' && meta?.approval === true && !meta.safetyChecks &&
      !/provider safety checks|供应商安全检查/i.test(`${body.title}\n${body.message}`),
    '并非目标 Tab 中唯一未决的普通工具审批；未答复');
    check(starts.length === approvals.size + 1 && start.tabId === tabId && start.runtimeEpoch === runtimeEpoch &&
      start.event.toolName === tool && meta.toolName === tool && meta.toolCallId === start.event.toolCallId &&
      pathEqual(meta.cwd, workspace) && meta.scopes?.[0] === 'once' && body.options?.[0] === onceLabel &&
      !eventsOf(win, idA).some(e => e.type === 'tool_end' && e.toolCallId === start.event.toolCallId),
    '审批调用、工作区或范围不匹配；未答复');
    const exact = tool === 'bash' ? command && meta.command === command && args?.command === command && args.timeout === 90 &&
      Object.keys(args).every(key => ['command', 'timeout'].includes(key)) : tool === 'read' && !meta.command &&
      meta.target === 'check.txt' && args?.path === 'check.txt' && args.read?.source === 'file' && args.read?.target === 'check.txt';
    check(exact, '待审批命令或只读目标不是脚本定义的精确夹具；未答复');
    return start;
  };
  const start = checkExact();
  const a = (await readTabs(win.page)).find(t => t.tabId === idA);
  check(tabOwner(a, workspace) && a.runtimeEpoch === request.runtimeEpoch, '批准前实际 Worker 纪元不匹配');
  const launchesBefore = await Promise.all([launches('fail'), launches('pass')]);
  check(tool === 'bash' ? launchesBefore.every(rows => rows.length === 0) :
    launchesBefore.every(rows => rows.length === 1 && pidAlive(rows[0])), '审批前出现未授权执行，或精确只读之前作业未同时运行');
  const card = win.page.locator(activeCard);
  await card.waitFor();
  const commit = await card.locator('.qa-commit').elementHandle();
  try {
    await chooseApproval(card, request.request, 'once');
    await shot(`approval-${tool}`);
    checkExact();
    approvals.add(request);
    await commit.click();
  } finally { await commit.dispose(); }
  (proof.approvals ??= []).push({ tool, once: true, providerSafetyChecks: false, ...(tool === 'bash' ?
    { exactCommand: true, timeout: 90, noExecutionBeforeApproval: true } : { exactPath: 'check.txt' }) });
  return start;
}

function readAnswer(turn, selector, text) {
  const reply = turn.locator(selector).filter({ hasText: text });
  return reply.first().waitFor();
}

function validAnswer(text) {
  const failed = text.indexOf(fixture.fail);
  const passed = text.indexOf(fixture.pass);
  return failed >= 0 && passed > failed && text.includes(probe) &&
    /\b7\b/.test(text.slice(Math.max(0, failed - 45), Math.min(passed, failed + fixture.fail.length + 45))) &&
    /\b0\b/.test(text.slice(Math.max(failed + fixture.fail.length, passed - 45), passed + fixture.pass.length + 45));
}

/** 确认路径归属和 SDK 原始提供商元数据，只输出哈希和稳定计数。 */
async function saved(tab, cwd, tag) {
  const local = relative(join(agent, 'sessions'), tab.sessionPath ?? '');
  check(local.endsWith('.jsonl') && !isAbsolute(local) && !local.startsWith(`..${sep}`), '会话没有写入本次隔离目录');
  const raw = await readFile(tab.sessionPath, 'utf8');
  const lines = raw.trimEnd().split(/\r?\n/).map(line => JSON.parse(line));
  const headers = lines.filter(line => line.type === 'session');
  const entries = lines.filter(line => line.type === 'message').map(line => line.message);
  const assistant = entries.filter(message => message.role === 'assistant');
  const audit = {
    header: headers.length === 1 && pathEqual(headers[0].cwd, cwd), tag: raw.includes(tag), assistant: assistant.length,
    provider: assistant.filter(message => message.provider === configured.provider).length,
    model: assistant.filter(message => message.model === configured.model).length,
    aborted: assistant.filter(message => ['aborted', 'error'].includes(message.stopReason)).length,
    user: entries.filter(message => message.role === 'user').length,
    turns: lines.filter(line => line.customType === 'omp-bot.turn.v1').length,
  };
  (proof.disk ??= {})[basename(cwd)] = audit;
  check(audit.header && audit.tag && audit.assistant > 0 && audit.model === audit.assistant &&
    audit.provider === audit.assistant && !audit.aborted, 'SDK 落盘缺少实际模型、正确的工作目录或正常回复（见分项证据）');
  return { raw, hash: sha(raw), assistant, turns: lines.filter(line => line.customType === 'omp-bot.turn.v1').map(line => line.data) };
}

function checkJobs(data, call) {
  const jobs = [...(data ?? [])].sort((a, b) => a.exitCode - b.exitCode);
  check(jobs.length === 2 && jobs[0].exitCode === 0 && jobs[0].status === 'completed' &&
    jobs[1].exitCode === 7 && jobs[1].status === 'failed' && jobs[1].jobId !== jobs[0].jobId &&
    jobs[1].endedAt < jobs[0].endedAt && jobs.every(job => job.type === 'bash' && job.origin === 'shellChild' &&
      job.toolCallId === call && job.startedAt <= job.endedAt), '未找到同一 Bash 发起的两个有序实际 SDK 作业终态');
  return jobs.map(({ status, exitCode, origin }) => ({ status, exitCode, origin }));
}

try {
  const worker = resolve(import.meta.dirname, '../../../dist/worker/omp-bot-worker.exe');
  const built = await stat(worker);
  check(built.isFile() && built.size > 0, '正式编译 Worker 文件不存在');
  proof.worker = { artifact: basename(worker), size: built.size };
  const profile = join(root, 'profile');
  const envDirs = { HOME: 'home', USERPROFILE: 'home', APPDATA: 'appdata', LOCALAPPDATA: 'localappdata',
    XDG_CONFIG_HOME: 'xdg-config', XDG_CACHE_HOME: 'xdg-cache', XDG_DATA_HOME: 'xdg-data', XDG_STATE_HOME: 'xdg-state',
    XDG_RUNTIME_DIR: 'runtime', BUN_INSTALL_CACHE_DIR: 'bun-cache', PI_CODING_AGENT_DIR: 'agent' };
  await Promise.all([...new Set([output, workspace, contrast, profile, join(root, 'natives'),
    ...Object.values(envDirs).map(dir => join(root, dir))])].map(dir => mkdir(dir, { recursive: true })));
  await writeFile(join(profile, 'preferences.json'), JSON.stringify({ workspaces: [workspace, contrast], recentProject: workspace }));
  await writeFile(join(workspace, 'check.txt'), `独立校验=${probe}\n`);
  phase = '启动真实模型回环';
  const relayPath = resolve(import.meta.dirname, '../../../packages/worker/src/adapter/verification/desktop-live-relay.mjs');
  relay = spawn(bunExecutable, ['--no-env-file', relayPath, root, jobTag, otherTag, probe], {
    stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
  });
  relay.stdin.on('error', () => { /* 异常退出通过 close 和结构化消息报告。 */ });
  relay.on('error', error => { relayFailure = { name: error.name, code: error.code }; });
  relayExit = new Promise(done => relay.once('close', done));
  void relayExit.then(code => { if (code !== 0) relayFailure ??= { code }; });
  createInterface({ input: relay.stdout }).on('line', line => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.type === 'ready') configured = message;
    if (message.type === 'discovery') proof.discovery = message.status;
    if (message.type === 'failure') relayFailure = { phase: message.stage, name: message.name, code: message.code };
    if (message.type === 'request') proof.requests.push(message.trace);
    if (message.type === 'response') {
      const trace = proof.requests.find(row => row.id === message.id);
      if (trace) trace.http = message.status;
    }
  });
  await until(() => {
    check(!relayFailure, '实际模型目录、配置或转发启动失败');
    return configured;
  }, '实际模型回环未就绪', 18000);
  const { command, provider, model, bun: version } = configured;
  Object.assign(fixture, { fail: configured.fail, pass: configured.pass });
  Object.assign(proof, { provider, model, bun: version });
  for (const [key, dir] of Object.entries(envDirs)) process.env[key] = join(root, dir);
  Object.assign(process.env, { PI_NO_TITLE: '1', PI_NOTIFICATIONS: 'off' });
  delete process.env.BASH_ENV;
  delete process.env.ENV;

  phase = '正式离屏窗口与精确 Bash 审批';
  win = await openWindow(root, workspace, output);
  const { page } = win;
  await hidden();
  await pane(workspace);
  await send(page, `${jobTag} 隔离验收，严格依次逐项实际调用工具，不要并行发出工具调用。` +
    `第一步，仅调用一次 bash，参数逐字照用：${JSON.stringify({ command, timeout: 90 })}。` +
    '两项均在后台，一项预计非零退出，这是验收目标，禁止重试。第二步，在等待前单独调用 read，参数 {"path":"check.txt"}。' +
    '第三步，调用 wait，处理先到的失败结果；另一项未结束就再调用 wait。不可用其他工具，不能修改命令、轮询或读别的文件。' +
    '最后须取得实际结果才回答：用简体中文先失败后成功，每项一行，完整列出各自真实 S15_ 标记和实际退出码，末行列出文件中的独立校验值。');
  idA = await currentId();
  const bash = await safeApproval('bash', command);

  phase = '两个作业同时在后台并完成独立读取';
  const jobPids = await observed(async () => {
    const list = eventsOf(win, idA);
    const bashEnd = list.find(e => e.type === 'tool_end' && e.toolCallId === bash.event.toolCallId);
    if (!bashEnd) return;
    check(!bashEnd.isError && list.some(e => e.jobs?.known && e.jobs.running === 2), 'Bash 未建立两个受 SDK 跟踪的后台作业');
    const rows = await Promise.all([launches('fail'), launches('pass')]);
    if (rows.some(row => !row.length)) return;
    check(rows.every(row => row.length === 1 && row[0] > 0 && pidAlive(row[0])) && rows[0][0] !== rows[1][0],
      '夹具没有两个分别运行且各只启动一次的真实进程');
    return rows.flat();
  }, '未观测到两个同时运行的真实后台进程', 20000, { allowPending: true });
  proof.parallel = { maxRunning: 2, jobPids, readBeforeWait: false };
  await safeApproval('read');
  const firstWait = await observed(() => {
    const list = eventsOf(win, idA);
    const wait = list.find(e => e.type === 'tool_start' && e.toolName === 'wait');
    if (!wait) return;
    const started = list.filter(e => e.type === 'tool_start');
    const read = list.find(e => e.type === 'tool_end' && e.toolName === 'read');
    check(started[0] === bash.event && started[1]?.toolName === 'read' && started[1].payload?.path === 'check.txt' &&
      started[2] === wait && read && !read.isError && contains(read.payload?.text, probe) && list.indexOf(read) < list.indexOf(wait) &&
      jobPids.every(pidAlive), '独立读取没有在两个实际作业运行期间完成，或调用顺序不符');
    return wait;
  }, '没有真实 wait 或独立读取结果', 50000);
  proof.parallel.readBeforeWait = true;

  phase = '另一工作区前台与第一项失败';
  await pane(contrast);
  const replyB = `B_REPLY_${nonce}`;
  await send(page, `${otherTag} 用作另一个独立工作区的验收。请勿调用任何工具，只输出 ${replyB}`);
  idB = await currentId();
  check(idA !== idB, '不同工作区复用了同一个 Tab');
  const [aLive, bLive] = await observed(async () => {
    const tabs = await readTabs(page);
    const a = tabs.find(tab => tab.tabId === idA);
    const b = tabs.find(tab => tab.tabId === idB);
    if (tabOwner(a, workspace) && a.isStreaming && tabOwner(b, contrast)) return [a, b];
  }, '没有同步观测到两个独立工作区的 Worker 与第一轮运行态', 24000);
  check(aLive.pid !== bLive.pid && !eventsOf(win, idA).some(e => e.type === 'agent_end') && jobPids.every(pidAlive),
    '另一个工作区继承了作业 Worker，或第一轮在两项作业运行时结算');
  await release('fail');
  await observed(() => proof.requests.find(row => row.kind === 'session' && row.job === 1 && row.fail === 1 &&
    row.pass === 0 && row.read === 1), '失败没有先独立送达同一真实模型轮次', 30000);
  check(pidAlive(jobPids[1]), '成功项在第一项失败交付前已退出');
  const bTurn = page.locator('.stream-turn[data-latest][data-stage=done]');
  await observed(() => eventsOf(win, idB).find(e => e.type === 'agent_end'), '另一工作区未完成自身真实轮次', 45000);
  await readAnswer(bTurn, '.stream-prose', replyB);
  const draft = `仅属于另一工作区 ${nonce}`;
  const input = page.locator('#chatInput');
  await input.fill(draft);
  await input.press('Control+a');
  await shot('other-workspace-while-jobs-running');

  phase = '成功结果、实际答案和单次结算';
  await release('pass');
  const ended = await observed(() => eventsOf(win, idA).filter(e => e.type === 'agent_end')[0], '真实模型未完成后台作业轮次', 65000);
  check(ended.settlement, '最终 agent_end 缺少落盘轮次结算');
  check(await currentId() === idB && await input.evaluate(el => document.activeElement === el && el.selectionStart === 0 &&
    el.selectionEnd === el.value.length) && await input.inputValue() === draft &&
    ![fixture.fail, fixture.pass, probe].some(value => containsTextInB(value)), '后台轮次抢占或串流到另一工作区的界面、草稿或选区');
  function containsTextInB(value) {
    return eventsOf(win, idB).some(e => contains(e.payload?.text, value) || contains(e.delta, value));
  }
  const foreground = await bTurn.locator('.stream-prose').allTextContents();
  check(foreground.join(' ').trim() === replyB && !await page.locator('.qa-card').count(), '另一工作区显示了背景作业正文或审批');
  proof.isolation = { twoWorkers: true, workerEpochs: [aLive.runtimeEpoch, bLive.runtimeEpoch],
    foregroundPreserved: true, otherHasNoJobText: true };
  await shot('other-workspace-after-background-settled');
  await focusTab(idA);
  const aTurn = page.locator('.stream-turn[data-latest][data-stage=done]');
  await readAnswer(aTurn, '.stream-prose', fixture.pass);
  const answer = (await aTurn.locator('.stream-prose').allTextContents()).join('\n');
  check(validAnswer(answer), '真实桌面助手正文缺少结果标记、失败先到顺序、对应退出码或独立文件标记');
  await shot('live-final-answer');
  proof.answer = { failed: fixture.fail, succeeded: fixture.pass, independentRead: probe, exitCodes: [7, 0], firstFailure: true };

  phase = '请求、工具和进程不重复';
  const a = eventsOf(win, idA);
  const b = eventsOf(win, idB);
  const aCalls = a.filter(e => e.type === 'tool_start');
  const aEnds = a.filter(e => e.type === 'tool_end');
  const jobs = proof.requests.filter(row => row.kind === 'session' && row.job === 1);
  check(a.filter(e => e.type === 'agent_start').length === 1 && a.filter(e => e.type === 'agent_end').length === 1 &&
    a.filter(e => e.settlement).length === 1 && b.filter(e => e.type === 'agent_start').length === 1 &&
    b.filter(e => e.type === 'agent_end').length === 1 && b.filter(e => e.settlement).length === 1,
  '两个实际轮次未分别只开始和结算一次');
  check(aCalls[2] === firstWait && aCalls.slice(2).every(e => e.toolName === 'wait') && aEnds.length === aCalls.length &&
    aCalls.every(call => aEnds.filter(end => end.toolCallId === call.toolCallId && end.toolName === call.toolName).length === 1) &&
    !b.some(e => e.type === 'tool_start' || e.jobs?.running > 0 || e.jobs?.pendingDelivery > 0), '出现重复、越界、错路由或缺失的工具调用');
  check(jobs.length === aCalls.length + 1 && jobs.every(row => row.other === 0 && row.fail <= 1 && row.pass <= 1 && row.read <= 1) &&
    jobs.some(row => row.fail === 1 && row.pass === 0 && row.read === 1) && jobs.at(-1).fail === 1 &&
    jobs.at(-1).pass === 1 && jobs.at(-1).read === 1 && proof.requests.filter(row => row.other === 1).length === 1 &&
    proof.requests.every(row => row.expectedModel && (row.kind === 'session' ?
      row.http === 200 && row.job + row.other === 1 && row.tools.bash && row.tools.read && row.tools.wait && !row.tools.task &&
      (!row.other || !(row.fail || row.pass || row.read)) : !(row.job || row.other || row.fail || row.pass || row.read))),
  '真实模型请求数、工具声明或结果归属异常（见脱敏回环请求记录）');
  const counts = await Promise.all([launches('fail'), launches('pass')]);
  check(counts.every((rows, i) => rows.length === 1 && rows[0] === jobPids[i]) && jobPids.every(pid => !pidAlive(pid)),
    '两个进程没有按实际终态退出，或作业被重复执行');
  proof.live = { started: 1, ended: 1, settled: 1, jobLaunches: [1, 1], reaped: 2, toolCalls: aCalls.map(e => e.toolName) };
  const tabs = await readTabs(page);
  const aTab = tabs.find(tab => tab.tabId === idA);
  const bTab = tabs.find(tab => tab.tabId === idB);
  check(aTab?.pid === aLive.pid && bTab?.pid === bLive.pid && aTab.sessionPath !== bTab.sessionPath &&
    !aTab.isStreaming && !bTab.isStreaming && win.pids.size === 2 && requestsOf(win).length === 2 &&
    sessionEvents(win).every(e => e.tabId === idA && e.runtimeEpoch === aLive.runtimeEpoch || e.tabId === idB && e.runtimeEpoch === bLive.runtimeEpoch),
  '实际会话复用了文件、额外启动了 Worker 或收到跨纪元事件');
  const liveRequests = proof.requests.length;
  await win.close();
  win = undefined;
  check(!pidAlive(aLive.pid) && !pidAlive(bLive.pid), '正式退出没有回收两个 Worker');

  phase = '落盘终态与冷重开零 Worker';
  const [diskA, diskB] = await Promise.all([saved(aTab, workspace, jobTag), saved(bTab, contrast, otherTag)]);
  const diskCalls = diskA.assistant.flatMap(message => message.content.filter(block => block.type === 'toolCall'));
  check(diskCalls.length === aCalls.length && diskCalls.every((call, i) => call.id === aCalls[i].toolCallId && call.name === aCalls[i].toolName) &&
    diskCalls[0].arguments.command === command && diskCalls[0].arguments.timeout === 90 && diskCalls[1].arguments.path === 'check.txt',
  'SDK 原始轨迹未精确关联审批的命令、独立读取和真实工具调用');
  check(diskA.turns.length === 1 && diskB.turns.length === 1 && !diskB.turns[0].jobs?.length &&
    ![jobTag, fixture.fail, fixture.pass, probe].some(value => diskB.raw.includes(value)) && !diskA.raw.includes(otherTag),
  '真实 SDK 文件存在串话、跨工作区作业记录或重复结算');
  const diskJobs = checkJobs(diskA.turns[0].jobs, bash.event.toolCallId);
  const diskOnly = `仅磁盘新版本 ${nonce}\n`;
  await writeFile(join(workspace, 'check.txt'), diskOnly);
  win = await openWindow(root, workspace, output);
  await hidden();
  await openCold(win.page, { tag: jobTag });
  const coldTurn = win.page.locator('.stream-turn').filter({ has: win.page.locator('.stream-user').filter({ hasText: jobTag }) });
  await readAnswer(coldTurn, '.stream-prose', fixture.pass);
  check(validAnswer((await coldTurn.locator('.stream-prose').allTextContents()).join('\n')), '冷重开没有显示已验证的真实结论');
  check(await coldTurn.locator('.dk-result summary').filter({ hasText: /仅允许这一次|已允许本次操作/ }).count() === 2,
    '冷重开未还原原轮次的两份单次授权回执');
  const coldA = await win.page.evaluate(path => window.ompDesktop.cold.readTranscript(path), aTab.sessionPath);
  const recordings = coldA.filter(entry => entry.recording);
  check(recordings.length === 1, '通过正式冷读取接口取得的结算记录不唯一');
  checkJobs(recordings[0].recording.jobs, bash.event.toolCallId);
  await shot('cold-final-answer');
  const [other] = await win.page.evaluate(async path => (await window.ompDesktop.cold.listSessions()).filter(row => row.sessionPath === path), bTab.sessionPath);
  check(pathEqual(other?.cwd, contrast), '冷会话索引没有保持另一工作区的归属');
  const projectB = win.page.locator('.m2-proj-group').filter({ has: win.page.getByRole('button', { name: basename(contrast), exact: true }) });
  await projectB.locator(`[data-session-row=${JSON.stringify(bTab.sessionPath)}]`).click();
  await readAnswer(win.page.locator('.stream-turn'), '.stream-prose', replyB);
  check(!(await win.page.locator('.stream-prose').allTextContents()).some(text =>
    [fixture.fail, fixture.pass, probe].some(value => text.includes(value))), '另一工作区冷重开串入作业输出');
  const resources = await win.page.evaluate(() => window.ompDesktop.workspace.resources());
  check(!(await readTabs(win.page)).some(tab => tab.pid) && !resources.processes.some(row => row.group === 'worker') &&
    win.pids.size === 0 && sessionEvents(win).length === 0 && requestsOf(win).length === 0 && proof.requests.length === liveRequests,
  '冷浏览创建了 Worker、发起模型请求、恢复授权或重放工具');
  await win.close();
  win = undefined;
  check(sha(await readFile(aTab.sessionPath)) === diskA.hash && sha(await readFile(bTab.sessionPath)) === diskB.hash &&
    await readFile(join(workspace, 'check.txt'), 'utf8') === diskOnly && proof.requests.length === liveRequests &&
    (await Promise.all([launches('fail'), launches('pass')])).every(rows => rows.length === 1), '冷读取改写会话、重发模型或重跑作业');
  proof.cold = { jobs: diskJobs, sameBashCall: true, workers: 0, requests: 0, noReplay: true, workersReaped: 2,
    filesUnchanged: true, transcripts: [diskA.hash, diskB.hash] };
  proof.passed = true;
} catch (error) {
  const frame = error.stack?.split('\n').find(line => /jobs-live\.mjs:\d+/.test(line));
  proof.failure = { phase, reason: error instanceof LiveCheckError ? error.message :
    error.name === 'TimeoutError' ? '实窗控件、渲染或进程退出等待超时' : '正式实窗、进程或 I/O 操作失败',
    code: error.code, location: frame?.match(/jobs-live\.mjs:\d+/)?.[0], relay: relayFailure,
    events: win?.events.slice(-14).map(e => [e.kind, e.event?.type, e.event?.toolName, e.event?.isError, e.event?.jobs?.running,
      e.request?.method, !!e.request?.meta?.safetyChecks, e.tab?.status, e.request?.meta?.toolName]),
  };
} finally {
  try {
    if (win) {
      // 失败路径先按正式退出清理，不向未验证的请求送答复，也不让真实模型继续执行。
      try { await win.close(); }
      catch { await win.app.close(); }
    }
  } catch { proof.cleanup = '正式窗口异常未能关闭'; }
  if (relay) {
    relay.stdin.end();
    const code = await Promise.race([relayExit, delay(5000, 'timeout', { ref: false })]);
    if (code === 'timeout') {
      relay.kill();
      await relayExit;
      proof.cleanup ??= '隔离回环未在控制管道关闭后退出';
    } else if (code !== 0) proof.cleanup ??= '隔离回环异常退出';
  }
  try { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
  catch { proof.cleanup = '隔离临时目录退出后仍被占用'; }
  proof.passed &&= !proof.cleanup;
  await mkdir(output, { recursive: true });
  await writeFile(join(output, 'evidence.json'), JSON.stringify(proof, null, 2));
  console.log({ passed: proof.passed, evidence: relative(process.cwd(), output), failure: proof.failure, cleanup: proof.cleanup });
  if (!proof.passed) process.exitCode = 1;
}
