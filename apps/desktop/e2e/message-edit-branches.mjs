/** 使用真实模型回合投递插话，并在不同 Electron 进程检查改发及独立分支的冷读。 */
import assert from 'node:assert/strict';
import { send, settled } from './desktop.mjs';
import { checkDiscarded, checkUsers, logTree } from './message-edit-history.mjs';
import { action, activeRow, beginEdit, capture, clipboard, copyMessage, denyClipboard, editor, followsReply, latest,
  preference, search, selectInput, tabs } from './message-edit-ui.mjs';

const main = '改发·同轮主请求';
const preSteer = '改发·插话前可保留的回复';
const steer = '改发·实际已送达的插话\n  对照路径 src/queue.ts';
// SDK 只在请求模型时为插话添加优先级提示；日志与可复制的原文不包含该提示。
const modelSteer = `<system-notice>
User interjection during work: priority; supersedes conflicting prior instructions. Re-read; ensure current work reflects user intent.
</system-notice>
${steer}`;
const oldTail = '改发·插话尾部待舍弃回复';
const newSteer = '改发·修改后的插话';
const replyToSteer = '改发·新插话答复';
const last = '改发·再次编辑末轮';
const lastReply = '改发·末轮改发的新答复';
const first = '改发·替换原第一条';
const firstReply = '改发·首轮重来答复';
const continueText = '改发·冷开后继续追问\n  仅复制正文 docs/guide.md';
const continueReply = '改发·冷开续答';
const forkText = '改发·从保留的半轮分支追问';
const forkReply = '改发·半轮独立分支答复';
const draftForkText = '改发·独立分支首发同时编辑继承消息';
const draftForkReply = '改发·先编辑再物化分支答复';
const removedChoice = '舍弃问答选择值';
const retainedLabel = '保留的中文问答';
const removedLabel = '被舍弃的中文问答';
const forkTitle = '保留半轮的独立分支';
const draftForkTitle = '首发改动不触及来源';

function ask(value, label) {
  return { tool: 'ask', args: { html: `<form><fieldset><legend>请选择历史位置</legend><label><input type="radio" name="probe" value="${value}">${label}</label><label><input type="radio" name="probe" value="另有安排">另有安排</label></fieldset></form>` } };
}

function completePrefix(context) {
  return [context.common, context.aReply, context.middle, context.bReply, main, '工具:read', '工具结果', '工具:ask', '工具结果', `${preSteer}。`];
}

async function submitEdit(page, bubble, value) {
  await beginEdit(bubble);
  await editor(page).fill(value);
  const editing = page.locator('.user-message').filter({ has: editor(page) });
  await action(editing, '发送').click();
}

async function rename(page, title) {
  const selected = activeRow(page);
  await selected.hover();
  await selected.locator('[data-session-more]').click();
  await page.locator('[data-act=rename]').click();
  const name = page.getByRole('textbox', { name: '重命名会话', exact: true });
  await name.waitFor();
  assert.ok(await name.evaluate(el => el.selectionStart === 0 && el.selectionEnd === el.value.length));
  await selectInput(name, title);
  await name.press('Enter');
  await selected.getByText(title, { exact: true }).waitFor();
}

async function answer(page, label, checkInput = false) {
  const qa = page.locator('.qa-card[data-prompt=ask]');
  await qa.waitFor();
  assert.equal(await page.locator('[aria-label="编辑消息"]:visible').count(), 0);
  if (checkInput) {
    const other = qa.locator('.qa-write textarea');
    await other.click();
    await selectInput(other, label);
  } else {
    await qa.locator('[data-pick]').filter({ hasText: label }).click();
  }
  await qa.locator('.qa-commit').click();
}

async function verifyPartial(page, sideContents) {
  const turn = page.locator('.stream-turn').filter({ hasText: preSteer });
  await turn.locator('.stream-answers dd').getByText(retainedLabel, { exact: true }).waitFor();
  assert.equal(await page.locator('.stream-answers dd').getByText(removedLabel, { exact: true }).count(), 0);
  assert.equal(await page.locator('.stream-steer').count(), 0);
  await turn.locator('.stream-duration[aria-expanded=false]').click();
  const read = turn.locator('[data-tool=read] button:is(.tool-read, .tool-file)');
  if (!await read.isVisible()) await turn.locator('.mixed-title[aria-expanded=false]').click();
  await read.click();
  await page.locator('.pv-panel').getByText(sideContents.trim(), { exact: false }).first().waitFor();
  await page.getByRole('button', { name: '收起右侧抽屉', exact: true }).click();
  await page.locator('[data-stream-preview-pane]').waitFor({ state: 'detached' });
  assert.ok(await read.evaluate(el => el === document.activeElement), '改发前缀的读取行应恢复焦点');
  return turn;
}

