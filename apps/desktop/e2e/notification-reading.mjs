/** 按窗口和虚拟列表的真实可见状态核对阅读位置、遮挡和折叠汇总。 */
import assert from 'node:assert/strict';
import { send, settled } from './desktop.mjs';
import { complete } from './notification-driver.mjs';
import { firstMessage, lastMessage } from './shortcuts.mjs';

const read = () => ({ tool: 'read', args: { path: 'probe.txt' } });

/** 上翻时普通导航保留位置，只有主动到底或点击有效通知才消费未读。 */
export async function reading({ page, row, marked, gated, shot, create, expectNotices, click, checkWindow }) {
  await create(2, '复查工作区的目录结构', '先检查各目录的说明和归档情况。');
  const scroll = page.locator('.stream-scroll');
  const bottom = () => page.waitForFunction(() => {
    const area = document.querySelector('.stream-scroll');
    return area?.querySelector('.stream-turn[data-latest]') && area.clientHeight > 0 &&
      area.scrollHeight - area.scrollTop - area.clientHeight <= 5;
  });
  const newMessages = page.getByRole('button', { name: '查看新消息' });
  const long = Array.from({ length: 28 }, (_, n) => `已核对第 ${n + 1} 个目录的说明和归档文件。`).join('\n\n');
  for (const [i, action] of ['按钮', '快捷键', '通知'].entries()) {
    const reply = `第 ${i + 1} 轮复查结束，各目录记录完整。`;
    const finish = await gated('继续复查目录', reply, i === 0 ? { ...read(), parts: [long] } : undefined);
    await bottom();
    await scroll.press(firstMessage);
    await page.getByRole('button', { name: '回到底部' }).waitFor();
    await page.waitForFunction(() => document.querySelector('.stream-scroll').scrollTop <= 1);
    finish();
    const index = await expectNotices(`上翻后完成，${action}到底`, complete);
    await newMessages.waitFor();
    assert.equal(await newMessages.innerText(), '查看新消息');
    await marked(2);
    if (i === 0) {
      await row(1).click();
      await row(2).click();
      await newMessages.waitFor();
      await marked(2);
      assert.ok(await scroll.evaluate(area => area.scrollTop <= 1));
      await page.mouse.move(650, 370);
      await shot('reading-history');
      await newMessages.click();
    } else if (i === 1) {
      await page.locator('#sidebarToggleBtn').click();
      await page.locator('#sidebarToggleBtn[data-unread]').waitFor();
      await scroll.press(lastMessage);
      await page.locator('#sidebarToggleBtn:not([data-unread])').click();
    } else await click(index, 2);
    await settled(page, reply);
    await bottom();
    await marked(2, false);
    if (i === 2) await shot('notification-open');
  }

  for (const [name, trigger, panel] of [
    ['搜索', '#searchBtn', '.search-input'], ['设置', '#openSettingsBtn', '#overlay[open]'],
    ['文件预览', '.stream-turn[data-latest] [data-tool=read] button:is(.tool-read, .tool-file)', '.pv-panel:not(.is-overlay)'],
  ]) {
    const reply = `${name}期间完成核对。`;
    const finish = await gated('复核项目记录', reply, name === '文件预览' ? read() : undefined);
    await bottom();
    // locator.click 会在按下前把工具按钮滚到中央，改变待验证的主流位置。直接点击可见控件。
    const control = page.locator(trigger).first();
    await control.waitFor();
    const bounds = await control.boundingBox();
    await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.locator(panel).waitFor();
    await bottom();
    finish();
    await expectNotices(`${name}遮挡`, complete);
    await marked(2);
    assert.ok(await page.locator(panel).isVisible());
    await page.keyboard.press('Escape');
    await page.locator(panel).waitFor({ state: 'hidden' });
    await settled(page, reply);
    await bottom();
    await marked(2, false);
  }
  const finish = await gated('后台整理项目文档', '项目文档整理完成。');
  await page.locator('.win-ctl-btn.close').click();
  await checkWindow(false);
  finish();
  const tray = await expectNotices('关闭到托盘后完成', complete);
  await checkWindow(false);
  await click(tray, 2);
  await settled(page, '项目文档整理完成');
  await bottom();
  await marked(2, false);
}

