/** 隐藏 Electron、隔离账号和真实 Worker/SDK；仅模型替换为可核对的本地 HTTP 服务。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';
import { checkDiscarded, checkUsers, logTree, modelRequests, seedLongHistory } from './message-edit-history.mjs';
import { action, activeRow, beginEdit, capture, clipboard, copy, copyMessage, edit, editor, latest, preference,
  projectSearch, row, search, selectBubble, selectInput, selection, tabs } from './message-edit-ui.mjs';
import { afterMiddle, coldFinish, coldLast } from './message-edit-branches.mjs';
import { firstMessage, lastMessage, mac } from './shortcuts.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-message-edit-'));
const agent = join(root, 'agent');
const workspace = join(root, '改发项目');
const output = resolve(import.meta.dirname, '../../../out/message-edit');
const attachment = join(workspace, '未发附件样本.txt');
const sideFile = '不可回滚的写入.txt';
const sideContents = '改发·实际磁盘写入\n';
const title = '对话改发验收来源';
const virtualTitle = '虚拟画面编辑保留对照';
const virtualFirst = '虚拟列表第一条提问';
const common = '改发·重复正文\n  相对路径 docs/guide.md  保留空格';
const aReply = '改发·甲回复';
const oldB = '改发·乙旧回复';
const oldC = '改发·丙旧请求';
const oldCReply = '改发·丙旧回复';
const middle = '改发·乙新请求\n调整后的第二行 @notes.txt';
const bReply = '改发·乙新回复';
const queued = '未发送的排队正文';
const draft = '底部独立草稿正文';
let provider;
let requests;
let virtual;
let sourcePath;
let sideMtime;
let initial;
const report = { screenshotDirectory: 'out/message-edit', mainContexts: [], coverage: [] };

async function run(action) {
  const win = await openWindow(root, workspace, output, false, {
    initialSize: { width: 1280, height: 800 }, switches: ['--force-device-scale-factor=1'],
  });
  try {
    assert.equal(await win.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false);
    // 概览为浮层，先用正式开关收起，避免遮住右上方消息的悬停与编辑按钮。
    const overview = win.page.locator('[data-overview-toggle][aria-pressed=true]');
    if (await overview.isVisible()) await overview.click();
    const result = await action(win);
    await win.close();
    return result;
  } catch (error) { await win.failure(error); }
}

async function unchangedSideEffect() {
  const path = join(workspace, sideFile);
  assert.equal(await readFile(path, 'utf8'), sideContents);
  assert.equal((await stat(path)).mtimeMs, sideMtime, '改发不应重新执行被舍弃的写入工具');
}

async function fillOriginal(win) {
  const { page } = win;
  const welcome = page.locator('#welcomeInput');
  await selectInput(welcome, '欢迎页选区');
  await clipboard(win, ['欢迎页选区'], async () => {
    await welcome.press('ControlOrMeta+c');
    assert.ok(await win.app.evaluate(async ({ clipboard }) => await clipboard.readText() === '欢迎页选区'));
    await selectInput(welcome, '粘贴前的草稿');
    await welcome.press('ControlOrMeta+v');
    // 正式输入器经 Worker 异步脱敏解码后再通过原生插入写入撤销栈。
    await page.waitForFunction(expected => document.querySelector('#welcomeInput')?.value === expected, '欢迎页选区');
    assert.equal(await welcome.inputValue(), '欢迎页选区');
    await welcome.press('ControlOrMeta+z');
    assert.equal(await welcome.inputValue(), '粘贴前的草稿');
  });
  provider.titleQueue.push({ parts: [`<title>${title}</title>`] });
  provider.queue.push({ parts: [aReply] });
  await send(page, common, 'button');
  await requests.next('原始首轮', [common]);
  await settled(page, aReply);
  await row(page, title).waitFor();
  const [source] = await tabs(page);
  sourcePath = source.sessionPath;
  assert.equal(source.cwd, workspace);
  const workspaceFile = join(workspace, sideFile);
  provider.queue.push({ tool: 'write', args: { path: sideFile, content: sideContents } }, { parts: [oldB] });
  await send(page, common, 'button');
  await requests.next('原始同文乙轮', [common, aReply, common]);
  await requests.next('原始乙轮真实写盘后', [common, aReply, common, '工具:write', '工具结果'], [sideFile]);
  await settled(page, oldB);
  assert.equal(await readFile(workspaceFile, 'utf8'), sideContents);
  sideMtime = (await stat(workspaceFile)).mtimeMs;
  await search(page, oldB, title, { select: true });

  await preference(page, 'mode', 'followUp');
  provider.queue.push({ parts: [oldCReply], hold: true });
  await send(page, oldC, 'button');
  await requests.next('原始丙轮', [common, aReply, common, '工具:write', '工具结果', oldB, oldC], [sideFile]);
  await page.locator(`${latest} .stream-prose`).getByText(oldCReply, { exact: true }).waitFor();
  const bubble = page.locator(`${latest} .user-message`);
  await capture(win, 'running', async () => {
    await bubble.hover();
    await copy(bubble).waitFor();
    assert.equal(await page.locator('[aria-label="编辑消息"]:visible').count(), 0, '运行中仍有可见编辑入口');
  });
  await clipboard(win, [oldC], () => copyMessage(win, bubble, oldC));
  await send(page, queued, 'button');
  await page.locator('#dockQueue').getByText(queued).waitFor();
  await page.locator('#sendChatBtn[data-action=stop]').click();
  await settled(page, '已停止');
  await page.locator('#dockQueue').getByText('已暂停').waitFor();
  await page.getByRole('button', { name: '编辑待发消息', exact: true }).click();
  const pending = page.getByRole('textbox', { name: '编辑待发消息', exact: true });
  await selectInput(pending, queued + '已修改');
  await page.getByRole('button', { name: '保存修改', exact: true }).click();
  await page.locator('#dockQueue').getByText(queued + '已修改').waitFor();
  await search(page, oldC, title);
  initial = await logTree(sourcePath);
  checkUsers(initial, [common, common, oldC]);
  assert.notEqual(initial.users[0].id, initial.users[1].id);
}

async function editMiddle(win) {
  const { page } = win;
  const bubble = page.locator('.stream-turn').filter({ hasText: oldB }).locator('.user-message');
  const box = page.locator('#chatInput');
  await page.locator('#attachmentInput').setInputFiles(attachment);
  await selectInput(box, draft);
  const originalSelection = await selection(box);
  const attached = page.getByRole('button', { name: '移除 未发附件样本.txt', exact: true });
  await attached.waitFor();
  const id = await activeRow(page).getAttribute('data-session-row');
  const originalRows = await page.locator('[data-session-row]').count();
  const position = () => bubble.evaluate(el => [el.offsetWidth, el.offsetHeight]);
  const restingSize = await position();
  const fragment = '改发·重复正文';
  await selectBubble(page, bubble, fragment);
  await clipboard(win, [fragment], async () => {
    await page.keyboard.press('ControlOrMeta+c');
    assert.ok(await win.app.evaluate(async ({ clipboard }, text) => await clipboard.readText() === text, fragment));
  });
  await capture(win, 'hover', async () => {
    const before = await position();
    await bubble.hover();
    await copy(bubble).waitFor();
    await edit(bubble).waitFor();
    assert.equal(await bubble.locator('.user-message-actions').evaluate(el => getComputedStyle(el).opacity), '1');
    assert.deepEqual(await position(), before, '复制或编辑入口改变了正文布局');
  });
  assert.deepEqual(await position(), restingSize);
  report.copy = await clipboard(win, [common], () => copyMessage(win, bubble, common)) ?? 'protected';

  await page.mouse.move(8, 8);
  await copy(bubble).focus();
  await page.keyboard.press('Tab');
  await bubble.locator('[aria-label="编辑消息"]:focus').waitFor();
  assert.equal(await bubble.locator('.user-message-actions').evaluate(el => getComputedStyle(el).opacity), '1');
  await page.keyboard.press('Enter');
  const field = editor(page);
  await field.waitFor();
  assert.equal(await field.inputValue(), common);
  const shortHeight = (await field.boundingBox()).height;
  await field.fill(Array.from({ length: 70 }, (_, i) => `第 ${i + 1} 行长正文`).join('\n'));
  await page.waitForFunction(({ label, initialHeight }) => {
    const el = document.querySelector(`textarea[aria-label="${label}"]`);
    return el.clientHeight > initialHeight && el.scrollHeight > el.clientHeight && el.clientHeight < innerHeight;
  }, { label: '编辑已发送的消息', initialHeight: shortHeight });
  await field.press('Escape');
  await field.waitFor({ state: 'detached' });
  await bubble.locator('[aria-label="编辑消息"]:focus').waitFor();
  await beginEdit(bubble);
  await field.fill('   \n  ');
  assert.equal(await action(bubble, '发送').isDisabled(), true);
  await action(bubble, '取消').click();
  await field.waitFor({ state: 'detached' });
  assert.equal((await logTree(sourcePath)).raw, initial.raw, '取消编辑写入了会话日志');

  await preference(page, 'sendKey', 'ctrl_enter');
  await beginEdit(bubble);
  await selectInput(field, middle);
  await page.locator('#newChatBtn').click();
  await page.locator('#welcomeInput').fill('另一会话的未提交文本');
  await row(page, title).click();
  await field.waitFor();
  assert.equal(await field.inputValue(), middle);
  assert.equal(await box.inputValue(), draft);
  assert.deepEqual(await selection(box), originalSelection);
  await attached.waitFor();
  await capture(win, 'editing', async () => {
    const form = page.locator('.user-message-editor');
    await form.scrollIntoViewIfNeeded();
    await action(form, '发送').click({ trial: true });
  });

  const before = provider.calls.length;
  await field.press(lastMessage);
  await field.press('Enter');
  await field.press('Shift+Enter');
  assert.equal(await field.inputValue(), middle + '\n\n', '组合发送模式下 Enter 和 Shift+Enter 应插入换行');
  await field.fill(middle);
  // 组字事件携带宿主实际会报告的发送组合键，不触碰应用存储。
  await field.dispatchEvent('compositionstart', { data: '中' });
  await field.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', ctrlKey: !mac, metaKey: mac,
    isComposing: true, bubbles: true, cancelable: true });
  await field.dispatchEvent('compositionend', { data: '中' });
  assert.equal(await field.inputValue(), middle);
  assert.equal(provider.calls.length, before);
  assert.equal((await logTree(sourcePath)).raw, initial.raw, '提交前已改变活动历史');
  const replyGate = Promise.withResolvers();
  provider.queue.push({ parts: [bReply], waitFor: replyGate.promise });
  try {
    await field.focus();
    const modifier = mac ? 'Meta' : 'Control';
    await page.keyboard.down(modifier);
    try {
      await page.keyboard.down('Enter');
      await page.keyboard.down('Enter');
      await page.keyboard.up('Enter');
    } finally { await page.keyboard.up(modifier); }
    await requests.next('编辑同文的第二轮', [common, aReply, middle]);
    // 模型尚未返回任何文字；必须已凭真实用户条目回执切换画面。
    await editor(page).waitFor({ state: 'detached' });
    assert.deepEqual(await page.locator('.stream-user').allTextContents(), [common, middle]);
    checkUsers(await logTree(sourcePath), [common, middle]);
  } finally { replyGate.resolve(); }
  await settled(page, bReply);
  assert.equal(await page.locator('.stream-turn').count(), 2);
  assert.equal(await page.locator('.stream-user').filter({ hasText: '重复正文' }).count(), 1);
  assert.equal(await activeRow(page).getAttribute('data-session-row'), id);
  assert.equal(await page.locator('[data-session-row]').count(), originalRows);
  assert.equal((await tabs(page))[0].sessionPath, sourcePath);
  assert.equal(await box.inputValue(), draft);
  assert.deepEqual(await selection(box), originalSelection);
  await attached.waitFor();
  await page.locator('#dockQueue').getByText('已暂停').waitFor();
  await page.locator('#dockQueue').getByText(queued + '已修改').waitFor();
  const tree = await logTree(sourcePath);
  checkUsers(tree, [common, middle]);
  assert.equal(tree.users[0].id, initial.users[0].id);
  checkDiscarded(tree, initial.active.slice(initial.active.indexOf(initial.users[1])));
  await unchangedSideEffect();
  await capture(win, 'edited', () => page.locator(`${latest} .stream-prose`).scrollIntoViewIfNeeded());
  await search(page, bReply, title);
  await search(page, oldB);
  await search(page, oldC);
  await search(page, title, title);
  await projectSearch(page, '改发项目');
  await page.locator('#newChatBtn').click();
  assert.equal(await page.locator('#welcomeInput').inputValue(), '另一会话的未提交文本');
  await row(page, title).click();
  await page.getByRole('button', { name: '撤回待发消息', exact: true }).click();
  await attached.click();
  await box.fill('');
  await preference(page, 'sendKey', 'enter');
}

async function checkVirtual(win) {
  const { page } = win;
  const scroll = page.locator('.stream-scroll');
  await search(page, virtualTitle, virtualTitle, { open: true });
  await page.locator(`${latest} .stream-prose`).getByText('虚拟列表回复 23', { exact: true }).waitFor();
  await scroll.press(firstMessage);
  const firstRow = page.locator('.desktop-stream-item[data-index="0"]');
  const bubble = firstRow.locator('.user-message');
  await bubble.getByText(virtualFirst, { exact: true }).waitFor();
  await beginEdit(bubble);
  const field = editor(page);
  const input = '卸载后仍在原位的独立草稿';
  await selectInput(field, input);
  await field.press(lastMessage);
  assert.deepEqual((await selection(field)).slice(0, 2), [input.length, input.length], '编辑焦点下组合键应移动文本光标');
  await scroll.press('ControlOrMeta+End');
  await firstRow.waitFor({ state: 'detached' });
  await scroll.press('ControlOrMeta+Home');
  await field.waitFor();
  assert.equal(await field.inputValue(), input);
  await field.press('Escape');
  assert.equal(await readFile(virtual.path, 'utf8'), virtual.raw);
  assert.deepEqual(await tabs(page), []);
}

try {
  await Promise.all([workspace, agent, join(root, 'natives'), output].map(path => mkdir(path, { recursive: true })));
  await rm(join(output, 'result.json'), { force: true });
  await writeFile(attachment, '附件绝不能成为改发请求的一部分');
  await writeFile(join(workspace, 'notes.txt'), '改发时不要自动读取磁盘上的文件');
  virtual = await seedLongHistory(agent, workspace, virtualTitle, virtualFirst);
  provider = await offlineProvider(agent);
  requests = modelRequests(provider, [draft, queued, '未发附件样本.txt', '附件绝不能成为改发请求的一部分', '改发时不要自动读取磁盘上的文件']);
  await run(async win => {
    await checkVirtual(win);
    await win.page.locator('#newChatBtn').click();
    await fillOriginal(win);
    await editMiddle(win);
  });
  const context = { provider, requests, title, sourcePath, common, aReply, middle, bReply, oldB, oldC, sideFile, sideContents,
    unchangedSideEffect, report };
  const paths = await run(win => afterMiddle(win, context));
  await run(win => coldLast(win, context, paths));
  await run(win => coldFinish(win, context));
  requests.done();
  report.mainContexts = requests.checked;
  await unchangedSideEffect();
  await rm(join(output, 'failure.png'), { force: true });
  await writeFile(join(output, 'result.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(`消息改发验收通过：${requests.checked.length} 个模型请求；证据：${output}`);
} finally {
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
