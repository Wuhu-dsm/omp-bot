/** 实际的关闭按钮、原生菜单和 Worker。离屏窗口用停止与恢复绘制代替显示系统窗口。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { openWindow, send, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-tray-'));
const workspace = join(root, '后台任务');
const agent = join(root, 'agent');
const output = resolve(import.meta.dirname, '../../../out/m1-s1.1/tray');
let provider;

async function verify({ app, page, shot, pids }) {
  const observe = () => app.evaluate(({ BrowserWindow }) => {
    const windows = BrowserWindow.getAllWindows();
    const [win] = windows;
    return [windows.length, win.id, win.webContents.id, win.isVisible(), win.isFocused(), win.webContents.isPainting()];
  });
  if (process.platform === 'win32') {
    const identity = await app.evaluate(({ app, shell }) => {
      const link = shell.readShortcutLink(`${app.getPath('userData')}\\omp-bot.lnk`);
      return { link, name: app.getName(), appPath: app.getAppPath(), executable: process.execPath };
    });
    assert.equal(basename(identity.executable), 'omp-bot.exe');
    assert.equal(identity.name, 'omp-bot');
    assert.equal(identity.link.appUserModelId, identity.name);
    assert.equal(identity.link.target, identity.executable);
    assert.equal(identity.link.args, `"${identity.appPath}"`);
    assert.equal(identity.link.icon, join(identity.appPath, 'assets', 'omp-bot.ico'));
    assert.equal(identity.link.iconIndex, 0);
    // app.getFileIcon 可能只返回文件类型图标；直接校验运行程序内的每档主图标。
    const { Data, NtExecutable, NtExecutableResource, Resource } = await import('resedit');
    const { entries } = NtExecutableResource.from(NtExecutable.from(await readFile(identity.executable)));
    const [group] = Resource.IconGroupEntry.fromEntries(entries);
    const expected = Data.IconFile.from(await readFile(identity.link.icon)).icons;
    assert.deepEqual(group.getIconItemsFromEntries(entries).map(icon => icon.isRaw() ? icon.bin : icon.generate()),
      expected.map(({ data }) => data.isRaw() ? data.bin : data.generate()), '运行程序主图标必须与工作台一致');
  }
  const initial = await observe();
  assert.deepEqual(initial.slice(3), [false, false, true]);
  const hidden = [...initial.slice(0, 5), false];
  const tabs = () => page.evaluate(() => window.ompDesktop.host.listTabs());
  const done = Promise.withResolvers();
  const reply = '后台任务已完成。';
  provider.queue.push({ thinking: ['正在整理记录。'], waitAfterThinking: done.promise, parts: [reply] });
  await send(page, '整理本周的会话记录');
  await page.locator('.stream-thinking').waitFor();
  const [tab] = await tabs();
  assert.ok(tab.isStreaming && pids.has(tab.pid));
  const input = page.locator('#chatInput');
  const draft = '下一步按项目分类';
  await input.fill(draft);
  await page.locator('.win-ctl-btn.close').click();
  assert.deepEqual(await observe(), hidden);
  done.resolve();
  await page.waitForFunction(async () => !(await window.ompDesktop.host.listTabs())[0].isStreaming, undefined, { polling: 50 });
  const [finished] = await tabs();
  assert.equal(finished.tabId, tab.tabId);
  assert.equal(finished.pid, tab.pid);
  assert.deepEqual(await observe(), hidden);
  const menu = await app.evaluate(({ Menu }) => {
    const menu = Menu.getApplicationMenu();
    menu.getMenuItemById('show').click();
    return menu.items.filter(item => item.type !== 'separator').map(item => item.label);
  });
  assert.deepEqual(menu, ['显示主窗口', '退出']);
  assert.deepEqual(await observe(), initial);
  await settled(page, reply);
  assert.equal(await input.inputValue(), draft);
  await page.mouse.move(600, 350);
  await shot('restored');
  // 与系统菜单关闭和 Alt+F4 相同的原生窗口请求，不依赖渲染器按钮。
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  assert.deepEqual(await observe(), hidden);
  assert.equal((await tabs())[0].pid, tab.pid);
}

try {
  await Promise.all([workspace, agent, join(root, 'natives'), output].map(dir => mkdir(dir, { recursive: true })));
  provider = await offlineProvider(agent);
  const win = await openWindow(root, workspace, output);
  try {
    await verify(win);
    await win.close();
    console.log(`通过：关窗驻留、后台完成、原窗口和草稿恢复、再次关闭、托盘退出。截图：${output}`);
  } catch (error) { await win.failure(error); }
} finally {
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
