/** 用 SDK 的结算和原始消息独立核准窗口图与模型请求用时，不记录预览正文。 */
import assert from 'node:assert/strict';
import { lastMessage } from './shortcuts.mjs';

const order = ['system-prompt', 'instruction-files', 'skills', 'built-in-tools', 'custom-tools',
  'user-messages', 'assistant-messages', 'assistant-thinking', 'tool-calls', 'tool-output'];

/** 悬停读数和冷态的预览提示会变化，比较完整结算统计与每一格的归属。 */
export async function windowStats(panel) {
  return panel.evaluate(el => {
    const head = el.querySelector('.cp-window-head');
    if (!head) return el.innerText;
    const cells = Array.from(el.querySelectorAll('.cp-cells i'), cell => cell.dataset.segment);
    const rows = Array.from(el.querySelectorAll('tr'), row => Array.from(row.cells, cell => cell.textContent).join(' '));
    return [head.innerText, ...rows, el.querySelector('.cp-cache').innerText,
      el.querySelector('small').firstChild.textContent, cells.join(',')].join('\n');
  });
}

/** 直接按窗口词元坐标与每格求交，不使用前端的分格函数。 */
export async function checkGrid(panel, context) {
  const { tokens, categories, contextWindow, reserve } = context;
  const sizes = [...order.map(id => categories[id]), contextWindow - tokens - reserve, reserve];
  const ids = [...order, 'free', 'reserve'];
  const expected = Array.from({ length: 256 }, (_, i) => {
    const start = i * contextWindow / 256;
    const end = (i + 1) * contextWindow / 256;
    let cursor = 0;
    const overlaps = sizes.map(n => {
      const low = Math.max(start, cursor);
      cursor += n;
      return Math.max(0, Math.min(end, cursor) - low);
    });
    const largest = Math.max(...overlaps);
    return [ids[overlaps.indexOf(largest)], largest < .7 * (end - start)];
  });
  assert.deepEqual(await panel.locator('.cp-cells i').evaluateAll(cells => cells.map(cell =>
    [cell.dataset.segment, cell.hasAttribute('data-partial')])), expected);
  assert.deepEqual(await panel.locator('tbody tr').evaluateAll(rows => rows.map(row => row.dataset.segment)), order);
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth &&
    [...el.querySelectorAll('tbody tr')].every(row => row.getBoundingClientRect().height < 36)), '分类色块、名称与数值应在同一行');
}

/** 只通过真实按钮和快捷键进入条目；用本轮随机文件内容排除过期视图和空壳预览。 */
export async function inspectEntries({ page, shot }, ids) {
  const panel = page.locator('.cp-usage');
  const cell = panel.locator('.cp-cells [data-openable]').first();
  await cell.hover();
  const key = await cell.getAttribute('data-segment');
  await panel.locator(`tr[data-segment="${key}"][data-lit]`).waitFor();
  await cell.click();
  await panel.locator('.cp-preview-list [data-entry]').first().waitFor();
  await panel.getByRole('button', { name: '返回上下文概览' }).click();
  const row = panel.locator('tr[data-segment=tool-output] button');
  await row.hover();
  await panel.locator('.cp-cells i[data-lit]').first().waitFor();
  await row.click();
  const entries = panel.locator('.cp-preview-list [data-entry]');
  await entries.nth(1).waitFor();
  await shot('context-entries');
  for (const [i, value] of ids.entries()) {
    await entries.nth(i).click();
    const text = panel.locator('.cp-preview-body pre');
    await text.waitFor();
    assert.ok((await text.innerText()).includes(value), '预览与本次实际工具返回不符');
    await page.keyboard.press('Escape');
    assert.ok(await entries.nth(i).evaluate(el => el === document.activeElement));
  }
  await page.keyboard.press('Escape');
  assert.ok(await row.evaluate(el => el === document.activeElement));
  await panel.locator('tr[data-segment=assistant-messages] button').click();
  await entries.first().waitFor();
  await entries.last().press('Enter');
  const reply = panel.locator('.cp-preview-body pre');
  await reply.waitFor();
  const body = await reply.innerText();
  assert.ok(ids.every(id => body.includes(id)), '助手条目与实际答复不符');
  await shot('context-entry');
  await panel.getByRole('button', { name: '返回条目列表' }).click();
  await panel.getByRole('button', { name: '返回上下文概览' }).click();
}

