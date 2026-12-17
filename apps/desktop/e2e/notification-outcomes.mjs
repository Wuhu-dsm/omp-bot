/** 只向本次夹具登记的真实内核注入断连，检查待答与写保护不会被通知点击消耗。 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { send, settled } from './desktop.mjs';
import { complete } from './notification-driver.mjs';
import { firstMessage, lastMessage } from './shortcuts.mjs';

/** 实际提交问卷与审批，停止时保留未答回显而不派发终态。 */
export async function requests({ page, provider, shot, row, marked, current, click, expectNotices, emit }, request, workspace) {
  const { queue, calls } = provider;
  const before = calls.length;
  await page.locator('#searchBtn').click();
  await page.locator('.search-input').waitFor();
  await click(request, 2);
  await page.locator('.search-input').waitFor({ state: 'hidden' });
  await page.locator('.qa-card[data-prompt=ask]').waitFor();
  assert.equal(calls.length, before);
  await marked(2, false);
  await page.mouse.move(670, 370);
  await shot('request');
  await page.locator('.qa-card [data-pick]').first().click();
  await page.locator('.qa-commit').click();
  await settled(page, '已确认复查范围');
  assert.match(JSON.stringify(calls.at(-1).messages.findLast(m => m.role === 'tool').content), /scope.*all/s);
  await expectNotices('前台提交问卷后完成');

  await page.locator('#permissionTrigger').click();
  await page.locator('[data-choice=always-ask-cached]').click();
  const gate = Promise.withResolvers();
  queue.push({ tool: 'write', args: { path: 'second.txt', content: '核对完毕\n' }, waitFor: gate.promise },
    { parts: ['已记录核对结果。'] });
  await send(page, '请记录本次核对情况');
  await page.locator('#sendChatBtn[data-action=stop]').waitFor();
  await row(3).click();
  gate.resolve();
  const approval = await expectNotices('后台写入审批', '有请求等待处理');
  await marked(2, false);
  await click(approval, 2);
  await page.locator('.qa-card[data-prompt=approval]').waitFor();
  const file = join(workspace, 'second.txt');
  assert.equal(await readFile(file, 'utf8'), '未写入');
  await page.locator('.qa-commit').click();
  await settled(page, '已记录核对结果');
  assert.equal((await readFile(file, 'utf8')).trim(), '核对完毕');
  await expectNotices('前台批准后完成');

  // 切回时保留上翻位置，不因看到主流底部提前撤回待答通知。
  const stopGate = Promise.withResolvers();
  queue.push({ tool: 'write', args: { path: 'second.txt', content: '不应写入' }, waitFor: stopGate.promise });
  await send(page, '再次确认后修改记录');
  await page.locator('#sendChatBtn[data-action=stop]').waitFor();
  await page.locator('.stream-scroll').press(firstMessage);
  await page.locator('.stream-bottom').waitFor();
  await row(3).click();
  stopGate.resolve();
  const stopped = await expectNotices('新一批待办', '有请求等待处理');
  await row(2).click();
  await page.locator('.qa-card[data-prompt=approval]').waitFor();
  await page.locator('.stream-bottom').waitFor();
  await page.locator('#sendChatBtn[data-action=stop]').click();
  await page.locator('#sendChatBtn[data-action=send]').waitFor();
  await marked(2, false);
  await expectNotices('上翻时主动停止');
  await page.locator('.stream-scroll').press(lastMessage);
  await settled(page, '已停止');
  assert.equal((await readFile(file, 'utf8')).trim(), '核对完毕');
  await row(3).click();
  await emit(stopped, 'click');
  await current(3);
}

/** 关闭、失败和隐藏只使原生实例失效；新结果仍能正常派发。 */
export async function failures({ page, provider, row, menu, current, marked, expectNotices, emit, gated }) {
  const error = Promise.withResolvers();
  provider.queue.push({ tool: 'read', args: { path: 'probe.txt' }, waitFor: error.promise }, { error: '离线接口拒绝请求' });
  await send(page, '检查本周清单中的进度');
  await page.locator('#sendChatBtn[data-action=stop]').waitFor();
  await row(2).click();
  error.resolve();
  const failed = await expectNotices('整轮最终失败', '本轮回复失败');
  await emit(failed, 'failed');
  await emit(failed, 'click');
  await current(2);
  await marked(3);
  await row(3).click();
  await settled(page, '模型请求失败');
  await marked(3, false);
  for (const hide of [false, true]) {
    const finish = await gated('再次核对验收进度', '进度核对完成。');
    await row(2).click();
    finish();
    const index = await expectNotices(hide ? '隐藏前完成' : '用户关闭前完成', complete);
    await marked(3);
    if (hide) {
      await menu(3, 'hide');
      await row(3).waitFor({ state: 'detached' });
    } else await emit(index, 'close', 'userCanceled');
    await emit(index, 'click');
    await current(2);
    if (hide) assert.equal(await row(3).count(), 0);
    else {
      await marked(3);
      await row(3).click();
      await settled(page, '进度核对完成');
      await marked(3, false);
    }
  }
}

/** 对照运行中已受理和空闲两种断连，重连后不得自动再调用模型。 */
export async function disconnections({ page, provider, pids, row, marked, expectNotices, click }) {
  const id = await row(2).getAttribute('data-session-row');
  const tabs = () => page.evaluate(() => window.ompDesktop.host.listTabs());
  const kill = async streaming => {
    const tab = (await tabs()).find(t => t.tabId === id);
    assert.ok(tab && pids.has(tab.pid) && tab.pid > 0);
    assert.equal(tab.isStreaming, streaming);
    process.kill(tab.pid, 'SIGKILL');
    return tab.pid;
  };
  provider.queue.push({ parts: ['正在等待复查回执。'], hold: true });
  await send(page, '重新核对工作区');
  await page.locator('.stream-turn[data-latest] .stream-prose').filter({ hasText: '等待复查回执' }).waitFor();
  const before = provider.calls.length;
  await page.locator('#newChatBtn').click();
  const running = await kill(true);
  const review = await expectNotices('运行中已受理断连', '连接中断，请核对操作结果');
  await row(2).locator('.status-lamp.attention').waitFor();
  await marked(2, false);
  await click(review, 2);
  const check = page.locator('.dk-check input');
  await check.waitFor();
  assert.ok(!await check.isChecked());
  assert.ok(await page.locator('#dockRequest .dk-primary').isDisabled());
  await page.locator('#chatInput').fill('未确认前不能发送');
  assert.ok(await page.locator('#sendChatBtn').isDisabled());
  assert.equal(provider.calls.length, before);
  await check.check();
  await page.locator('#dockRequest .dk-primary').click();
  await page.locator('#dockRequest').waitFor({ state: 'hidden' });
  await page.locator('#newChatBtn').click();
  assert.notEqual(await kill(false), running);
  await row(2).locator('.status-lamp[title=内核已断连]').waitFor();
  await marked(2, false);
  await expectNotices('核对后无重放，空闲断连静默');
  await row(2).click();
  await page.locator('#dockTitle').filter({ hasText: '会话连接已断开' }).waitFor();
  assert.equal(await check.count(), 0);
  assert.equal(provider.calls.length, before);
}
