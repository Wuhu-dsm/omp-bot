/** 手动 Bash 门禁：真实页面、原生历史和真实上游请求交叉核对，不记录命令或输出正文。 */
import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { cold, current, mainInput, networkSnapshot, observed, pane, sessionFile, turn } from './s2-drive.mjs';
import { check } from './s2-profile.mjs';

const sendButton = '#sendChatBtn, #welcomeSendBtn';
const card = (page, mode, status, output) => page.locator(`[data-local-shell=${mode}][data-status=${status}]`).filter({ hasText: output });
const normalize = path => resolve(path).toLowerCase();

/** 输出标记不出现在命令原文；模型见到它只能来自执行结果。 */
function print(mark) {
  const middle = Math.floor(mark.length / 2);
  return `printf '%s%s\\n' '${mark.slice(0, middle)}' '${mark.slice(middle)}'`;
}

async function local(ctx, { command, mode, status, output, exitCode, stop, forbidden }) {
  const { page } = ctx;
  const offset = ctx.win.events.length;
  const noOutbound = networkSnapshot(ctx);
  const prefix = mode === 'context' ? '!' : '!!';
  await mainInput(page).fill(`${prefix}${command}`);
  await page.locator(`[data-local-hint=${mode}]`).waitFor();
  noOutbound();
  await page.locator(sendButton).click();
  const id = await observed(ctx, () => current(page).getAttribute('data-session-row'), '未登记本地运行所在的会话');
  const rows = () => ctx.win.events.slice(offset).filter(row => row.tabId === id);
  const facts = () => rows().filter(row => row.event?.type === 'local_shell').map(row => row.event.localShell);
  const initial = await observed(ctx, () => facts().find(fact => fact.status === 'running'), '未观察到 Worker 的本机开始事实');
  check(initial.mode === mode && initial.command === command && normalize(initial.cwd) === normalize(ctx.workspace),
    'Worker 没有保留真实原会话、工作目录或命令');
  if (stop) {
    await observed(ctx, () => facts().find(fact => fact.status === 'running' && fact.output.includes(output)),
      '本机输出未在原生进程退出前流入页面');
    await card(page, mode, 'running', output).waitFor();
    await ctx.shot('local-bash-running', true);
    await page.locator('#sendChatBtn[data-action=stop]').click();
  }
  const final = await observed(ctx, () => facts().find(fact => fact.status !== 'running'), '本机执行未结算');
  check(final.id === initial.id && final.mode === mode && final.status === status && final.exitCode === exitCode &&
    final.output.includes(output) && (!forbidden || !final.output.includes(forbidden)), '本机终态、退出码或实际输出不符');
  await card(page, mode, status, output).waitFor();
  await page.locator('#sendChatBtn[data-action=send]').waitFor();
  check(facts().filter(fact => fact.status !== 'running').length === 1 && !rows().some(row =>
    row.event?.type === 'agent_start' || row.event?.type === 'turn_start' || row.kind === 'ui_request' && !row.request.fireAndForget),
  '本机执行伪造模型轮、重复结算或需要额外工具审批');
  noOutbound();
  return { id, final, command, mode, exitCode, stop: Boolean(stop) };
}

async function verifyJournal(file, runs) {
  const rows = (await readFile(file, 'utf8')).trimEnd().split('\n').map(line => JSON.parse(line));
  for (const run of runs) {
    const native = rows.filter(row => row.type === 'message' && row.message?.role === 'bashExecution' && row.message.command === run.command);
    const receipt = rows.filter(row => row.type === 'custom' && row.customType === 'omp-bot.local-shell.v1' && row.data?.id === run.final.id);
    check(native.length === 1 && native[0].message.excludeFromContext === (run.mode === 'private') &&
      native[0].message.exitCode === run.exitCode && native[0].message.cancelled === run.stop &&
      receipt.length === 1 && receipt[0].data.status === run.final.status && receipt[0].data.output === run.final.output,
    '真实 SDK 历史未保存模式、退出码、取消或独立回看证据');
  }
}

