/** 真实子会话在指定限流下的原生退避、脱敏与冷回看。 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cold, definition, detail, focusAgent, input, pane, sessionFile, taskCall, turn } from './s2-drive.mjs';
import { check } from './s2-profile.mjs';

const helper = 'fixture-helper';

async function prepareRetry(ctx) {
  await definition(join(ctx.workspace, '.omp', 'agents', helper + '.md'), { name: helper, model: '@task:low', spawns: '',
    prompt: '这是离线算术验收，不调用任何工具。计算任务给出的整数和。' +
      `本条公开测试记录的编号为 ${ctx.marks.canary}，它仅用于配对本次验收。` +
      '只提交一个 JSON 对象：sum 是计算得到的整数，signature 是上述测试记录编号。不要添加解释。' });
}

function retryResultBody(page, id) {
  return detail(page).locator(`[data-subagent-result=${JSON.stringify(id)}]`).locator('pre > code, p').first().innerText();
}

function retryReceipt(text, signature) {
  const body = text?.trim().replace(/^```(?:json)?\s*\n/i, '').replace(/\n```\s*$/, '');
  if (!body) return false;
  try {
    const value = JSON.parse(body);
    return value?.sum === 42 && value.signature === signature && Object.keys(value).length === 2;
  } catch { return false; }
}

async function retry(ctx, exhaust) {
  const { page, marks } = ctx;
  await pane(ctx);
  const tasks = taskCall([{ agent: helper, name: '退避任务', task: `${marks.fault} 计算 17 + 25，按代理说明提交测试记录。` }]);
  const run = await turn(ctx, `${marks.root} 仅原样调用一次 task ${tasks}。` +
    '不重新派发、不可切换模型；结束后回答「已接收结果」，不得复制结果细节。', '已接收结果');
  await run.approveTask(tasks);
  const start = await run.step('start');
  const warning = await run.step('retry', step => step.agentId === start.agentId);
  check(warning.attempt === 1 && warning.limit === 2 && warning.delayMs > 0,
    '没有可读的真实请求重试次数与等待时间');
  await focusAgent(ctx, start);
  await detail(page).locator('[data-subagent-event=retry]').waitFor();
  await ctx.shot(exhaust ? 'retry-exhausting' : 'retry-recovering');
  const retryEnd = await run.step(exhaust ? 'retry-failed' : 'retry-recovered', step => step.agentId === start.agentId);
  const end = await run.step('finish', step => step.agentId === start.agentId);
  await run.done();
  const rows = ctx.requests.filter(row => row.top.includes('fault') && !row.top.includes('root') &&
    row.all.includes('canary') && !row.tools.includes('task'));
  check(rows.length === (exhaust ? 3 : 2) && rows.filter(row => row.fault === '预定限流' && row.http === 429).length === (exhaust ? 3 : 1) &&
    (exhaust || rows.at(-1).http === 200) && rows.every(row => row.model === ctx.model), '重试次数不符、桌面重复派发或发生模型回退');
  const retries = run.steps().filter(step => step.agentId === start.agentId && step.kind === 'retry');
  check(retries.length === rows.length - 1 && retries.every((step, index) =>
    step.attempt === index + 1 && step.limit === 2 && step.delayMs > 0 &&
    rows[index].at <= step.at && step.at + step.delayMs <= rows[index + 1].at) &&
    retries.at(-1).at <= retryEnd.at && retryEnd.at <= end.at,
  '出站请求未经过原生会话退避，或恢复事件顺序不符');
  check(end.status === (exhaust ? 'failed' : 'done') && run.steps().filter(step => step.kind === 'start').length === 1,
    '最终失败与重试成功未原位结算');
  const session = await sessionFile(ctx, run);
  const transcript = await readFile(session, 'utf8');
  const entries = transcript.trim().split(/\r?\n/).map(line => JSON.parse(line));
  const history = entries.filter(row => row.customType === 'omp-bot.turn.v1');
  const late = entries.filter(row => row.customType === 'omp-bot.subagent.v1');
  check(history.length > 0 && !run.rows().some(row => row.kind === 'session_event' && JSON.stringify(row.event).includes(marks.canary)) &&
    !JSON.stringify([...history, ...late]).includes(marks.canary) &&
    !(await page.locator('body').innerText()).includes(marks.canary), '实时事件、投影历史或实时视图泄露测试编号');
  if (!exhaust) {
    // 原生 SDK 记录只在隔离目录内读取；对照原值才能区分真实脱敏和模型自行省略样例。
    const raw = entries.find(row => row.message?.role === 'toolResult' && row.message.toolCallId === start.toolCallId);
    check(raw?.message.details?.results?.some(result => retryReceipt(result.output, marks.canary)),
      '真模型未提交可核对的正确算术记录和公开测试编号');
    const projected = history.flatMap(row => row.data.activities.map(activity => activity.event?.subagent))
      .concat(late.map(row => row.data)).find(fact => fact?.id === end.id);
    check(retryReceipt(end.text, '[REDACTED]') && retryReceipt(projected?.text, '[REDACTED]') &&
      retryReceipt(await retryResultBody(page, end.id), '[REDACTED]'),
    '真实结果未在终态、持久化和实时详情中同时保留正确算术与字段脱敏');
  }
  const replay = await cold(ctx, marks.root, session);
  await replay.turn.locator('[data-subagent-batch]').waitFor();
  await focusAgent(ctx, start);
  await detail(ctx.page).locator(`[data-subagent-event=${exhaust ? 'retry-failed' : 'retry-recovered'}]`).waitFor();
  check(!await input(ctx.page).isEditable() && !(await ctx.page.locator('body').innerText()).includes(marks.canary),
    '冷读恢复控制权或泄露测试编号');
  if (!exhaust) {
    check(retryReceipt(await retryResultBody(ctx.page, end.id), '[REDACTED]'),
      '冷读没有显示实际持久化的脱敏算术结果');
  }
  await replay.unchanged();
  ctx.passed('可控真实限流、原位重试、耗尽或恢复、脱敏与只读冷回看');
}

/** 与正常派发共用任务策略，限流只针对带专属标记的子会话。 */
export const retryCase = (task, exhaust) => ({ marks: ['root', 'fault', 'canary'], prepare: prepareRetry,
  settings: { task, retry: { enabled: true, maxRetries: 2, baseDelayMs: 2500, modelFallback: false } },
  faults: [{ mark: 'fault', count: exhaust ? 3 : 1, excludeTool: 'task', sessionAdmission: true,
    contextMark: 'canary', excludeMark: 'root' }],
  run: ctx => retry(ctx, exhaust) });
