/** 通过真实工具、插话和排队区分模型子轮与用户主请求。 */
import assert from 'node:assert/strict';
import { send, settled } from './desktop.mjs';
import { complete } from './notification-driver.mjs';

/** 两个不同标题的会话按相反顺序结算，验证实例路由与草稿隔离。 */
export async function rounds({ page, provider, events, create, gated, row, current, marked, expectNotices, emit, click }) {
  await create(0, '列出版本发布前需要核对的事项', '发布前请核对构建产物、迁移记录和回滚方案。');
  await expectNotices('前台到底完成');
  await create(1, '整理本周的会议纪要', '已按议题整理会议纪要，待补充负责人和截止日期。');
  await expectNotices('前台无项目会话');
  await row(0).click();
  const offset = events.length;
  const done = await gated('读取工作区清单并核对', '发布清单与构建记录一致。',
    { tool: 'read', args: { path: 'probe.txt' } });
  await row(1).click();
  const input = page.locator('#chatInput');
  await input.fill('请把下周的会议议程也合并进来');
  await input.press('ControlOrMeta+a');
  const editing = () => page.evaluate(() => {
    const field = document.activeElement;
    return [field.id, field.value, field.selectionStart, field.selectionEnd, field.selectionDirection,
      document.querySelector('.stream-scroll').scrollTop];
  });
  const selected = await editing();
  assert.equal(selected[0], 'chatInput');
  assert.notEqual(selected[2], selected[3]);
  done();
  const first = await expectNotices('后台工具与多次模型子轮', complete);
  await marked(0);
  await marked(1, false);
  assert.deepEqual(await editing(), selected);
  const live = events.slice(offset).filter(e => e.kind === 'session_event');
  assert.ok(live.some(e => e.event.type === 'tool_end' && e.event.toolName === 'read' && !e.event.isError));
  assert.ok(live.filter(e => e.event.type === 'turn_end').length >= 2);
  await emit(first, 'close', 'timedOut');
  await click(first, 0);
  await settled(page, '发布清单与构建记录一致');
  await marked(0, false);

  const finishA = await gated('核对发布日程', '发布日程已核对。');
  await row(1).click();
  const finishB = await gated('补充会议纪要中的负责人', '已补充各项负责人。');
  await page.locator('#newChatBtn').click();
  finishB();
  const b = await expectNotices('交错结算乙', complete);
  await marked(1);
  finishA();
  const a = await expectNotices('交错结算甲', complete);
  await marked(0);
  assert.equal((await page.evaluate(() => window.ompDesktop.prefs.get())).unread.length, 2);
  await click(b, 1);
  await settled(page, '已补充各项负责人');
  await marked(1, false);
  await marked(0);
  await click(a, 0);
  await settled(page, '发布日程已核对');
  await marked(0, false);

  // 先在思考阶段暂停，让插话真正入队；再由后续增量触发原有的交付逻辑。
  const start = Promise.withResolvers();
  const steer = Promise.withResolvers();
  provider.queue.push({ thinking: ['梳理进度。'], waitAfterThinking: start.promise, parts: ['接收补充。', '正在核对。'] },
    { thinking: ['已收到补充。'], waitAfterThinking: steer.promise, parts: ['已处理插话。'] });
  await send(page, '请核对上线前准备情况');
  await page.locator('.stream-turn[data-latest] .stream-thinking').waitFor();
  await send(page, '再核对回滚步骤', 'button');
  start.resolve();
  await page.locator('.stream-steer').filter({ hasText: '再核对回滚步骤' }).waitFor();
  await row(1).click();
  steer.resolve();
  const steered = await expectNotices('插话归原轮', complete);
  await click(steered, 0);
  await settled(page, '已处理插话');
  assert.match(JSON.stringify(provider.calls.at(-1).messages), /再核对回滚步骤/);

  await page.keyboard.press('ControlOrMeta+,');
  await page.locator('#overlay input[name=mode][value=followUp]').press('Space');
  await page.keyboard.press('Escape');
  const finish = await gated('核对排期', '排期已确认。');
  const follow = Promise.withResolvers();
  provider.queue.push({ waitFor: follow.promise, parts: ['回滚步骤已整理。'] });
  await send(page, '接着整理回滚步骤', 'button');
  await page.locator('#dockQueue').getByText('本轮结束后发送', { exact: true }).waitFor();
  await row(1).click();
  finish();
  const old = await expectNotices('排队首轮', complete);
  await marked(0);
  follow.resolve();
  const latest = await expectNotices('排队续轮', complete);
  await marked(0);
  await emit(old, 'close', 'userCanceled');
  await emit(old, 'click');
  await current(1);
  await marked(0);
  await click(latest, 0);
  await settled(page, '回滚步骤已整理');
  await marked(0, false);
  await expectNotices('旧实例失效且不重复结算');
}
