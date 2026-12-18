/** 隔离 Electron 与真实 SDK，检查设置控件、用户文件和热会话用量。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-advisor-settings-'));
const output = resolve(import.meta.dirname, '../../../out/advisor-settings');
const agent = join(root, 'agent');
const workspace = join(root, 'workspace');
const globalRoster = join(agent, 'WATCHDOG.yaml');
const projectRoster = join(workspace, 'WATCHDOG.yml');
const advisor = '核对顾问';
let stub;
let win;

try {
  await Promise.all([agent, workspace, output].map(p => mkdir(p, { recursive: true })));
  stub = await offlineProvider(agent, { advisorModel: 'offline-fast' });
  await writeFile(join(agent, 'config.yml'), 'retry:\n  enabled: false\nadvisor:\n  enabled: false\n');
  const global = `instructions: 检查边界\nadvisors:\n  - name: ${advisor}\n    model: localtest/offline-fast\n    tools: []\n`;
  await writeFile(globalRoster, global);
  await writeFile(projectRoster, `advisors:\n  - name: ${advisor}\n    model: localtest/offline-fast\n    enabled: true\n`);
  win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  const { page, shot } = win;
  const overlay = page.locator('#overlay');
  const panel = overlay.locator('[data-advisor-settings]');
  const saved = on => panel.locator(`[data-advisor-saved-enabled="${on}"]`);
  const effective = on => panel.locator(`[data-advisor-effective-enabled="${on}"]`);
  const selected = name => panel.locator(`[data-advisor-entry=${JSON.stringify(name)}][aria-current="true"]`);
  const toggle = panel.locator('[data-advisor-toggle]');
  const save = panel.locator('[data-advisor-save]');
  const close = async () => {
    await overlay.getByRole('button', { name: '关闭设置', exact: true }).click();
    await overlay.waitFor({ state: 'hidden' });
  };
  async function open() {
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+,' : 'Control+,');
    await overlay.locator('[data-page="models"]').click();
    await overlay.locator('[data-open-advisor-settings]').click();
    await panel.waitFor();
  }
  async function mainTurn(answer) {
    stub.queue.push({ parts: [answer] });
    await send(page, '检查示例输入边界。', 'button');
    await settled(page, answer);
  }
  const waitForRequests = async count => {
    const deadline = Date.now() + 4000;
    while (stub.advisorCalls.length < count && Date.now() < deadline) await delay(20);
    assert.equal(stub.advisorCalls.length, count);
  };

  await open();
  await saved(false).waitFor();
  await effective('unknown').waitFor();
  await selected(advisor).waitFor();
  assert.equal(win.pids.size, 0, '只看全局名册不能唤醒会话');
  await close();
  await mainTurn('未启用的主回复');
  assert.equal(stub.advisorCalls.length, 0);

  await open();
  await effective(false).waitFor();
  await toggle.click();
  await saved(true).waitFor();
  await effective(true).waitFor();
  assert.match(await readFile(join(agent, 'config.yml'), 'utf8'), /advisor:\r?\n +enabled: true/);
  await shot('01-global-dark');
  await close();
  stub.advisorQueue.push({ parts: ['已审阅，不需提交额外意见。'] });
  await mainTurn('开启后的主回复');
  await waitForRequests(1);
  assert.equal(stub.advisorCalls[0].model, 'offline-fast');
  assert.equal(win.pids.size, 1, '热应用不更换会话进程');

  if (await page.locator('html').getAttribute('data-theme') !== 'light') await page.locator('#themeToggleBtn').click();
  await open();
  await panel.locator('[data-advisor-scope="project"]').click();
  await selected(advisor).waitFor();
  const instructions = panel.getByRole('textbox', { name: '专属指令', exact: true });
  await instructions.fill('只核对输入顺序');
  await save.click();
  await page.waitForFunction(() => !document.querySelector('[data-settings-write-pending]'));
  assert.match(await readFile(projectRoster, 'utf8'), /只核对输入顺序/);
  assert.equal(await readFile(globalRoster, 'utf8'), global, '项目保存不污染全局 YAML');
  await saved(true).waitFor();
  await effective(true).waitFor();
  const scopes = await panel.getByRole('group', { name: '名册范围' }).boundingBox();
  const form = await panel.getByRole('main', { name: '编辑顾问名册' }).boundingBox();
  assert.ok(scopes && form && scopes.height < 50 && scopes.x + scopes.width <= form.x,
    '宽窗口项目分段器应保持紧凑，并与右侧编辑区并排');
  await shot('02-project-light');

  await toggle.click();
  await saved(false).waitFor();
  await effective(false).waitFor();
  await close();
  await mainTurn('关闭后的主回复');
  assert.equal(stub.advisorCalls.length, 1);
  assert.equal(win.pids.size, 1);
  await win.close();
  console.log(JSON.stringify({ cases: 3, advisorRequests: 1, liveWorkerCount: 1, coldWorkers: 0, projectWriteIsolated: true }));
} catch (error) {
  if (!win) throw error;
  await win.failure(error);
} finally {
  stub?.close();
  await rm(root, { recursive: true, force: true }).catch(error => {
    if (process.platform !== 'win32' || error.code !== 'EBUSY') throw error;
    console.warn('隔离测试目录仍被系统进程占用');
  });
}
if (process.platform === 'win32') process.exit(0);
