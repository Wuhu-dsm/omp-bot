/** 真实桌面、受管 Worker 和 SDK；仅模型响应由离线端点控制。 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';
import { windowStats } from './usage.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-history-'));
const workspace = join(root, '启动目录');
const agent = join(root, 'agent');
const output = resolve(import.meta.dirname, '../../../out/m1-s1.1/history');
const token = () => randomBytes(8).toString('hex');
const scratch = [token(), token()];
const scratchTitles = ['独立工作区记录甲', '独立工作区记录乙'];
const sourceTitle = '来源分支归档';
const [early, choice, later, excluded, onlyFork] = Array.from({ length: 5 }, token);
const file = 'record.txt';
const tabs = page => page.evaluate(() => window.ompDesktop.host.listTabs());
const last = '.stream-turn[data-latest]';
const ask = { tool: 'ask', args: { html: `<form><fieldset><legend>确认分支颜色</legend><label><input type="radio" name="color" value="${choice}">海蓝</label><label><input type="radio" name="color" value="gray">银灰</label></fieldset></form>` } };
let stub;
let folders;
let source;
let duration;
let context;
let windowTokens;
let answerBranch;
let fullBranch;

async function run(action) {
  const win = await openWindow(root, workspace, output);
  try {
    await action(win);
    await win.close();
  } catch (error) { await win.failure(error); }
}

async function meter(page) {
  await page.locator('#contextTrigger').click();
  const text = await windowStats(page.locator('.cp-usage'));
  await page.keyboard.press('Escape');
  return text;
}

function checkPrefix(includeAnswer) {
  const messages = stub.calls.at(-1).messages;
  const history = JSON.stringify(messages);
  assert.ok(history.includes(early), '没有继承更早的助手消息');
  assert.ok(messages.some(m => m.role === 'tool' && JSON.stringify(m.content).includes(choice)), '缺少实际表单结果');
  assert.equal(history.includes(later), includeAnswer, '问答分支与整轮分支的截止位置应不同');
  assert.ok(!history.includes(excluded), '后续来源消息泄漏到分支');
}

async function first({ page, shot, events, app }) {
  await page.locator('#projectTrigger').click();
  await page.locator('[data-choice=none]').click();
  for (const [i, value] of scratch.entries()) {
    if (i) await page.getByRole('button', { name: '新建临时会话' }).click();
    assert.match(await page.locator('#permissionTrigger').innerText(), /免审批/);
    stub.titleQueue.push({ parts: [`<title>${scratchTitles[i]}</title>`] });
    stub.queue.push({ tool: 'write', args: { path: file, content: value } }, { parts: [`独立写入完成${i}`] });
    await send(page, `自主记录${i}`);
    await settled(page, `独立写入完成${i}`);
    await page.getByText(scratchTitles[i], { exact: true }).and(page.locator('.m2-crumb-title')).waitFor();
  }
  folders = (await tabs(page)).map(t => t.cwd);
  assert.equal(new Set(folders).size, 2);
  for (const [i, cwd] of folders.entries()) {
    assert.ok(cwd.startsWith(join(root, 'profile', 'workspaces') + sep));
    assert.equal((await readFile(join(cwd, file), 'utf8')).trim(), scratch[i]);
  }
  assert.equal(await readFile(join(workspace, file), 'utf8'), '保留启动目录原文');
  assert.equal(events.filter(e => e.kind === 'ui_request' && !e.request.fireAndForget).length, 0);
  await shot('scratch');
  await page.locator('#newChatBtn').click();
  await page.locator('#projectTrigger').click();
  await page.locator('.cp-list').getByText('启动目录', { exact: true }).click();
  stub.titleQueue.push({ parts: [`<title>${sourceTitle}</title>`] });
  stub.queue.push({ parts: [early] });
  await send(page, '来源首轮');
  await settled(page, early);
  await page.getByText(sourceTitle, { exact: true }).and(page.locator('.m2-crumb-title')).waitFor();
  // 不同输入长度和缓存率，区分最后一次请求、整轮相加和会话加权。
  stub.queue.push(
    { ...ask, usage: { prompt_tokens: 20000, prompt_tokens_details: { cached_tokens: 5000 }, completion_tokens: 9, total_tokens: 20009 } },
    { parts: [later], usage: { prompt_tokens: 30000, prompt_tokens_details: { cached_tokens: 22500 }, completion_tokens: 9, total_tokens: 30009 } },
  );
  await send(page, '请提问后给出结论');
  await page.locator('.qa-card [data-pick]').first().click();
  await page.locator('.qa-commit').click();
  await settled(page, later);
  await page.locator(`${last} .stream-answers dd`).getByText('海蓝').waitFor();
  duration = await page.locator(`${last} .stream-head time`).innerText();
  const settlement = events.findLast(e => e.event?.type === 'agent_end').event.settlement;
  assert.ok(settlement.context?.tokens > 0 && settlement.context.contextWindow === 64000);
  windowTokens = settlement.context.tokens;
  context = await meter(page);
  assert.ok(context.includes(`${windowTokens.toLocaleString('zh-CN')} / 64,000`),
    `窗口与结算不一致：${context}，${JSON.stringify(settlement.context)}`);
  assert.ok(windowTokens < 50000, '窗口占用不能叠加两次模型计费');
  assert.deepEqual(settlement.context.lastCache, { read: 22500, total: 30000 });
  assert.deepEqual(settlement.context.sessionCache, { read: 27500, total: 50042 });
  assert.match(context, /上轮缓存命中\s*75%/);
  assert.match(context, /会话缓存命中\s*55%/);
  assert.equal(Object.values(settlement.context.categories).reduce((a, b) => a + b, 0), windowTokens);
  await page.locator('#chatInput').fill('尚未发送'.repeat(120));
  assert.equal(await meter(page), context);
  await page.locator('#chatInput').fill('');
  await page.locator('#modelTrigger').click();
  await page.locator('#currentModel').click();
  await page.locator('[data-model="offline-fast"]').click();
  await page.keyboard.press('Escape');
  assert.match(await meter(page), /暂无数据/);
  await page.locator('#modelTrigger').click();
  await page.locator('#currentModel').click();
  await page.locator('[data-model="offline-chat"]').click();
  await page.keyboard.press('Escape');
  await page.locator('#contextTrigger').click();
  await shot('context');
  await page.keyboard.press('Escape');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(450, 430));
  await page.locator('#contextTrigger').click();
  const panel = page.locator('.cp-usage');
  assert.ok(await panel.evaluate(el => el.scrollHeight > el.clientHeight && el.scrollWidth <= el.clientWidth));
  await panel.press('End');
  await page.waitForFunction(() => document.querySelector('.cp-usage').scrollTop > 0);
  await shot('context-narrow');
  await page.keyboard.press('Escape');
  source = (await tabs(page)).at(-1).sessionPath;
  console.log('两份无项目文件、启动目录保护、上下文窗口和模型切换通过');
}

async function second({ page, shot }) {
  const group = page.getByRole('region', { name: '无项目会话' });
  assert.equal(await group.locator('[data-session-row]').count(), 2);
  await group.getByText(scratchTitles[0], { exact: true }).click();
  await page.locator(`${last} .stream-duration`).click();
  await page.locator(`${last} [data-tool=write] button.tool-file`).click();
  await page.locator('.pv-panel').getByText(scratch[0], { exact: false }).first().waitFor();
  await shot('original-snapshot');
  await page.locator('.pv-close').click();
  assert.deepEqual(await tabs(page), []);
  stub.queue.push({ tool: 'read', args: { path: file } }, { parts: ['原目录续读完成'] });
  await send(page, '继续读取相对路径');
  await settled(page, '原目录续读完成');
  assert.equal((await tabs(page))[0].cwd, folders[0]);
  assert.ok(stub.calls.at(-1).messages.some(m => m.role === 'tool' && JSON.stringify(m.content).includes('磁盘已另存')));
  await page.locator('[data-session-row]').getByText(sourceTitle, { exact: true }).click();
  await page.locator(`${last} .stream-answers dd`).filter({ hasText: '海蓝' }).waitFor();
  assert.equal(await page.locator(`${last} .stream-head time`).innerText(), duration);
  assert.equal(await meter(page), context);
  assert.equal((await tabs(page)).length, 1);
  assert.equal(await page.locator('.qa-card').count(), 0);
  await shot('reopened');
  stub.queue.push({ parts: [excluded] });
  await send(page, '后续消息只属于来源');
  await settled(page, excluded);
  const original = await readFile(source, 'utf8');
  const selected = page.locator('.stream-turn').filter({ hasText: later });
  await selected.locator('[data-action=fork]').click();
  await page.locator('.stream-parent').waitFor();
  assert.equal((await tabs(page)).length, 2);
  stub.queue.push({ parts: [onlyFork] });
  await send(page, '从整轮续写');
  await settled(page, onlyFork);
  checkPrefix(true);
  fullBranch = (await tabs(page)).at(-1).sessionPath;
  assert.notEqual(fullBranch, source);
  assert.equal(await readFile(source, 'utf8'), original);
  await shot('full-branch');
  await page.locator('.stream-parent').click();
  await selected.getByLabel('从问答处分支').click();
  await page.locator('.stream-parent').waitFor();
  const row = page.locator('[data-session-row]').filter({ has: page.getByText(sourceTitle, { exact: true }) });
  await row.hover();
  await row.locator('[data-session-more]').click();
  await page.locator('[data-act=hide]').click();
  await page.locator('.stream-parent').waitFor({ state: 'detached' });
  // 隐藏会释放原 Worker；唯一允许新增的是 SDK 正常退出记录。
  const closed = await readFile(source, 'utf8');
  assert.ok(closed.startsWith(original));
  const exit = JSON.parse(closed.slice(original.length));
  assert.equal(exit.customType, 'session_exit');
  assert.equal(exit.data.kind, 'normal');
  stub.queue.push({ parts: ['从答案续写成功'] });
  await send(page, '从问答续写');
  await settled(page, '从答案续写成功');
  checkPrefix(false);
  answerBranch = (await tabs(page)).at(-1).sessionPath;
  assert.equal(new Set([answerBranch, fullBranch, source]).size, 3);
  assert.equal(await readFile(source, 'utf8'), closed);
  const copy = await readFile(answerBranch, 'utf8');
  assert.ok(copy.includes(choice) && ![excluded, onlyFork, later].some(value => copy.includes(value)));
  await shot('answer-branch');
  console.log('工具快照不随磁盘变化、耗时与用量、两种分支请求和来源隐藏通过');
}

async function third({ page, shot }) {
  await page.keyboard.press('Control+k');
  await page.locator('.search-input').fill('从答案续写成功');
  await page.locator('.search-row mark').first().waitFor();
  await page.locator('.search-input').press('Enter');
  await page.locator('.stream-answers dd').filter({ hasText: '海蓝' }).waitFor();
  assert.ok(!(await page.locator('.stream-stage').innerText()).includes(later));
  assert.deepEqual(await tabs(page), []);
  stub.queue.push({ parts: ['```cpp\nint main() { return 42; }\n```\n\n```emacs-lisp\n(defun answer () 42)\n```\n\n高亮完成'] });
  await send(page, '继续分支并测试离线高亮');
  await settled(page, '高亮完成');
  checkPrefix(false);
  assert.equal((await tabs(page))[0].sessionPath, answerBranch);
  for (const i of [0, 1]) await page.locator(`${last} .stream-snippet`).nth(i).locator('.desktop-syntax-token').first().waitFor();
  await shot('continued');
  assert.ok((await readFile(fullBranch, 'utf8')).includes(onlyFork));
  assert.equal(stub.queue.length, 0);
}

try {
  await Promise.all([workspace, agent, join(root, 'natives'), output].map(path => mkdir(path, { recursive: true })));
  await writeFile(join(workspace, file), '保留启动目录原文');
  stub = await offlineProvider(agent);
  await run(first);
  await writeFile(join(folders[0], file), '磁盘已另存');
  await run(second);
  await run(third);
  const report = { isolatedSessions: folders.length, independentFiles: new Set([source, fullBranch, answerBranch]).size,
    duration, windowTokens, coldReceipt: true, originalSnapshot: true, sdkAnswerInherited: true,
    laterTurnsExcluded: true, resumedAnswerBranch: true, highlighting: ['cpp', 'emacs-lisp'], requests: stub.calls.length };
  await rm(join(output, 'failure.png'), { force: true });
  await writeFile(join(output, 'result.json'), JSON.stringify(report, null, 2));
  console.log(report);
} finally {
  stub?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
