/** 用一万轮兼容 JSONL 历史验证正式窗口的正文索引与虚拟阅读。 */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { firstMessage } from './shortcuts.mjs';

const count = 10_000;
const middle = count / 2;
const title = '压力验收长历史';
const question = i => `历史问题编号${String(i).padStart(5, '0')}`;
const answer = i => `冷读正文校验${String(i).padStart(5, '0')}结束`;
const digest = content => createHash('sha256').update(content).digest('hex');

/** 仅预置旧历史，不从正式用户目录复制数据。 */
export async function seedHistory(agent, workspace) {
  const bucket = join(agent, 'sessions', 'stress-history');
  await mkdir(bucket, { recursive: true });
  const path = join(bucket, 'history.jsonl');
  const timestamp = new Date().toISOString();
  const rows = [JSON.stringify({ type: 'session', version: 3, id: randomUUID(), cwd: workspace, title, timestamp })];
  let parentId = null;
  for (let i = 0; i < count; i++) {
    for (const message of [{ role: 'user', content: question(i) },
      { role: 'assistant', content: [{ type: 'text', text: answer(i) }] }]) {
      const id = (rows.length).toString(16).padStart(8, '0');
      rows.push(JSON.stringify({ type: 'message', id, parentId, timestamp, message }));
      parentId = id;
    }
  }
  const content = `${rows.join('\n')}\n`;
  await writeFile(path, content);
  return { path, bytes: Buffer.byteLength(content), sha256: digest(content) };
}

async function visibleTurn(page, min, max, edge) {
  const handle = await page.waitForFunction(({ min, max, edge }) => {
    const scroll = document.querySelector('.stream-scroll');
    if (!scroll) return;
    if (edge === 'head' && scroll.scrollTop > 8) return;
    if (edge === 'tail' && scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop > 8) return;
    const viewport = scroll.getBoundingClientRect();
    const mounted = [...scroll.querySelectorAll('.desktop-stream-item')];
    for (const item of mounted) {
      const index = Number(item.dataset.index);
      if (index < min || index > max) continue;
      const prose = item.querySelector('.stream-prose');
      const box = prose?.getBoundingClientRect();
      if (!box || box.top >= viewport.bottom || box.bottom <= viewport.top) continue;
      return { index, mounted: mounted.length, offset: scroll.scrollTop, height: scroll.scrollHeight,
        viewport: scroll.clientHeight, reply: prose.textContent, prompt: item.querySelector('.stream-user')?.textContent };
    }
  }, { min, max, edge }, { timeout: 10_000 });
  const { prompt, reply, ...geometry } = await handle.jsonValue();
  await handle.dispose();
  assert.equal(prompt, question(geometry.index));
  assert.equal(reply, answer(geometry.index));
  assert.ok(geometry.mounted > 0 && geometry.mounted < 80, `虚拟列表挂载了 ${geometry.mounted} 轮`);
  assert.ok(geometry.height > geometry.viewport * 100, '未建立长历史可滚动范围');
  return geometry;
}

/** 从正文命中打开会话；用实际按键、滚轮及按钮检查视口与挂载范围。 */
export async function coldStress({ page, pids, shot }, fixture) {
  const search = page.locator('.search-input');
  const rows = page.locator('.search-group[data-kind=sessions] .search-row');
  const searches = [];
  await page.keyboard.press('ControlOrMeta+k');
  for (const index of [middle, 0, count - 1]) {
    const started = performance.now();
    await search.fill(answer(index));
    await rows.locator('.search-snippet mark').filter({ hasText: new RegExp(`^${answer(index)}$`) }).waitFor({ timeout: 10_000 });
    assert.equal(await rows.count(), 1);
    assert.equal(await rows.locator('.search-title strong').textContent(), title);
    searches.push({ index, milliseconds: Math.round(performance.now() - started) });
  }
  await shot('history-search');
  const openStarted = performance.now();
  await search.press('Enter');
  const tail = await visibleTurn(page, count - 1, count - 1, 'tail');
  const openMs = Math.round(performance.now() - openStarted);
  assert.ok(tail.height - tail.viewport - tail.offset <= 8, '初次打开未定位末轮');
  assert.equal(await page.locator('.desktop-stream-item[data-index="0"]').count(), 0);
  await shot('history-tail');

  const scroll = page.locator('.stream-scroll');
  const headStarted = performance.now();
  await scroll.press(firstMessage);
  const head = await visibleTurn(page, 0, 0, 'head');
  const headMs = Math.round(performance.now() - headStarted);
  assert.ok(head.offset <= 8, '实际按键没有滚到首轮');
  assert.equal(await page.locator('.desktop-stream-item[data-index="9999"]').count(), 0);
  await shot('history-head');

  const { x, y, width, height } = await scroll.boundingBox();
  await page.mouse.move(x + width / 2, y + height / 2);
  const middleStarted = performance.now();
  await page.mouse.wheel(0, Math.round((head.height - head.viewport) / 2));
  const midpoint = await visibleTurn(page, middle - 64, middle + 64);
  const middleMs = Math.round(performance.now() - middleStarted);
  assert.ok(midpoint.offset > midpoint.height * 0.45 && midpoint.offset < midpoint.height * 0.55);
  assert.equal(await page.locator('.desktop-stream-item:is([data-index="0"],[data-index="9999"])').count(), 0);
  await shot('history-middle');

  const returnStarted = performance.now();
  await page.getByRole('button', { name: '回到底部' }).click();
  const returned = await visibleTurn(page, count - 1, count - 1, 'tail');
  const returnMs = Math.round(performance.now() - returnStarted);
  assert.ok(returned.height - returned.viewport - returned.offset <= 8, '实际按钮未回到末轮');
  assert.equal(pids.size, 0, '读取长历史不应启动 Worker');
  assert.deepEqual(await page.evaluate(() => window.ompDesktop.host.listTabs()), []);
  assert.equal(digest(await readFile(fixture.path)), fixture.sha256, '搜索和滚动不应改写旧历史');
  return { turns: count, bytes: fixture.bytes, sha256: fixture.sha256, searches,
    openMs, headMs, middleMs, returnMs, tail, head, midpoint, returned, workerStarts: pids.size };
}