/** 冷开中间改发，在保留的工具和问答后投递插话，再真正改发这条插话。 */
export async function afterMiddle(win, context) {
  const { page, shot } = win;
  const { provider, requests, title, sourcePath, common, aReply, middle, bReply, oldB, oldC, sideFile, sideContents } = context;
  await search(page, bReply, title, { open: true });
  await settled(page, bReply);
  assert.deepEqual(await page.locator('.stream-user').allTextContents(), [common, middle]);
  assert.deepEqual(await tabs(page), []);
  await search(page, oldB);
  await search(page, oldC);
  await preference(page, 'mode', 'steer');
  const trigger = Promise.withResolvers();
  const release = Promise.withResolvers();
  const freeAnswer = { tool: 'ask', args: { html: '<form><label>填写保留内容<textarea name="probe" required></textarea></label></form>' } };
  provider.queue.push({ tool: 'read', args: { path: sideFile } }, freeAnswer,
    { parts: [preSteer, trigger.promise, release.promise] }, ask(removedChoice, removedLabel), { parts: [oldTail] });
  const base = [common, aReply, middle, bReply, main];
  const afterRead = [...base, '工具:read', '工具结果'];
  const prefix = completePrefix(context);
  const priorReceipts = [sideContents.trim(), retainedLabel];
  try {
    await send(page, main, 'button');
    await requests.next('冷开中间改发后继续', base);
    await requests.next('保留工具执行后请求', afterRead, priorReceipts.slice(0, 1));
    await answer(page, retainedLabel, true);
    await requests.next('保留问答完成后请求', prefix.slice(0, -1), priorReceipts);
    await page.locator(`${latest} .stream-prose`).getByText(preSteer, { exact: true }).waitFor();
    await send(page, steer, 'button');
    trigger.resolve('。');
    // 增量帧触发投递，模型流结束后 SDK 才把已接收的插话发成用户消息。
    await page.locator('#dockQueue').waitFor({ state: 'hidden' });
    await page.locator('.dk-steer-status').filter({ hasText: '等待本轮接收' }).waitFor();
    release.resolve('');
    await page.locator(`${latest} .stream-steer-receipt`).filter({ hasText: '插话已送达' }).waitFor();
    await page.locator('.dk-steer-status').waitFor({ state: 'hidden' });
    await page.locator(`${latest} .stream-steer`).filter({ hasText: '实际已送达的插话' }).waitFor();
    await requests.next('真实插话到达同轮模型', [...prefix, modelSteer], priorReceipts);
    await answer(page, removedLabel);
    await requests.next('旧插话尾部问答后请求', [...prefix, modelSteer, '工具:ask', '工具结果'], [...priorReceipts, removedChoice]);
    await settled(page, oldTail);
  } finally {
    trigger.resolve('。');
    release.resolve('');
  }
  const steerBubble = page.locator(`${latest} .user-message`).filter({ hasText: '实际已送达的插话' });
  await clipboard(win, [steer], () => copyMessage(win, steerBubble, steer));
  await search(page, oldTail, title);
  const initial = await logTree(sourcePath);
  checkUsers(initial, [common, middle, main, steer]);
  provider.queue.push({ parts: [replyToSteer] });
  await submitEdit(page, steerBubble, newSteer);
  await requests.next('改发实际已送达的插话', [...prefix, newSteer], priorReceipts);
  await settled(page, replyToSteer);
  const afterSteer = await logTree(sourcePath);
  checkUsers(afterSteer, [common, middle, main, newSteer]);
  checkDiscarded(afterSteer, initial.active.slice(initial.active.indexOf(initial.users.at(-1))));
  for (const entry of initial.users.slice(0, -1)) assert.ok(afterSteer.visited.has(entry.id));
  assert.equal((await tabs(page))[0].sessionPath, sourcePath);
  await search(page, oldTail);
  await search(page, removedLabel);
  const retained = await verifyPartial(page, sideContents);
  await shot('retained-tool-and-question');

  // 从截出的半轮分支，不能按共用轮首误取旧整轮的结算。
  await retained.locator('[data-action=fork]').click();
  await page.locator('.stream-parent').waitFor();
  assert.equal((await tabs(page)).length, 1);
  await rename(page, forkTitle);
  provider.queue.push({ parts: [forkReply] });
  await send(page, forkText, 'button');
  await requests.next('从保留半轮另建会话', [...prefix, forkText], priorReceipts);
  await settled(page, forkReply);
  const forkPath = (await tabs(page)).find(t => t.sessionPath !== sourcePath)?.sessionPath;
  assert.ok(forkPath);
  checkUsers(await logTree(forkPath), [common, middle, main, forkText]);
  assert.equal((await logTree(sourcePath)).raw, afterSteer.raw);
  await shot('independent-partial-fork');

  // 尚未物化的分支上编辑继承的首个请求，首发只写新文件。
  await page.locator('.stream-parent').click();
  await settled(page, replyToSteer);
  await retained.locator('[data-action=fork]').click();
  await page.locator('.stream-parent').waitFor();
  assert.equal((await tabs(page)).length, 2);
  await rename(page, draftForkTitle);
  const forkBubble = page.locator('.user-message').filter({ hasText: main });
  provider.queue.push({ parts: [draftForkReply] });
  await submitEdit(page, forkBubble, draftForkText);
  await requests.next('独立分支首发即编辑继承请求', [common, aReply, middle, bReply, draftForkText]);
  await settled(page, draftForkReply);
  const draftForkPath = (await tabs(page)).find(t => ![sourcePath, forkPath].includes(t.sessionPath))?.sessionPath;
  assert.ok(draftForkPath);
  checkUsers(await logTree(draftForkPath), [common, middle, draftForkText]);
  assert.equal((await logTree(sourcePath)).raw, afterSteer.raw);
  await page.locator('.stream-parent').click();
  await settled(page, replyToSteer);

  const finalBubble = page.locator(`${latest} .user-message`);
  const lastId = await activeRow(page).getAttribute('data-session-row');
  const beforeCount = await page.locator('.stream-turn').count();
  provider.queue.push({ parts: [lastReply] });
  await beginEdit(finalBubble);
  await editor(page).fill(last);
  await editor(page).press('Enter');
  await requests.next('以 Enter 改发末轮', [...prefix, last], priorReceipts);
  await settled(page, lastReply);
  await followsReply(page, lastReply);
  assert.equal(await page.locator('.stream-turn').count(), beforeCount);
  assert.equal(await activeRow(page).getAttribute('data-session-row'), lastId);
  const afterLast = await logTree(sourcePath);
  checkUsers(afterLast, [common, middle, main, last]);
  checkDiscarded(afterLast, afterSteer.active.slice(afterSteer.active.indexOf(afterSteer.users.at(-1))));
  await search(page, replyToSteer);
  await search(page, lastReply, title);
  await context.unchangedSideEffect();
  return { forkPath, draftForkPath };
}

