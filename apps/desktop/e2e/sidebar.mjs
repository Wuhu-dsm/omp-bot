/** 通过正式窗口边线拖拽，不直接设置样式或注入工作台状态。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-sidebar-'));
const workspace = join(root, '工作台');
const history = join(root, 'agent', 'sessions', 'sidebar');
const output = resolve(import.meta.dirname, '../../../out/m1-s1.1/sidebar');
const titles = ['整理工作台的快捷键与窗口布局', '核对项目里的历史会话', '查看最近的文件变更', '调整浅色主题的文字对比度'];
let provider;

async function prepare() {
  await Promise.all([workspace, history, join(root, 'natives'), output].map(dir => mkdir(dir, { recursive: true })));
  for (const [index, title] of titles.entries()) {
    const id = `sidebar-${index}`;
    const lines = [
      { type: 'session', version: 3, id, cwd: workspace, title },
      { type: 'message', id: 'question', message: { role: 'user', content: title } },
      { type: 'message', id: 'reply', message: { role: 'assistant', content: [{ type: 'text', text: '按 **Ctrl+B** 可以收起或展开左侧会话栏。' }] } },
    ];
    await writeFile(join(history, `${id}.jsonl`), lines.map(line => JSON.stringify(line)).join('\n') + '\n');
  }
}

async function verify({ app, page, shot }) {
  const sidebar = page.locator('#sidebar');
  const handle = page.getByRole('separator', { name: '调整会话栏宽度' });
  const input = page.locator('#chatInput');
  const row = index => sidebar.getByText(titles[index], { exact: true });
  const selection = () => input.evaluate(el => [el.selectionStart, el.selectionEnd, el.selectionDirection]);
  const resize = async width => {
    await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 720), width);
    await page.waitForFunction(w => Math.abs(innerWidth - w) <= 2, width);
    return page.evaluate(() => innerWidth);
  };
  const check = async width => {
    await page.waitForFunction(w => document.getElementById('sidebar').offsetWidth === w, width);
    const stage = await page.locator('#mainStage').boundingBox();
    assert.equal(stage.x, width);
    assert.ok(stage.width >= 512);
    assert.equal((await page.locator('#headerBreadcrumb').boundingBox()).x, width);
    assert.equal(await handle.getAttribute('aria-valuenow'), String(width));
  };
  const drag = async (to, offset = 0) => {
    const box = await sidebar.boundingBox();
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width + offset, y);
    await page.mouse.down();
    await page.mouse.move(to + offset, y + 60, { steps: 4 });
  };

  await check(268);
  await drag(378, 3);
  await check(378);
  await shot('drag-dark', true);
  await page.mouse.up();
  await row(0).click();
  await input.fill('保留这段草稿和选区');
  await input.press('Shift+ArrowLeft');
  const range = await selection();
  assert.notEqual(range[0], range[1]);
  await drag(100);
  await check(216);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await check(378);
  assert.deepEqual(await selection(), range);
  await page.keyboard.press('ControlOrMeta+b');
  await handle.waitFor({ state: 'hidden' });
  await page.keyboard.press('ControlOrMeta+b');
  await check(378);
  await row(1).click();
  await check(378);
  await row(0).click();
  await page.locator('#themeToggleBtn').click();
  await drag(600);
  await check(440);
  await page.mouse.up();
  await page.mouse.move(650, 300);
  await check(440);
  await shot('wide-light');
  const viewport = await resize(900);
  await check(viewport - 512);
  await resize(780);
  await page.locator('#m2Shell.sidebar-collapsed').waitFor();
  await page.locator('#sidebarToggleBtn').click();
  await sidebar.waitFor();
  assert.equal(await handle.isVisible(), false);
  assert.equal((await page.locator('#mainStage').boundingBox()).x, 0);
  await resize(1200);
  await check(440);
  assert.equal(await input.inputValue(), '保留这段草稿和选区');
  assert.deepEqual(await selection(), range);
  await handle.dblclick();
  await check(268);
  for (const [key, width] of [['ArrowLeft', 260], ['Shift+ArrowRight', 292], ['Home', 216], ['End', 440], ['Enter', 268]]) {
    await handle.press(key);
    await check(width);
  }
  assert.deepEqual(await page.evaluate(() => window.ompDesktop.host.listTabs()), []);
  console.log(`会话栏通过：拖动、上下限、撤销、折叠、切换、窄窗恢复、键盘、双击和选区。截图：${output}`);
}

try {
  await prepare();
  provider = await offlineProvider(join(root, 'agent'));
  const win = await openWindow(root, workspace, output);
  try {
    await verify(win);
    await win.close();
  } catch (error) { await win.failure(error); }
} finally {
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
