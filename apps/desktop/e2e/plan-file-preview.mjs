/** 真实 PLAN 工具流：同一文件的每次快照与差异都可独立打开。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openWindow } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-plan-preview-'));
const output = resolve(import.meta.dirname, '../../../out/plan-file-preview');
const workspace = join(root, 'workspace');
const agent = join(root, 'agent');
const path = 'local://PLAN.md';
const notes = ['初始草案', '纯文字版本', '行内路径版本', '显式链接版本', '会话引用版本'];
const versions = [notes[0], notes[1], `${notes[2]} \`src/main.ts\``,
  `${notes[3]} [入口](src/main.ts)、[缺失](src/missing.ts) 与 [未授权](src/private.ts)`, `${notes[4]} [计划](local://PLAN.md)`];
const title = '计划版本快照验收';
let stub;
let win;
const diagnostics = { pageErrors: [], consoleErrors: [], rendererExit: [], playwrightCrash: false };

try {
  await Promise.all([workspace, agent, output].map(dir => mkdir(dir, { recursive: true })));
  await mkdir(join(workspace, 'src'));
  await writeFile(join(workspace, 'src/main.ts'), 'export const ready = true;\n');
  await writeFile(join(workspace, 'src/private.ts'), 'export const privateFile = true;\n');
  await writeFile(join(workspace, 'README.md'), '# 普通 Markdown 文件\n\n打开 `src/main.ts`。\n');
  stub = await offlineProvider(agent);
  win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  const { page, app, shot } = win;
  page.on('pageerror', error => diagnostics.pageErrors.push(error.stack ?? error.message));
  page.on('console', msg => { if (msg.type() === 'error') diagnostics.consoleErrors.push(msg.text()); });
  page.on('crash', () => { diagnostics.playwrightCrash = true; });
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    contents.planPreviewExit = [];
    contents.on('render-process-gone', (_event, details) => contents.planPreviewExit.push(details));
  });

  async function theme(value) {
    if (await page.locator('html').getAttribute('data-theme') !== value) await page.locator('#themeToggleBtn').click();
    await page.locator(`html[data-theme="${value}"]`).waitFor({ state: 'attached' });
  }

  const drawerClose = page.locator('[data-right-drawer-close]');
  const planDrawer = page.locator('#planDrawer');
  const chatInput = page.locator('#chatInput');
  const pane = page.getByLabel('文件预览 PLAN.md', { exact: true });
  const previewTabs = page.locator('[data-right-tab-kind="preview"]');
  const planCard = page.locator('[data-plan-propose-card]');
 
  async function expandEdits(target) {
    const closed = target.locator('.stream-turn .stream-duration[aria-expanded="false"]').last();
    if (await closed.count()) await closed.click();
    const groups = target.locator('.mixed-title[aria-expanded="false"]');
    while (await groups.count()) await groups.first().click();
    const edits = target.locator('.tool-row[data-tool="edit"]:has(.tool-changes)');
    await edits.nth(3).waitFor();
    assert.equal(await edits.count(), 4, '应有四次成功编辑及可比较快照');
    return edits;
  }

  async function preview(index, diff, screenshot) {
    if (await pane.isVisible()) await drawerClose.click();
    await rows.nth(index - 1).locator(diff ? '.tool-changes' : '.tool-file').click();
    const body = diff ? pane.locator('.pv-row[data-mark="add"]').filter({ hasText: notes[index] })
      : pane.locator('[data-markdown-preview]').getByText(notes[index], { exact: false });
    await body.waitFor({ timeout: 5000 });
    assert.equal(await previewTabs.count(), 1, '同一路径只占一个预览标签');
    if (diff) {
      await pane.locator('[data-mode="diff"][aria-pressed="true"]').waitFor();
      await pane.locator('.pv-row[data-mark="remove"]').filter({ hasText: notes[index - 1] }).waitFor();
    } else {
      await pane.locator('[data-mode="markdown"][aria-pressed="true"]').waitFor();
      assert.equal(await pane.getByText(notes.at(-1), { exact: false }).count(), Number(index === 4), '旧操作不能显示最新快照');
      if (index === 3) {
        await pane.getByRole('button', { name: '预览 入口' }).waitFor();
        assert.equal(await pane.getByRole('button', { name: '预览 缺失' }).count(), 0);
        assert.equal(await pane.getByRole('button', { name: '预览 未授权' }).count(), 0);
      }
    }
    if (screenshot) await shot(screenshot);
    await drawerClose.click();
    await pane.waitFor({ state: 'hidden' });
    await chatInput.fill('输入仍可使用');
    assert.equal(await chatInput.inputValue(), '输入仍可使用');
    await chatInput.clear();
  }

  await theme('dark');
  const welcome = page.locator('#welcomeInput');
  stub.titleQueue.push({ parts: ['<title>计划预览回归记录</title>'] });
  stub.queue.push({ tool: 'write', args: { path, content: `# ${title}\n\n${versions[0]}\n` } },
    ...versions.slice(1).map((next, i) => ({ tool: 'edit', args: {
      input: `@@:open ${path}\n@@:find\n${versions[i]}\n@@:rep\n${next}`,
    } })), { parts: ['计划已提交；关联 `src/main.ts`、`src/missing.ts`。'], tool: 'propose', args: { title } });
  await welcome.fill('/plan 请起草并逐次修订计划');
  await welcome.press('Enter');
  await planDrawer.waitFor({ timeout: 30000 });
  await page.locator('#sendChatBtn:not([data-action="stop"])').waitFor();
  assert.equal(await page.locator('.stream-error').count(), 0);
  await drawerClose.click();
  const rows = await expandEdits(page);
  for (const index of [1, 2, 3, 4]) {
    await preview(index, true, index === 2 ? '01-dark-diff' : undefined);
    await preview(index, false, index === 2 ? '02-dark-snapshot' : undefined);
  }

  await theme('light');
  for (const index of [4, 3, 2, 1]) {
    await preview(index, false, index === 3 ? '03-light-snapshot' : undefined);
    await preview(index, true, index === 3 ? '04-light-diff' : undefined);
  }

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(700, 600));
  await preview(2, false, '05-narrow-snapshot');
  await planCard.getByRole('button', { name: '查看审阅' }).click();
  await planDrawer.getByText(notes.at(-1), { exact: false }).waitFor();
  await drawerClose.click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 820));
  await page.locator('#rightDrawerToggleBtn').click();
  const filesTab = page.locator('[data-right-tab="files"]');
  if (await filesTab.count()) await filesTab.click();
  else {
    await page.locator('[data-right-tab-add]').click();
    await page.locator('[data-right-add="files"]').click();
  }
  await page.locator('[data-file-path="README.md"]').click();
  await page.locator('[data-file-markdown-preview]').getByRole('button', { name: '预览 main.ts' }).waitFor();
  await drawerClose.click();

  await page.locator('[data-session-row]').getByText('计划预览回归记录', { exact: true }).waitFor();
  assert.deepEqual(diagnostics.pageErrors, []);
  assert.deepEqual(diagnostics.consoleErrors, []);
  assert.equal(diagnostics.playwrightCrash, false);
  diagnostics.rendererExit = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.planPreviewExit);
  assert.deepEqual(diagnostics.rendererExit, []);
  await win.close();
  const callsBeforeReopen = stub.calls.length;
  win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  await win.page.locator('[data-session-row]').getByText('计划预览回归记录', { exact: true }).click();
  const coldRows = await expandEdits(win.page);
  const coldPane = win.page.getByLabel('文件预览 PLAN.md', { exact: true });
  await coldRows.nth(1).locator('.tool-file').click();
  await coldPane.locator('[data-markdown-preview]').getByText(notes[2], { exact: false }).waitFor();
  await win.shot('06-reopened-history');
  await win.page.locator('[data-right-drawer-close]').click();
  await coldRows.nth(1).locator('.tool-changes').click();
  await coldPane.locator('.pv-row[data-mark="add"]').filter({ hasText: notes[2] }).waitFor();
  assert.equal(stub.calls.length, callsBeforeReopen, '打开冷历史不应发模型请求');
  assert.equal(win.pids.size, 0, '查看已有快照不应唤醒会话');
  await win.close();
  console.log('PLAN 版本预览、差异、双主题、窄窗、工作区 Markdown 与重启冷读通过');
} catch (error) {
  if (!win) throw error;
  diagnostics.rendererExit = await win.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.planPreviewExit ?? [])
    .catch(() => diagnostics.rendererExit);
  diagnostics.rootChildren = await win.page.locator('#root > *').count().catch(() => null);
  diagnostics.previewVisible = await win.page.locator('[data-stream-preview-pane]').isVisible().catch(() => false);
  console.error(JSON.stringify(diagnostics, null, 2));
  await writeFile(join(output, 'failure.json'), JSON.stringify(diagnostics, null, 2));
  await win.failure(error);
} finally {
  stub?.close();
  await rm(root, { recursive: true, force: true }).catch(error => {
    // Windows 输入法可能在 Electron 正常退出后仍持有隔离目录中的日志。
    if (process.platform !== 'win32' || error.code !== 'EBUSY') throw error;
    console.warn('隔离测试目录仍被系统进程占用');
  });
}
// 两次 Electron 已退出并验证进程回收；Windows 输入法仍可能持有测试端管道。
if (process.platform === 'win32') process.exit(0);