/** 两个组各留一条未读，同时让项目内第三个会话进入真实待答状态。 */
export async function indicators({ page, app, shot, provider, gated, create, row, marked, menu, expectNotices }) {
  await create(3, '汇总本周的验收进度', '本周已完成两项核对。\n\n- 发布清单已整理\n- 会议纪要已归档\n\n目录复查仍在进行中。');
  await row(0).click();
  const a = await gated('整理发布记录', '发布记录已归档。');
  await row(1).click();
  const b = await gated('整理归档后的会议纪要', '纪要归档已核实。');
  await row(2).click();
  const ask = Promise.withResolvers();
  const html = '<form><fieldset><legend>选择复查范围</legend><label><input type="radio" name="scope" value="all">全部目录</label><label><input type="radio" name="scope" value="docs">仅文档目录</label></fieldset></form>';
  provider.queue.push({ tool: 'ask', args: { html }, waitFor: ask.promise }, { parts: ['已确认复查范围。'] });
  await send(page, '先确认需要复查的目录范围');
  await page.locator('#sendChatBtn[data-action=stop]').waitFor();
  await row(3).click();
  a();
  await expectNotices('项目未读', complete);
  b();
  await expectNotices('无项目未读', complete);
  ask.resolve();
  const request = await expectNotices('后台提问', '有请求等待处理');
  await row(2).locator('.status-lamp.attention').waitFor();
  await marked(2, false);
  for (const index of [0, 1]) {
    await marked(index);
    const geometry = await row(index).evaluate(el => {
      const title = el.querySelector('.m2-session-title');
      const point = el.querySelector('.session-unread').getBoundingClientRect();
      return [el.offsetHeight, getComputedStyle(title).fontWeight, point.width, title.getBoundingClientRect().right <= point.left,
        point.right <= el.querySelector('.m2-session-time').getBoundingClientRect().left];
    });
    assert.deepEqual(geometry, [34, '600', 7, true, true]);
    assert.match(await row(index).getAttribute('aria-label'), /有未读消息/);
  }
  await page.mouse.move(720, 330);
  await shot('unread-dark');
  await page.locator('#themeToggleBtn').click();
  await page.locator('html[data-theme=light]').waitFor();
  await row(0).hover();
  await row(0).locator('[data-session-more]').click();
  await page.locator('[data-session-menu]').waitFor();
  assert.ok(await row(0).evaluate(el => el.querySelector('.session-unread').getBoundingClientRect().right <=
    el.querySelector('.m2-session-more').getBoundingClientRect().left));
  await shot('unread-light');
  await page.locator('[data-act=pin]').click();
  await row(0).and(page.locator('.is-pinned')).waitFor();
  const project = page.locator('.m2-proj-head');
  await project.click();
  await page.locator('.m2-proj-head[data-pending]:not([data-unread])').waitFor();
  await marked(0);
  await menu(0, 'pin');
  const temporary = page.locator('.sidebar-conversations .m2-sec-label');
  await temporary.click();
  await page.locator('.sidebar-conversations [data-unread].m2-sec-label').waitFor();
  await page.locator('.m2-proj-head[data-pending][data-unread]').waitFor();
  assert.match(await project.getAttribute('aria-label'), /有请求待处理.*有未读消息/);
  assert.equal(await page.locator('[data-session-row]').count(), 0);
  await page.mouse.move(710, 340);
  await shot('folded');
  const toggle = page.locator('#sidebarToggleBtn');
  await toggle.click();
  await page.locator('#sidebarToggleBtn[data-pending][data-unread]').waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(740, 640));
  await page.waitForFunction(() => innerWidth <= 850);
  await toggle.click();
  await page.locator('#m2Shell:not(.sidebar-collapsed)').waitFor();
  await project.click();
  await temporary.click();
  await marked(0);
  await marked(1);
  await toggle.click();
  await page.locator('#sidebarToggleBtn[data-pending][data-unread]').waitFor();
  assert.match(await toggle.getAttribute('aria-label'), /请求待处理.*有未读消息/);
  assert.deepEqual(await toggle.evaluate(el => [getComputedStyle(el, '::before').bottom, getComputedStyle(el, '::after').top]), ['3px', '3px']);
  await page.mouse.move(470, 330);
  await shot('collapsed-narrow');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1392, 900));
  await page.locator('#m2Shell:not(.sidebar-collapsed)').waitFor();
  await page.locator('#themeToggleBtn').click();
  return request;
}
