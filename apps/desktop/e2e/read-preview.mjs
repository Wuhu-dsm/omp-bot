/** 正式桌面和 Worker：仅控制模型工具顺序，图片与文本均从临时工作区读取。 */
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-read-preview-'));
const workspace = join(root, '界面资源');
const agent = join(root, 'agent');
const output = resolve(import.meta.dirname, '../../../out/m1-s1.1/read-preview');
const assets = resolve(import.meta.dirname, '../../../prototypes/s1-prototype/moon');
const picture = '月面.webp';
const source = '主题.txt';
const excerpt = '记录.log';
const summary = 'tool-snapshot.ts';
const segments = '分段.txt';
const missing = '找不到的预览文件.txt';
const title = '核对月面图片和主题配置';
const finished = '已核对图片、主题和日志。';
const failedReply = '未能读取指定文件。';
const active = '.stream-turn[data-latest]';
const readButton = '[data-tool=read] button:is(.tool-read, .tool-file)';
const requests = [picture, `${source}:1-3:raw`, `${excerpt}:1`, summary, 'docs', 'docs/package.json', 'src/package.json',
  `${segments}:2-4,70-72`, 'docs/package.json;src/package.json', 'conflict.txt:conflicts'];
let provider;
let imageRef;
let savedSource;
let sessionPath;
let legacyCall;

async function run(action) {
  const win = await openWindow(root, workspace, output, false, { switches: ['--force-device-scale-factor=1'] });
  try {
    await action(win);
    await win.close();
  } catch (error) { await win.failure(error); }
}

