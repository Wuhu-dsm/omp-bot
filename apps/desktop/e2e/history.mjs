/** 真实桌面、受管 Worker 和 SDK；仅模型响应由离线端点控制。 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { checkCopy, withClipboardRestore } from './chat-motion.mjs';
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
const [early, choice, nextChoice, later, excluded, onlyFork] = Array.from({ length: 6 }, token);
const file = 'record.txt';
const tabs = page => page.evaluate(() => window.ompDesktop.host.listTabs());
const last = '.stream-turn[data-latest]';
const ask = { tool: 'ask', args: { html: `<form><fieldset><legend>确认分支颜色</legend><label><input type="radio" name="color" value="${choice}">海蓝</label><label><input type="radio" name="color" value="gray">银灰</label></fieldset></form>` } };
const askAgain = { tool: 'ask', args: { html: `<form><fieldset><legend>确认分支字号</legend><label><input type="radio" name="size" value="${nextChoice}">小号</label><label><input type="radio" name="size" value="large">大号</label></fieldset></form>` } };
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
  assert.ok(messages.some(m => m.role === 'tool' && JSON.stringify(m.content).includes(nextChoice)), '分支没有继承到选中的第二次问答');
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
  const resume = Promise.withResolvers();
  const finish = Promise.withResolvers();
  // 不同输入长度和缓存率，区分最后一次请求、整轮相加和会话加权。
  stub.queue.push(
    { ...ask, usage: { prompt_tokens: 20000, prompt_tokens_details: { cached_tokens: 5000 }, completion_tokens: 9, total_tokens: 20009 } },
    { ...askAgain, waitFor: resume.promise, parts: ['继续确认排版。'],
      usage: { prompt_tokens: 10000, prompt_tokens_details: { cached_tokens: 2500 }, completion_tokens: 9, total_tokens: 10009 } },
    { waitFor: finish.promise, parts: [later], usage: { prompt_tokens: 30000, prompt_tokens_details: { cached_tokens: 22500 }, completion_tokens: 9, total_tokens: 30009 } },
  );
  await send(page, '请提问后给出结论');
  await page.locator('.qa-card [data-pick]').first().click();
  const group = page.locator(`${last} .mixed-group[data-group]`).first();
  const title = group.locator(':scope > button.mixed-title');
  const question = group.locator('[data-tool=ask][data-state=done]');
  try {
    await page.locator('.qa-commit').click();
    await page.locator(`${last} .stream-answers dd`).getByText('海蓝').waitFor();
    await title.waitFor();
    assert.equal(await title.locator('span').innerText(), '发起了 1 次提问');
    // 回执已让提问成为旧组，模型仍在等待夹具继续回复。
    await title.and(page.locator('[aria-expanded=false]')).waitFor();
    await question.waitFor({ state: 'detached' });
    await title.press('Enter');
    await question.waitFor();
    assert.equal(await title.getAttribute('aria-expanded'), 'true');
    await title.press('Space');
    await question.waitFor({ state: 'detached' });
    assert.equal(await title.getAttribute('aria-expanded'), 'false');
    await page.locator(`${last} .stream-answers dd`).getByText('海蓝').waitFor();
  } finally { resume.resolve(); }
  try {
    await page.locator('.qa-card').getByText('小号', { exact: true }).click();
    await page.locator('.qa-commit').click();
    await page.locator(`${last} .stream-answers dd`).getByText('小号', { exact: true }).waitFor();
  } finally { finish.resolve(); }
  await settled(page, later);
  const history = page.locator(`${last} .stream-duration`);
  await history.click();
  assert.equal(await title.getAttribute('aria-expanded'), 'false');
  await title.press('Enter');
  await question.waitFor();
  await history.click();
  duration = await page.locator(`${last} .stream-head time`).innerText();
  const settlement = events.findLast(e => e.event?.type === 'agent_end').event.settlement;
  assert.ok(settlement.context?.tokens > 0 && settlement.context.contextWindow === 64000);
  windowTokens = settlement.context.tokens;
  context = await meter(page);
  assert.ok(context.includes(`${windowTokens.toLocaleString('zh-CN')} / 64,000`),
    `窗口与结算不一致：${context}，${JSON.stringify(settlement.context)}`);
  assert.ok(windowTokens < 50000, '窗口占用不能叠加整轮模型计费');
  assert.deepEqual(settlement.context.lastCache, { read: 22500, total: 30000 });
  assert.deepEqual(settlement.context.sessionCache, { read: 30000, total: 60042 });
  assert.match(context, /上轮缓存命中\s*75%/);
  assert.match(context, /会话缓存命中\s*50%/);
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
  await page.locator(`${last} [data-tool=write] .tool-changes`).click();
  const preview = page.locator('#rightDrawer [data-stream-preview-pane]');
  await preview.getByText(scratch[0], { exact: false }).first().waitFor();
  await shot('original-snapshot');
  await page.locator('#rightDrawer [data-right-tab-kind=preview][aria-selected=true] [data-right-tab-close]').click();
  await preview.waitFor({ state: 'detached' });
  assert.deepEqual(await tabs(page), []);
  stub.queue.push({ tool: 'read', args: { path: file } }, { parts: ['原目录续读完成'] });
  await send(page, '继续读取相对路径');
  await settled(page, '原目录续读完成');
  assert.equal((await tabs(page))[0].cwd, folders[0]);
  assert.ok(stub.calls.at(-1).messages.some(m => m.role === 'tool' && JSON.stringify(m.content).includes('磁盘已另存')));
  await page.locator('[data-session-row]').getByText(sourceTitle, { exact: true }).click();
  await page.locator(`${last} .stream-answers dd`).filter({ hasText: '海蓝' }).waitFor();
  assert.equal(await page.locator(`${last} .stream-head time`).innerText(), duration);
  const history = page.locator(`${last} .stream-duration`);
  await history.click();
  const titles = page.locator(`${last} .mixed-title[aria-expanded=true]`).filter({ hasText: '发起了 1 次提问' });
  const asked = page.locator(`${last} [data-tool=ask]`);
  await titles.nth(1).waitFor();
  await asked.nth(1).waitFor();
  assert.equal(await titles.count(), 2);
  assert.equal(await asked.count(), 2);
  await history.click();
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
  await selected.locator('.stream-footer').getByRole('button', { name: '从问答处分支' }).press('Enter');
  const choices = page.getByRole('menu', { name: '从问答处分支' });
  await choices.getByRole('menuitem', { name: '第 1 次问答 · 确认分支颜色', exact: true }).waitFor();
  await choices.getByRole('menuitem', { name: '第 2 次问答 · 确认分支字号', exact: true }).click();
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
  assert.ok(copy.includes(choice) && copy.includes(nextChoice) && ![excluded, onlyFork, later].some(value => copy.includes(value)));
  await shot('answer-branch');
  console.log('工具快照不随磁盘变化、耗时与用量、两种分支请求和来源隐藏通过');
}

async function third(win) {
  const { page, app, shot } = win;
  await page.keyboard.press('ControlOrMeta+k');
  await page.locator('.search-input').fill('从答案续写成功');
  await page.locator('.search-row mark').first().waitFor();
  await page.locator('.search-input').press('Enter');
  await page.locator('.stream-answers dd').filter({ hasText: '海蓝' }).waitFor();
  await page.locator('.stream-answers dd').getByText('小号', { exact: true }).waitFor();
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

  // 验证真实复制按钮（回复、代码块与会话路径）均直写系统剪贴板，不再弹出手动复制。
  const expectedReply = '```cpp\nint main() { return 42; }\n```\n\n```emacs-lisp\n(defun answer () 42)\n```\n\n高亮完成';
  const expectedCode = 'int main() { return 42; }';
  await withClipboardRestore(app, [expectedReply, expectedCode, answerBranch], async () => {
    await checkCopy(win, 'reply', expectedReply);
    await checkCopy(win, 'code', expectedCode);
    const activeRow = page.locator('[data-session-row][aria-current=true]');
    await activeRow.hover();
    await activeRow.locator('[data-session-more]').click();
    await page.locator('[data-act=copy]').click();
    await page.getByText('已复制会话路径').waitFor();
    assert.ok(await app.evaluate(async ({ clipboard }, path) => await clipboard.readText() === path, answerBranch));
  });

  // 验证「从列表隐藏」为普通样式、新增红色「删除」经二次确认后永久删除磁盘 .jsonl 文件。
  const activeRow = page.locator('[data-session-row][aria-current=true]');
  await activeRow.hover();
  await activeRow.locator('[data-session-more]').click();
  await page.locator('[data-act=delete]').waitFor();
  const styles = await page.evaluate(() => {
    const hide = document.querySelector('[data-act=hide]');
    const del = document.querySelector('[data-act=delete]');
    const probe = document.createElement('span');
    probe.style.color = 'var(--status-error)';
    document.body.append(probe);
    const danger = getComputedStyle(probe).color;
    probe.remove();
    return {
      hideDanger: hide.classList.contains('danger'),
      hideColor: getComputedStyle(hide).color,
      delDanger: del.classList.contains('danger'),
      delColor: getComputedStyle(del).color,
      danger,
    };
  });
  assert.equal(styles.hideDanger, false);
  assert.notEqual(styles.hideColor, styles.danger);
  assert.equal(styles.delDanger, true);
  assert.equal(styles.delColor, styles.danger);
  await shot('session-menu-dark');

  await page.locator('[data-act=delete]').click();
  const dialog = page.locator('[data-delete-dialog]');
  await dialog.waitFor();
  assert.ok(await dialog.locator('.desktop-confirm-cancel').evaluate(el => el === document.activeElement), '默认应聚焦取消按钮');
  await shot('delete-dialog-dark');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.ok(existsSync(answerBranch), '取消删除时磁盘会话文件必须保留');

  await page.locator('#themeToggleBtn').click();
  await page.locator('html[data-theme=light]').waitFor();
  await activeRow.hover();
  await activeRow.locator('[data-session-more]').click();
  await page.locator('[data-act=delete]').waitFor();
  await shot('session-menu-light');
  await page.locator('[data-act=delete]').click();
  await dialog.waitFor();
  await shot('delete-dialog-light');
  await dialog.locator('[data-confirm-delete]').click();
  await dialog.waitFor({ state: 'detached' });
  await page.locator('#welcomeInput').waitFor();
  assert.equal(existsSync(answerBranch), false, '确认永久删除后磁盘 .jsonl 文件必须被删除');
  assert.ok(existsSync(fullBranch), '其他会话文件不受影响');
  assert.deepEqual(await tabs(page), []);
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