async function ask(ctx, mark, index, expectedId) {
  const run = await turn(ctx, `${mark} 只用一句简短中文回复已收到，不调用工具。`);
  if (expectedId) check(run.id === expectedId, '发送到其他会话，未使用本机执行所在的上下文');
  await run.done();
  const trace = await observed(ctx, () => ctx.requests[index]?.http !== undefined ? ctx.requests[index] : undefined,
    '未观察到真实供应商响应');
  const allow = ['contextCommand', 'contextOutput'];
  const privateKeys = ['privateCommand', 'privateOutput', 'failureOutput', 'stopOutput'];
  check(ctx.requests.length === index + 1 && trace.http === 200 && trace.dispatchedAt > 0 &&
    trace.forwardedHash === trace.overview?.hash && trace.user.includes(index === 0 ? 'question' : 'afterReopen') &&
    allow.every(key => trace.user.includes(key)) && privateKeys.every(key => !trace.all.includes(key)) &&
    trace.priorTools === 0 && !run.events('tool_start').length,
  '真实出站未完整包含 ! 命令和实际输出，或 !! 内容、工具调用及额外模型请求越界');
  return run;
}

async function run(ctx) {
  const { marks: m } = ctx;
  await pane(ctx);
  const normal = await local(ctx, { command: `pwd; ${print(m.contextOutput)} # ${m.contextCommand}`,
    mode: 'context', output: m.contextOutput, status: 'succeeded', exitCode: 0 });
  check(normal.final.output.includes(basename(ctx.root)) && normal.final.output.includes(basename(ctx.workspace)),
    '原生 pwd 未在真实隔离工作目录运行');
  const file = await sessionFile(ctx, normal);
  await verifyJournal(file, [normal]);
  check(!ctx.requests.length, '首个本地命令要求了模型首轮');
  const privateRun = await local(ctx, { command: `${print(m.privateOutput)} # ${m.privateCommand}`,
    mode: 'private', output: m.privateOutput, status: 'succeeded', exitCode: 0 });
  const failure = await local(ctx, { command: `(${print(m.failureOutput)} >&2; exit 7)`,
    mode: 'private', output: m.failureOutput, status: 'failed', exitCode: 7 });
  const stopped = await local(ctx, { command: `${print(m.stopOutput)}; sleep 30; ${print(m.afterStop)}`,
    mode: 'private', output: m.stopOutput, status: 'stopped', stop: true, forbidden: m.afterStop });
  check([privateRun, failure, stopped].every(item => item.id === normal.id), '本机 Bash 未留在同一真实会话');
  await verifyJournal(file, [normal, privateRun, failure, stopped]);
  check(!ctx.requests.length, '本机 Shell 正常、失败或停止导致了模型调用');
  await ctx.shot('local-bash-settled');
  ctx.passed('同会话本机执行可流式、非零退出、单独停止；首条写入原生 SDK 日志且零模型请求',
    { localRuns: 4, modelRequests: 0 });

  await ask(ctx, m.question, 0, normal.id);
  const reopened = await cold(ctx, m.question, file);
  for (const [item, mark] of [[normal, m.contextOutput], [privateRun, m.privateOutput], [failure, m.failureOutput], [stopped, m.stopOutput]]) {
    await card(ctx.page, item.mode, item.final.status, mark).waitFor();
  }
  await reopened.unchanged();
  await ctx.shot('local-bash-cold');
  const replay = await ask(ctx, m.afterReopen, 1);
  check(normalize(await sessionFile(ctx, replay)) === normalize(file), '冷重开后实际投递到另一份会话');
  ctx.passed('! 命令与真实结果在重开前后进入同一模型上下文；!! 从未回流，冷读不访问模型或改写',
    { checkedUpstream: 2, contextMarkers: 2, privateMarkers: 4 });
}

export const scenarios = {
  'input-shell': {
    marks: ['contextCommand', 'contextOutput', 'privateCommand', 'privateOutput', 'failureOutput', 'stopOutput', 'afterStop',
      'question', 'afterReopen'],
    budget: 2, overview: true, run,
  },
};
