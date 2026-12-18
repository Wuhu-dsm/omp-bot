/** 离屏验收：真实待发队列、发送前拒绝、历史改发、冷读及原件权限。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openWindow, send, settled } from './desktop.mjs';
import { beginEdit, editor, preference, row } from './message-edit-ui.mjs';
import { offlineProvider } from './provider.mjs';
import { inputImageOrder } from './s2-input-wire.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-inline-history-'));
const workspace = join(root, 'workspace');
const agent = join(root, 'agent');
const output = resolve(import.meta.dirname, '../../../out/inline-image-history');
const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==';
const bitmap = `<img src="data:image/png;base64,${image}">`;
const title = '图文位置回放验收';
const bubbleFor = (page, text) => page.locator('.user-message').filter({ hasText: text });
const inline = '[data-sent-image-anchor]';
const queued = '[data-queue-image-anchor]';
let win;
let stub;
let gate;

async function paste(page, html) {
  await page.locator('#chatInput').evaluate((node, html) => {
    const clipboard = new DataTransfer();
    clipboard.setData('text/html', html);
    node.focus();
    node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }));
  }, html);
}

function authored(call, marker) {
  const entry = call.messages.findLast(message => message.role === 'user' && JSON.stringify(message.content).includes(marker));
  assert.ok(entry, '未捕获对应用户消息');
  return inputImageOrder(entry);
}

async function order(bubble, prefix, suffix) {
  const chip = bubble.locator(inline);
  await chip.waitFor();
  await chip.scrollIntoViewIfNeeded();
  const visible = await bubble.locator('.stream-user').textContent();
  assert.ok(visible.startsWith(prefix) && visible.endsWith(suffix), '用户气泡中的图片没有保留在相邻文字之间');
  assert.equal(await chip.count(), 1);
}

async function closeOverview(page) {
  const trigger = page.locator('[data-overview-toggle]');
  if (await trigger.getAttribute('aria-pressed') === 'true') await trigger.click();
}


try {
  await Promise.all([agent, workspace, output].map(path => mkdir(path, { recursive: true })));
  stub = await offlineProvider(agent);
  const modelPath = join(agent, 'models.yml');
  const models = JSON.parse(await readFile(modelPath, 'utf8'));
  models.providers.localtest.models[0].input = ['text', 'image'];
  await writeFile(modelPath, JSON.stringify(models));
  const video = join(workspace, '蓝色演示.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=12:d=1',
    '-c:v', 'mpeg4', video], { windowsHide: true, timeout: 10000 });

  stub.titleQueue.push({ parts: [`<title>${title}</title>`] });
  win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  let { page } = win;
  await preference(page, 'mode', 'followUp');
  gate = Promise.withResolvers();
  stub.queue.push({ waitFor: gate.promise, parts: ['首轮结束。'] });
  await send(page, '保持首轮直到待发完成。', 'button');
  const input = page.locator('#chatInput');
  const sendButton = page.locator('#sendChatBtn');
  await input.waitFor();
  const waitingForHttp = Date.now() + 10_000;
  while (stub.calls.length < 1 && Date.now() < waitingForHttp) await delay(20);
  assert.equal(stub.calls.length, 1, '首轮实际请求尚未到达回环端点');
  await paste(page, `待发甲🙂${bitmap}待发乙`);
  await page.locator('[data-input-image-anchor="1"]').waitFor();
  await page.locator('#attachmentInput').setInputFiles(video);
  await page.locator('[data-input-asset="video"]').waitFor();
  await page.locator('#sendChatBtn[data-action="followUp"]').click();
  const dock = page.locator('#dockQueue');
  await dock.locator(queued).waitFor();
  await dock.getByRole('button', { name: '编辑待发消息', exact: true }).click();
  const queueEditor = dock.getByRole('textbox', { name: '编辑待发消息', exact: true });
  await queueEditor.press('Home');
  await page.keyboard.insertText('已改');
  await dock.getByRole('button', { name: '保存修改', exact: true }).click();
  await dock.locator(queued).waitFor();
  assert.equal(stub.calls.length, 1);
  await win.shot('01-queue-image');
  await sendButton.and(page.locator('[data-action="stop"]')).click();
  await settled(page, '已停止');
  await dock.getByText('已暂停', { exact: true }).waitFor();
  gate.resolve();
  stub.queue.push({ parts: ['恢复队列后已处理媒体。'] });
  await dock.locator('[data-queue="resume"]').click();
  await settled(page, '恢复队列后已处理媒体。');
  const original = authored(stub.calls.at(-1), '已改待发甲');
  assert.equal(original.positions[0], '已改待发甲🙂');
  assert.match(original.positions[2], /^待发乙\n\n<VID id="\d+"/u);
  assert.equal(original.pixels.length, 2, '模型需同时收到图片和独立的视频预览');
  await closeOverview(page);
  await order(bubbleFor(page, '已改待发甲'), '已改待发甲🙂', '待发乙');
  await win.shot('02-sent-images');

  const failing = join(workspace, '待替换.png');
  const replacement = join(workspace, '替换内容.png');
  await writeFile(failing, Buffer.from(image, 'base64'));
  await writeFile(replacement, Buffer.from(image, 'base64'));
  await paste(page, `恢复甲${bitmap}恢复乙`);
  await page.locator('[data-input-image-anchor="1"]').waitFor();
  await page.locator('#attachmentInput').setInputFiles(failing);
  await page.locator('[data-asset-name="待替换.png"]').waitFor();
  await rename(failing, join(workspace, '旧原件.png'));
  await rename(replacement, failing);
  const beforeFailure = stub.calls.length;
  await sendButton.click();
  const failed = page.locator('.stream-turn').filter({ has: page.locator('.stream-error').filter({ hasText: /重新选择/ }) });
  await failed.waitFor();
  await failed.locator('[data-input-pending]').waitFor({ state: 'detached' });
  await page.locator('[data-input-image-anchor="1"]').waitFor();
  assert.match(await input.inputValue(), /^恢复甲.*恢复乙$/u);
  assert.equal(stub.calls.length, beforeFailure, '失效附件不能到达模型');
  await page.getByRole('button', { name: '移除 待替换.png', exact: true }).press('Enter');
  stub.queue.push({ parts: ['仅重新发送仍有效的图片。'] });
  await sendButton.click();
  await settled(page, '仅重新发送仍有效的图片。');
  const retried = authored(stub.calls.at(-1), '恢复甲');
  assert.equal(retried.pixels.length, 1);
  await order(bubbleFor(page, '恢复甲').last(), '恢复甲', '恢复乙');
  await paste(page, bitmap);
  await page.locator('[data-input-image-anchor="1"]').waitFor();
  stub.queue.push({ parts: ['纯图片已收到。'] });
  await sendButton.click();
  await settled(page, '纯图片已收到。');
  await page.locator('.stream-turn[data-latest] .stream-user [data-sent-image-anchor="1"]').waitFor();
  const beforeCold = stub.calls.length;
  await win.close();

  win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  ({ page } = win);
  await row(page, title).click();
  await closeOverview(page);
  const cold = bubbleFor(page, '已改待发甲');
  await page.locator('.stream-turn[data-latest] .stream-user [data-sent-image-anchor="1"]').waitFor();
  await order(bubbleFor(page, '恢复甲'), '恢复甲', '恢复乙');
  if (await page.locator('html').getAttribute('data-theme') !== 'light') await page.locator('#themeToggleBtn').click();
  await order(cold, '已改待发甲🙂', '待发乙');
  const thumb = page.locator('.stream-turn').filter({ has: cold }).locator('[data-input-image-ref="1"]');
  await thumb.locator('img').waitFor();
  await win.shot('03-cold-images-light');
  await thumb.click();
  const preview = page.getByRole('dialog').filter({ hasText: '已发送图片预览' });
  await preview.locator('img').waitFor();
  await preview.getByRole('button', { name: '关闭预览', exact: true }).click();
  await preview.waitFor({ state: 'detached' });
  assert.equal(win.pids.size, 0);
  assert.equal(stub.calls.length, beforeCold);

  await beginEdit(cold);
  const field = editor(page);
  await page.locator('.user-message[data-editing] [data-input-image-anchor="1"]').waitFor();
  await field.press('Home');
  await page.keyboard.insertText('历史');
  await win.shot('04-edit-original-image');
  stub.queue.push({ parts: ['历史改发后保持媒体。'] });
  await field.press('Enter');
  await settled(page, '历史改发后保持媒体。');
  const edited = authored(stub.calls.at(-1), '历史已改待发甲');
  assert.equal(edited.positions[0], '历史已改待发甲🙂');
  assert.match(edited.positions[2], /^待发乙\n\n<VID id="\d+"/u);
  assert.deepEqual(edited.pixels, original.pixels);
  await order(bubbleFor(page, '历史已改待发甲'), '历史已改待发甲🙂', '待发乙');
  assert.equal(await bubbleFor(page, '恢复甲').count(), 0, '改发后的活动父链不可混入后继输入');
  await win.close();
  console.log(JSON.stringify({ restoredQueue: 1, failedAssetRequests: 0, coldWorkers: 0, authorizedEdit: 1, positionedImages: 1, videoPreviews: 1 }));
} catch (error) {
  if (!win) throw error;
  await win.failure(error);
} finally {
  gate?.resolve();
  stub?.close();
  await rm(root, { recursive: true, force: true }).catch(error => {
    if (process.platform !== 'win32' || error.code !== 'EBUSY') throw error;
    console.warn('隔离测试目录仍被系统进程占用');
  });
}
if (process.platform === 'win32') process.exit(0);
