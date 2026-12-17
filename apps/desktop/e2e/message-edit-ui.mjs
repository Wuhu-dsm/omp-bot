/** 一律以真实窗口控件操作；只在最后一个隔离进程控制剪贴板失败条件。 */
import assert from 'node:assert/strict';
import { withClipboardRestore } from './chat-motion.mjs';
import { primaryName } from './shortcuts.mjs';

export const latest = '.stream-turn[data-latest]';
export const editor = page => page.getByRole('textbox', { name: '编辑已发送的消息', exact: true });
export const edit = bubble => bubble.getByRole('button', { name: '编辑消息', exact: true });
export const copy = bubble => bubble.getByRole('button', { name: '复制消息', exact: true });
export const row = (page, title) => page.locator('[data-session-row]').filter({
  has: page.getByText(title, { exact: true }).and(page.locator('.m2-session-title')),
});
export const activeRow = page => page.locator('[data-session-row][aria-current=true]');
export const tabs = page => page.evaluate(() => window.ompDesktop.host.listTabs());
export const selection = field => field.evaluate(el => [el.selectionStart, el.selectionEnd, el.selectionDirection]);
export const action = (bubble, name) => bubble.getByRole('button', { name, exact: true });

/** 像用户一样先悬停到气泡，不能点击隐藏的图标。 */
export async function beginEdit(bubble) {
  await bubble.hover();
  await edit(bubble).click();
}

/** 用真正输入和按键选择普通文本，确保全局快捷键不吞掉选区。 */
export async function selectInput(field, expected) {
  await field.fill(expected);
  await field.press('ControlOrMeta+a');
  assert.equal(await field.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), expected);
}

/** 设置正常会话偏好，不直接改写存储。 */
export async function preference(page, name, value) {
  await page.keyboard.press('ControlOrMeta+,');
  const option = page.locator(`#overlay input[name=${name}][value=${value}]`);
  await option.press('Space');
  await page.locator(`#overlay input[name=${name}][value=${value}]:checked`).waitFor({ state: 'attached' });
  await page.keyboard.press('Escape');
  await page.locator('#overlay').waitFor({ state: 'hidden' });
}

/** 按场景在宽窄和明暗组合取实景，并恢复宽视口以便操作侧栏。 */
export async function capture(win, state, prepare) {
  const { app, page, shot } = win;
  for (const [width, height] of [[680, 620], [1280, 800]]) {
    await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height]);
    await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
    for (const theme of ['light', 'dark']) {
      if (await page.locator('html').getAttribute('data-theme') !== theme) await page.locator('#themeToggleBtn').click();
      await page.locator(`html[data-theme=${theme}]`).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '窄视口发生横向溢出');
      await prepare?.();
      await shot(`${width}-${theme}-${state}`);
    }
  }
}

/** 用真实鼠标从气泡正文首字拖选词语，坐标仅由当前 DOM 量出。 */
export async function selectBubble(page, bubble, word) {
  const body = bubble.locator('.stream-user').or(bubble.and(page.locator('.stream-user')));
  await body.scrollIntoViewIfNeeded();
  const { x1, x2, y } = await body.evaluate((el, prefix) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode()) && !node.data.startsWith(prefix)) { /* 只读取正文节点。 */ }
    if (!node) throw new Error('气泡正文缺少可选择的前缀');
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, prefix.length);
    const box = range.getBoundingClientRect();
    return { x1: box.left + 1, x2: box.right - 1, y: box.top + box.height / 2 };
  }, word);
  await page.mouse.move(x1, y);
  await page.mouse.down();
  await page.mouse.move(x2, y, { steps: 6 });
  await page.mouse.up();
  assert.equal(await page.evaluate(() => getSelection().toString()), word);
}

/** 文档焦点模拟不激活系统窗口，复用对话流验收的原生剪贴板还原逻辑。 */
export async function clipboard({ app, page }, values, callback) {
  return withClipboardRestore(app, values, async () => {
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      return await callback();
    } finally {
      await cdp.detach();
    }
  });
}