async function inspect({ page, shot, app }, cold) {
  const turn = page.locator('.stream-turn').filter({ hasText: finished });
  const duration = turn.locator('.stream-duration');
  await duration.click();
  const group = turn.locator('button.mixed-title');
  const buttons = turn.locator(readButton);
  await turn.locator('.mixed-title[aria-expanded=false]').waitFor();
  assert.equal(await buttons.count(), 0, '成功组默认收起');
  await group.press('Enter');
  assert.equal(await turn.locator('[data-read-bundle]').count(), 0, '组内读取应直接平铺');
  await buttons.first().waitFor();
  assert.equal(await buttons.count(), requests.length);
  assert.deepEqual(await buttons.locator('.tool-name').allTextContents(),
    [picture, source, excerpt, summary, 'docs/', 'docs/package.json', 'src/package.json', segments, 'conflict.txt']);
  assert.match(await buttons.nth(1).innerText(), cold ? /第 1、3 行/ : /全文（3 行）/);
  assert.match(await buttons.nth(3).innerText(), /代码结构/);
  assert.match(await buttons.nth(4).innerText(), /浏览了目录/);
  assert.match(await buttons.nth(7).innerText(), /第 2–4、70–72 行/);
  assert.match(await buttons.nth(8).innerText(), /批量读取.*共 2 个目标/s);
  assert.deepEqual(await buttons.evaluateAll(nodes => nodes.map(button => Array.from(button.children, el => {
    if (el.tagName.toLowerCase() === 'svg') return 'icon';
    if (el.classList.contains('tool-verb')) return 'verb';
    if (el.classList.contains('tool-name')) return 'name';
    if (el.classList.contains('tool-range')) return 'range';
    return el.tagName.toLowerCase();
  }))), [
    ['icon', 'verb', 'name', 'range'],
    ['icon', 'verb', 'name', 'range'],
    ['icon', 'verb', 'name', 'range'],
    ['icon', 'verb', 'name', 'range'],
    ['icon', 'verb', 'name'],
    ['icon', 'verb', 'name', 'range'],
    ['icon', 'verb', 'name', 'range'],
    ['icon', 'verb', 'name', 'range'],
    ['icon', 'verb', 'range'],
    ['icon', 'verb', 'name', 'range'],
  ], '读取图标在动作前，批量读取无单个名称');
  assert.doesNotMatch(await turn.locator('.mixed-group').innerText(), /超出快照上限|仅摘要/);
  const panel = page.locator('[data-right-active-kind=preview] [data-stream-preview-pane]');
  const image = panel.getByRole('img', { name: picture });
  await buttons.first().click();
  await image.evaluate(img => img.decode());
  const actual = await image.evaluate(img => img.currentSrc);
  assert.ok(actual.startsWith('data:image/webp;base64,'));
  if (cold) assert.ok(actual === savedSource, '原图被替换后不应改用当前磁盘版本');
  else savedSource = actual;
  assert.ok(await image.evaluate(img => img.naturalWidth > img.naturalHeight && img.clientWidth > 0));
  assert.match(await panel.locator('.pv-read-text').innerText(), /image\/webp/, '显示实际图片时仍保留当次模型收到的文本');
  assert.equal(await panel.locator('[data-mode=diff], video, audio').count(), 0);
  assert.ok((await panel.boundingBox()).x > (await buttons.first().boundingBox()).x);
  await page.mouse.move(2, 2);
  await shot(cold ? 'reopened-image' : 'image');
  await buttons.nth(1).click();
  await panel.getByText('主题：月面', { exact: false }).first().waitFor();
  assert.equal(await panel.locator('img').count(), 0);
  assert.deepEqual(await panel.locator('.pv-row[data-mark=focus] .pv-line').allTextContents(),
    cold ? ['1', '3'] : ['1', '2', '3'], '没有分段事实的旧记录只标记两端');
  assert.equal(await panel.locator('.pv-range-note').count(), 0);
  await buttons.nth(3).click();
  await panel.getByText(/本次返回结构概览，省略了 \d+ 段，共 \d+ 行。/).waitFor();
  const structure = await panel.locator('.pv-result').innerText();
  assert.match(structure, /projectSnapshot/);
  assert.doesNotMatch(structure, /内部实现标记/);
  assert.equal(await panel.locator('.pv-jump, .pv-line, .pv-browser').count(), 0);
  if (!cold) {
    await page.mouse.move(2, 2);
    await shot('summary');
    await buttons.nth(2).hover();
    await page.getByRole('tooltip').filter({ hasText: '文件超过 256 KiB' }).waitFor();
  }
  await buttons.nth(2).click();
  await panel.getByText('文件超过 256 KiB，未保存全文，无法定位行号。').waitFor();
  await panel.getByText('读取结果', { exact: true }).waitFor();
  assert.match(await panel.innerText(), /首条记录/);
  assert.equal(await panel.locator('.pv-jump, .pv-line').count(), 0);
  assert.equal(await panel.count(), 1);
  await page.mouse.move(2, 2);
  if (!cold) await shot('excerpt');
  await page.keyboard.press('Escape');
  assert.ok(await buttons.nth(2).evaluate(b => b === document.activeElement));

  await buttons.nth(4).click();
  await panel.getByText('目录清单', { exact: true }).waitFor();
  assert.match(await panel.locator('.pv-result').innerText(), /package\.json/);
  assert.equal(await panel.locator('.pv-jump, .pv-line, .pv-browser').count(), 0);
  for (const [index, label] of [[5, 'docs-config'], [6, 'src-config']]) {
    await buttons.nth(index).click();
    await panel.getByText(new RegExp(label)).waitFor();
    await panel.getByRole('button', { name: '在浏览器中打开' }).waitFor();
  }

  await buttons.nth(7).click();
  await panel.getByText('请求选择器：2-4,70-72', { exact: true }).waitFor();
  const code = panel.getByRole('region', { name: `${segments} 文件内容` });
  assert.deepEqual(await code.locator('[data-mark=focus] .pv-line').allTextContents(), ['2', '3', '4', '70', '71', '72']);
  const jump = async (label, line) => {
    await panel.getByRole('button', { name: `定位到第 ${label} 行` }).press('Enter');
    assert.ok(await code.evaluate((view, number) => {
      const row = view.querySelector(`[data-line="${number}"]`);
      const region = view.getBoundingClientRect();
      const bound = row.getBoundingClientRect();
      return bound.top >= region.top && bound.bottom <= region.bottom;
    }, line), `跳转后第 ${line} 行应在预览内可见`);
  };
  await jump('70–72', 70);
  await jump('2–4', 2);
  if (!cold) {
    await shot('segmented');
    for (const [width, height] of [[680, 600], [1280, 800]]) {
      await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height]);
      await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
      await page.locator(`[data-workspace-layout=${width === 680 ? 'narrow' : 'wide'}] [data-stream-preview-pane]`).waitFor();
      for (const theme of ['light', 'dark']) {
        if (await page.locator('html').getAttribute('data-theme') !== theme) await page.locator('#themeToggleBtn').click();
        await page.locator(`html[data-theme=${theme}]`).waitFor();
        await jump('70–72', 70);
        await page.mouse.move(1, 1);
        await shot(`${width}-${theme}-preview`);
      }
    }
  }

  await buttons.nth(8).click();
  assert.deepEqual(await panel.getByRole('listitem').allTextContents(), ['docs/package.json', 'src/package.json']);
  assert.match(await panel.locator('.pv-read-text').innerText(), /docs-config[\s\S]*src-config/);
  assert.equal(await panel.locator('.pv-jump, .pv-line, .pv-browser, img').count(), 0);
  await buttons.nth(9).click();
  await panel.getByText('本次发现 1 处合并冲突').waitFor();
  assert.equal(await panel.locator('.pv-line, .pv-browser').count(), 0);

  if (!cold) {
    await group.press('Space');
    await buttons.first().waitFor({ state: 'detached' });
    await panel.getByRole('region').focus();
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
    assert.ok(await group.evaluate(b => b === document.activeElement), '工具组收起后键盘从预览回到组标题');
    assert.equal(await group.getAttribute('aria-expanded'), 'false');
    await page.keyboard.press('Enter');
    await buttons.nth(9).press('Enter');
    await panel.getByText('本次发现 1 处合并冲突').waitFor();

    await group.click();
    assert.equal(await buttons.count(), 0, '收起组会卸载工具行');
    await panel.getByRole('region').focus();
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
    assert.ok(await group.evaluate(b => b === document.activeElement));
    await group.click();
    assert.equal(await buttons.count(), requests.length, '重开工具组直接恢复所有读取行');
    await buttons.nth(9).click();
    await duration.click();
    await panel.getByRole('region').focus();
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
    assert.ok(await duration.evaluate(b => b === document.activeElement));
    return;
  }
  await page.mouse.move(2, 2);
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(680, 600));
  await page.locator('#themeToggleBtn').click();
  await buttons.nth(2).press('Enter');
  await page.locator('[data-workspace-covered=true] [data-stream-preview-pane] .pv-range-note').waitFor();
  assert.ok(await panel.locator('.pv-modes').evaluate(row => row.scrollWidth <= row.clientWidth));
  await shot('narrow-excerpt');
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  await buttons.first().press('Enter');
  await page.locator('[data-workspace-covered=true] [data-stream-preview-pane]').waitFor();
  await image.evaluate(img => img.decode());
  await shot('narrow');
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  assert.ok(await buttons.first().evaluate(b => b === document.activeElement));
  await buttons.nth(7).press('Enter');
  await page.locator('[data-workspace-covered=true] [data-stream-preview-pane] .pv-jumps').waitFor();
  await jump('70–72', 70);
  await shot('narrow-segmented');
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  assert.ok(await buttons.nth(7).evaluate(b => b === document.activeElement));
  await rm(join(agent, 'blobs', imageRef.split(':').at(-1)));
  await buttons.first().click();
  await panel.getByText('图片快照不可用', { exact: true }).waitFor();
  assert.equal(await panel.locator('img').count(), 0);
  assert.deepEqual(await page.evaluate(() => window.ompDesktop.host.listTabs()), []);
  await page.mouse.move(2, 2);
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
}