/** 与 SDK 日志逐项复算，不拿整轮墙钟、可见字数或各次速率的平均值替代。 */
export function compareRate(assistant, text) {
  let output = 0, durationMs = 0;
  for (const message of assistant) {
    assert.ok(!message.usage.tokensMissing && message.duration > 0);
    output += message.usage.output;
    durationMs += message.duration;
  }
  const rate = Number((output * 1000 / durationMs).toFixed(1));
  assert.ok(text.includes(`输出 ${output.toLocaleString('zh-CN')} 词元`));
  assert.ok(text.replaceAll(',', '').includes(`${rate.toFixed(1)} 词元/秒`), `速度不符：${text}`);
  return { requests: assistant.length, output, durationMs, rate };
}

/** 对生产界面量取真实文字边界，不依赖容器的伸展宽度。 */
export async function checkTimer(label) {
  const gap = await label.evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const title = range.getBoundingClientRect();
    const time = el.closest('.mixed-title, .stream-waiting').querySelector('time').getBoundingClientRect();
    return Math.abs(time.top - title.top) < 10 ? time.left - title.right : -1;
  });
  assert.ok(gap >= 2 && gap <= 24, `当前动作时钟与状态文字的实际间距 ${gap}`);
}

/** 先测桌面回复操作间距，再改变原离屏窗口尺寸，核验真实窄窗的换行和滚动。 */
export async function narrowUsage({ app, page, shot }) {
  const footer = page.locator('.stream-turn[data-latest] .stream-footer');
  assert.ok(await footer.evaluate(el => {
    const actions = el.querySelector('.stream-actions').getBoundingClientRect();
    const metrics = el.querySelector('.stream-metrics span').getBoundingClientRect();
    return metrics.left >= actions.right && metrics.left - actions.right <= 28 && metrics.top < actions.bottom;
  }), '用量没有紧跟左侧回复操作');
  const size = await page.evaluate(() => [innerWidth, innerHeight]);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(420, 800));
  await page.waitForFunction(() => innerWidth === 420);
  await page.locator('.stream-scroll').press(lastMessage);
  await page.waitForFunction(() => {
    const footer = document.querySelector('.stream-turn[data-latest] .stream-footer');
    return footer && footer.getBoundingClientRect().bottom <= footer.closest('.stream-scroll').getBoundingClientRect().bottom;
  });
  assert.ok(await footer.evaluate(el => el.scrollWidth <= el.clientWidth &&
    Math.abs(el.getBoundingClientRect().left - el.querySelector('.stream-metrics span').getBoundingClientRect().left) < 10));
  await shot('metrics-narrow');
  await page.locator('#contextTrigger').click();
  const panel = page.locator('.cp-usage');
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth &&
    el.querySelector('table').getBoundingClientRect().top >= el.querySelector('.cp-cells').getBoundingClientRect().bottom));
  await shot('context-narrow');
  await panel.locator('tr[data-segment=user-messages] button').click();
  await panel.locator('[data-entry]').first().click();
  await panel.locator('.cp-preview-body pre').waitFor();
  assert.ok(await panel.locator('.cp-preview-body').evaluate(el => el.scrollWidth <= el.clientWidth));
  await shot('context-entry-narrow');
  for (let n = 0; n < 3; n++) await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), size);
  // Windows 离屏窗口非客户区会影响高度；按渲染视口恢复原宽度并等候宽布局。
  await page.waitForFunction(width => innerWidth === width && matchMedia('(min-width: 851px)').matches, size[0]);
}
