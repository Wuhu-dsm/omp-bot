/** 只在主进程观察实际通知实例；页面只走真实输入、导航和只读查询。 */
import assert from 'node:assert/strict';
import { send, settled } from './desktop.mjs';

export const complete = '回复已完成';
export const titles = ['梳理发布清单', '整理会议纪要', '复查目录结构', '汇总验收进度'];

/** 每个窗口独立计数，记录中只写入已与固定文案比对过的字段。 */
export async function observe(win, provider, report) {
  const { app, page } = win;
  assert.equal(await app.evaluate(({ app }) => app.getName()), 'omp-bot');
  const original = await app.evaluate(({ BrowserWindow }) => {
    const [w] = BrowserWindow.getAllWindows();
    return [w.id, w.webContents.id];
  });
  async function checkWindow(painting = true) {
    const state = await app.evaluate(({ BrowserWindow }) => {
      const windows = BrowserWindow.getAllWindows();
      const [w] = windows;
      return [windows.length, w.id, w.webContents.id, w.isVisible(), w.isFocusable(), w.isFocused(),
        w.webContents.isOffscreen(), w.webContents.isPainting()];
    });
    assert.deepEqual(state, [1, ...original, false, false, false, true, painting]);
  }
  await checkWindow();
  const inbox = await app.evaluateHandle(({ BrowserWindow, Notification }) => {
    const [window] = BrowserWindow.getAllWindows();
    const records = [];
    let wake;
    window.on('omp-bot:offscreen-notification', notification => {
      records.push({ notification, native: notification instanceof Notification,
        hidden: !window.isVisible() && !window.isFocusable() && !window.isFocused() });
      wake?.();
    });
    return {
      records,
      async until(count) {
        if (records.length >= count) return;
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`未收到第 ${count} 条通知，已收到 ${records.length} 条`)), 12000);
          wake = () => {
            if (records.length < count) return;
            clearTimeout(timer);
            wake = undefined;
            resolve();
          };
        });
      },
    };
  });
  let count = 0;
  const barrier = () => page.evaluate(() => window.ompDesktop.window.isForeground());
  async function expectNotices(scenario, ...bodies) {
    // 静默场景由调用者先等页面结算，再用同一窗口的 IPC 查询越过已发出的通知。
    const painting = await barrier();
    const notices = await inbox.evaluate(async (box, { start, end }) => {
      await box.until(end);
      return box.records.slice(start).map(({ notification, native, hidden }) =>
        [notification.title, notification.body, notification.silent, native, hidden]);
    }, { start: count, end: count + bodies.length });
    assert.deepEqual(notices, bodies.map(body => ['omp-bot', body, false, true, true]), scenario);
    await checkWindow(painting);
    const start = count;
    count += bodies.length;
    report.scenarios.push({ scenario, count: bodies.length, bodies });
    console.log(`${scenario}：${bodies.length} 条通知`);
    return start;
  }
  async function emit(index, event, reason) {
    await inbox.evaluate(({ records }, { index, event, reason }) => {
      records[index].notification.emit(event, { reason });
    }, { index, event, reason });
    await barrier();
  }
  const row = index => page.locator('[data-session-row]').filter({ has: page.getByText(titles[index], { exact: true }) });
  async function marked(index, unread = true) {
    await row(index).and(page.locator(unread ? '[data-unread]' : ':not([data-unread])')).waitFor({ state: 'attached' });
    assert.equal(await row(index).locator('.session-unread').count(), unread ? 1 : 0);
  }
  async function current(index) {
    await page.locator('.m2-crumb-title').and(page.getByText(titles[index], { exact: true })).waitFor();
    await row(index).and(page.locator('[aria-current=true]')).waitFor({ state: 'attached' });
  }
  async function click(index, target) {
    await emit(index, 'click');
    await current(target);
    await checkWindow();
    report.verifiedClicks++;
  }
  async function create(index, prompt, reply) {
    if (index === 1) await page.getByRole('button', { name: '新建临时会话' }).click();
    else if (index) await page.locator('#newChatBtn').click();
    provider.titleQueue.push({ parts: [`<title>${titles[index]}</title>`] });
    provider.queue.push({ parts: [reply] });
    // 切换项目会重载模型；点击会等待按钮可用，避免在禁用期丢失首条消息。
    await send(page, prompt, 'button');
    // 列表符号由 Markdown 渲染为节点，使用末段可见正文确认结算。
    await settled(page, reply.split('\n').at(-1));
    await current(index);
    await marked(index, false);
  }
  async function gated(prompt, reply, tool) {
    const gate = Promise.withResolvers();
    if (tool) provider.queue.push(tool);
    provider.queue.push({ thinking: ['正在整理核对结果。'], waitAfterThinking: gate.promise, parts: [reply] });
    await send(page, prompt);
    await page.locator('.stream-turn[data-latest] .stream-thinking').waitFor();
    return gate.resolve;
  }
  async function menu(index, action) {
    await row(index).hover();
    await row(index).locator('[data-session-more]').click();
    await page.locator(`[data-session-menu] [data-act=${action}]`).click();
    await page.locator('[data-session-menu]').waitFor({ state: 'hidden' });
  }
  return { ...win, provider, checkWindow, expectNotices, emit, row, current, marked, click, create, gated, menu };
}