async function inspectFailure(page) {
  const turn = page.locator('.stream-turn').filter({ hasText: failedReply });
  await turn.locator('.stream-duration').click();
  const button = turn.locator(readButton);
  await button.waitFor();
  assert.match(await button.innerText(), /读取.*失败/s);
  assert.deepEqual(await button.evaluate(node => Array.from(node.children, el =>
    el.tagName.toLowerCase() === 'svg' ? 'icon'
      : el.classList.contains('tool-verb') ? 'verb'
        : el.classList.contains('tool-name') ? 'name'
          : el.classList.contains('tool-range') ? 'range' : el.tagName.toLowerCase())),
  ['icon', 'verb', 'name', 'range'], '失败读取行同样将图标放在动作前');
  await button.click();
  const panel = page.locator('[data-right-active-kind=preview] [data-stream-preview-pane]');
  await panel.getByText('读取失败', { exact: true }).waitFor();
  assert.match(await panel.locator('.pv-read-text').innerText(), /not found|ENOENT/i);
  assert.equal(await panel.locator('.pv-jump, .pv-line, .pv-browser, img').count(), 0);
  await page.mouse.move(2, 2);
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  assert.ok(await button.evaluate(b => b === document.activeElement));
}

// 用真实落盘活动构造旧版只记录首尾的条目，不改变其当次内容。
async function prepareLegacyHistory() {
  assert.ok(sessionPath?.startsWith(join(agent, 'sessions') + sep));
  let changed = 0;
  const history = (await readFile(sessionPath, 'utf8')).split('\n').map(line => {
    if (!line.trim()) return line;
    const entry = JSON.parse(line);
    if (entry.customType !== 'omp-bot.turn.v1') return line;
    const call = entry.data.activities.filter(({ event }) => event?.toolCallId === legacyCall && event.payload?.read);
    for (const { event } of call) delete event.payload.read;
    changed += call.length;
    return call.length ? JSON.stringify(entry) : line;
  });
  assert.ok(changed > 0, '旧版范围活动没有写入测试历史');
  await writeFile(sessionPath, history.join('\n'));
}