/** 观测产品复制成功或真实手动回退，均需保留同样的逐字原文。 */
export async function copyMessage(win, bubble, expected, fallbackEvidence) {
  const { page, app } = win;
  const manual = page.getByRole('textbox', { name: '待复制的原文', exact: true });
  const success = bubble.getByRole('button', { name: '已复制', exact: true });
  await bubble.hover();
  await copy(bubble).click();
  await manual.or(success).waitFor();
  if (await manual.isVisible()) {
    assert.equal(await manual.inputValue(), expected);
    assert.equal(await manual.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), expected);
    if (fallbackEvidence) {
      await page.getByText(`未能写入剪贴板。原文已选中，可按 ${primaryName('C')} 复制。`, { exact: true }).waitFor();
      await win.shot(fallbackEvidence);
    }
    await page.keyboard.press('Escape');
    await manual.waitFor({ state: 'hidden' });
    await bubble.locator('[aria-label="复制消息"]:focus').waitFor();
    return 'manual';
  }
  assert.ok(!fallbackEvidence, '禁用剪贴板后未显示手动选区');
  assert.ok(await app.evaluate(async ({ clipboard }, text) => (await clipboard.readText()).replaceAll('\r\n', '\n') === text, expected));
  return 'native';
}

/** 在最后一个隔离进程中让原生剪贴板拒写；仍由产品按钮经现有桥接处理失败。 */
export async function denyClipboard(app) {
  await app.evaluate(({ clipboard }) => {
    clipboard.writeText = () => { throw new Error('系统剪贴板不可用'); };
  });
}

/** 只查正文会话分组，等待宿主检索完成，避免把加载中的空列表当成通过。 */
export async function search(page, query, title, { open = false, select = false } = {}) {
  await page.keyboard.press('ControlOrMeta+k');
  const input = page.locator('.search-input');
  await input.waitFor();
  await page.locator('.search-scope').click();
  await page.getByRole('menuitemradio', { name: '会话', exact: true }).click();
  if (select) await selectInput(input, query);
  else await input.fill(query);
  if (title) {
    const result = page.locator('.search-group[data-kind=sessions] .search-row').filter({
      has: page.locator('.search-title strong').filter({ hasText: title }),
    });
    await result.waitFor();
    assert.equal(await result.locator('.search-title strong').textContent(), title);
    if (query !== title) await result.locator('.search-snippet mark').first().waitFor();
    if (open) await result.click();
  } else {
    await page.locator('.search-empty').getByText('没有匹配的结果', { exact: true }).waitFor();
    assert.equal(await page.locator('.search-group[data-kind=sessions] .search-row').count(), 0);
  }
  if (!open) await page.keyboard.press('Escape');
  await page.locator('.search-panel').waitFor({ state: 'hidden' });
}

/** 正文改发不影响独立项目搜索范围。 */
export async function projectSearch(page, name) {
  await page.keyboard.press('ControlOrMeta+k');
  const input = page.locator('.search-input');
  await input.waitFor();
  await page.locator('.search-scope').click();
  await page.getByRole('menuitemradio', { name: '项目', exact: true }).click();
  await input.fill(name);
  await page.locator('.search-group[data-kind=projects] .search-row').getByText(name, { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.search-panel').waitFor({ state: 'hidden' });
}

/** 从实际显示的视口判断新回复是否跟随，不用滚动操作替产品修正位置。 */
export async function followsReply(page, reply) {
  const prose = page.locator(`${latest} .stream-prose`).filter({ hasText: reply });
  const el = await prose.elementHandle();
  await page.waitForFunction(node => {
    const box = node.getBoundingClientRect();
    const viewport = node.closest('.stream-scroll').getBoundingClientRect();
    return box.top >= viewport.top && box.bottom <= viewport.bottom;
  }, el);
  await el.dispose();
}