/** 冷读末轮与半轮工具快照，接着用首轮编辑去除整个前缀。 */
export async function coldLast(win, context, { forkPath, draftForkPath }) {
  const { page, shot } = win;
  const { provider, requests, title, sourcePath, common, middle, sideContents } = context;
  await search(page, lastReply, title, { open: true });
  await settled(page, lastReply);
  assert.deepEqual(await page.locator('.stream-user').allTextContents(), [common, middle, main, last]);
  await verifyPartial(page, sideContents);
  assert.deepEqual(await tabs(page), []);
  await shot('cold-partial-tool-history');
  await search(page, forkReply, forkTitle, { open: true });
  await settled(page, forkReply);
  await search(page, draftForkReply, draftForkTitle, { open: true });
  await settled(page, draftForkReply);
  assert.deepEqual(await tabs(page), []);
  const forkBefore = await logTree(forkPath);
  const draftForkBefore = await logTree(draftForkPath);
  await search(page, lastReply, title, { open: true });
  const initial = await logTree(sourcePath);
  const firstBubble = page.locator('.user-message').filter({ hasText: '重复正文' });
  provider.queue.push({ parts: [firstReply] });
  await submitEdit(page, firstBubble, first);
  await requests.next('冷会话编辑第一轮', [first]);
  await settled(page, firstReply);
  assert.deepEqual(await page.locator('.stream-user').allTextContents(), [first]);
  assert.equal((await tabs(page))[0].sessionPath, sourcePath);
  const tree = await logTree(sourcePath);
  checkUsers(tree, [first]);
  checkDiscarded(tree, initial.active.slice(initial.active.indexOf(initial.users[0])));
  assert.equal((await logTree(forkPath)).raw, forkBefore.raw);
  assert.equal((await logTree(draftForkPath)).raw, draftForkBefore.raw);
  await search(page, lastReply);
  await search(page, firstReply, title);
}

/** 新进程冷开、逐字复制回退和接续首次改发后的实际模型路径。 */
export async function coldFinish(win, context) {
  const { page, shot } = win;
  const { provider, requests, title, sourcePath, oldB, oldC, report } = context;
  await search(page, oldB);
  await search(page, oldC);
  await search(page, lastReply);
  await search(page, firstReply, title, { open: true });
  await settled(page, firstReply);
  assert.deepEqual(await page.locator('.stream-user').allTextContents(), [first]);
  assert.deepEqual(await tabs(page), []);
  await capture(win, 'cold-reopen', () => page.locator(`${latest} .user-message`).scrollIntoViewIfNeeded());
  provider.queue.push({ parts: [continueReply] });
  await send(page, continueText, 'button');
  await requests.next('冷开首轮改发后继续', [first, firstReply, continueText]);
  await settled(page, continueReply);
  assert.equal((await tabs(page))[0].sessionPath, sourcePath);
  checkUsers(await logTree(sourcePath), [first, continueText]);
  await shot('continued-after-cold');

  await denyClipboard(win.app);
  const bubble = page.locator(`${latest} .user-message`);
  report.deniedClipboard = await copyMessage(win, bubble, continueText, 'manual-copy-fallback');
  report.coverage = ['真实工具和问答的半轮快照', '同轮实际插话及改发', '重复正文精确定位', '首中尾改发', '独立分支及分支首发编辑',
    '无内核冷读与检索', '磁盘副作用不撤销也不重放', '虚拟卸载与会话切换后的编辑稿', '暂停队列与底部草稿附件',
    '键盘操作、原生选区及剪贴板拒绝回退'];
}