try {
  await Promise.all([output, workspace, agent, join(root, 'natives'), join(workspace, 'docs'), join(workspace, 'src')]
    .map(dir => mkdir(dir, { recursive: true })));
  await copyFile(join(assets, 'idle.webp'), join(workspace, picture));
  await writeFile(join(workspace, source), '主题：月面\n配色：深色\n状态：启用\n');
  // 独立结构夹具，避免生产函数拆分改变被预览的内容。
  await writeFile(join(workspace, summary), `export function projectSnapshot(value: number) {\n` +
    Array.from({ length: 240 }, (_, i) => `  value += ${i}; // 内部实现标记\n`).join('') + '  return value;\n}\n');
  await writeFile(join(workspace, excerpt), '首条记录\n' + '其他记录\n'.repeat(40000));
  await writeFile(join(workspace, 'docs/package.json'), '{"name":"docs-config"}\n');
  await writeFile(join(workspace, 'src/package.json'), '{"name":"src-config"}\n');
  await writeFile(join(workspace, segments), Array.from({ length: 130 }, (_, i) => `核对记录 ${i + 1}\n`).join(''));
  await writeFile(join(workspace, 'conflict.txt'), '<<<<<<< HEAD\n原值\n=======\n改动\n>>>>>>> 来源\n');
  provider = await offlineProvider(agent);
  const modelsPath = join(agent, 'models.yml');
  const models = JSON.parse(await readFile(modelsPath, 'utf8'));
  const [text, vision] = models.providers.localtest.models;
  text.input = ['text'];
  vision.input = ['text', 'image'];
  vision.contextWindow = text.contextWindow;
  await writeFile(modelsPath, JSON.stringify(models));
  await run(async win => {
    const { page, events } = win;
    for (const path of requests) provider.queue.push({ tool: 'read', args: { path } });
    provider.queue.push({ parts: [finished] });
    await send(page, title);
    await settled(page, finished);
    const results = events.filter(e => e.event?.type === 'tool_end').map(e => e.event);
    assert.deepEqual(results.map(e => [e.toolName, e.isError]), requests.map(() => ['read', false]));
    legacyCall = results[1].toolCallId;
    [sessionPath] = await page.evaluate(async () => (await window.ompDesktop.host.listTabs()).map(tab => tab.sessionPath));
    await inspect(win, false);
    imageRef = results[0].payload.image.ref;
    assert.match(imageRef, /^blob:sha256:[a-f0-9]{64}$/);
    assert.ok(JSON.stringify(results[0]).length < 4096, '图片内容不能挤入协议帧');
    assert.ok(!JSON.stringify(provider.calls.at(-1).messages).includes('data:image/'), '图片快照不得改变纯文本模型的输入');
    assert.equal(await page.evaluate(() => window.ompDesktop.cold.readImage('../config.yml')), null);
    await page.locator('#modelTrigger').click();
    await page.locator('#currentModel').click();
    await page.locator('[data-model="offline-fast"]').click();
    await page.keyboard.press('Escape');
    await page.locator('#modelTrigger[aria-expanded=false]').filter({ hasText: '快速模型' }).waitFor();
    provider.queue.push({ tool: 'read', args: { path: '地形.png' } }, { parts: ['已核对地形。'] });
    await copyFile(join(assets, 'relief.png'), join(workspace, '地形.png'));
    await send(page, '再核对地形图');
    await page.locator(`${active} .stream-user`).filter({ hasText: '再核对地形图' }).waitFor();
    await settled(page, '已核对地形。');
    await page.locator(`${active} .stream-duration`).click();
    await page.locator(`${active} button.tool-file`).click();
    const png = page.getByRole('img', { name: '地形.png' });
    await png.evaluate(img => img.decode());
    assert.ok(await png.evaluate(img => img.naturalWidth < img.naturalHeight));
    assert.ok(JSON.stringify(provider.calls.at(-1).messages).includes('data:image/'), '视觉模型应收到 SDK 图片');
    await win.shot('vision');
    provider.queue.push({ tool: 'read', args: { path: missing } }, { parts: [failedReply] });
    await send(page, '检查不存在的文件');
    await settled(page, failedReply);
    await inspectFailure(page);
  });
  await prepareLegacyHistory();
  await copyFile(join(assets, 'relief.png'), join(workspace, picture));
  await writeFile(join(workspace, excerpt), '已缩短');
  await writeFile(join(workspace, segments), '当前磁盘已无旧分段\n');
  await rm(join(workspace, summary));
  await run(async win => {
    await win.page.locator('[data-session-row]').click();
    await inspect(win, true);
    await inspectFailure(win.page);
  });
  await rm(join(output, 'failure.png'), { force: true });
  console.log(`通过：图文快照、目录与批量、分段定位、结构与冲突、失败、冷读和窄窗归焦。证据 ${output}`);
} finally {
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
