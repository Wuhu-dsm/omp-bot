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
const mac = process.platform === 'darwin';
let provider;

async function verifyIcon(app) {
  if (mac) {
    const icon = await app.evaluate(({ app, nativeImage }) => {
      const image = nativeImage.createFromPath(`${app.getAppPath()}/assets/omp-botTemplate.png`);
      if (image.isEmpty()) return null;
      const scales = image.getScaleFactors().sort((a, b) => a - b);
      const sizes = scales.map(scaleFactor => {
        const png = image.toPNG({ scaleFactor });
        return [png.readUInt32BE(16), png.readUInt32BE(20)];
      });
      return { template: image.isTemplateImage(), scales, sizes };
    });
    assert.deepEqual(icon, { template: true, scales: [1, 2], sizes: [[16, 16], [32, 32]] },
      'macOS 菜单栏图标必须提供模板及标准、视网膜两种尺寸');
  } else if (process.platform === 'win32') {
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
}

async function verifyMenu(app) {
  const { items, ids } = await app.evaluate(({ Menu }) => {
    const ids = [];
    function describe(menu) {
      return menu.items.filter(({ type }) => type !== 'separator').map(({ id, label, role, accelerator, submenu }) => {
        if (id) ids.push(id);
        return { id, label, role: role?.toLowerCase(), accelerator, children: submenu ? describe(submenu) : [] };
      });
    }
    return { items: describe(Menu.getApplicationMenu()), ids };
  });
  const commands = items => items.map(({ id, label }) => [id, label]);
  const actions = [['show', '显示主窗口'], ['quit', '退出']];
  assert.deepEqual(ids.sort(), mac ? ['close', 'quit', 'show'] : ['quit', 'show'], '原生菜单命令必须各有唯一 ID');
  if (!mac) {
    assert.deepEqual(commands(items), actions);
    return;
  }
  assert.deepEqual(items.map(({ label }) => label), ['omp-bot', '编辑', '窗口']);
  const [application, edit, window] = items.map(({ children }) => children);
  assert.deepEqual(commands(application), actions);
  assert.equal(application[1].accelerator, 'Command+Q');
  assert.deepEqual(edit.map(({ role, label }) => [role, label]), [
    ['undo', '撤销'], ['redo', '重做'], ['cut', '剪切'], ['copy', '复制'], ['paste', '粘贴'], ['selectall', '全选'],
  ]);
  assert.deepEqual(window.map(({ label }) => label), ['最小化', '关闭窗口']);
  assert.equal(window[0].role, 'minimize');
  assert.equal(window[1].id, 'close');
  assert.equal(window[1].accelerator, 'Command+W');
}

async function verify({ app, page, shot, pids }) {
  const observe = () => app.evaluate(({ BrowserWindow }) => {
    const windows = BrowserWindow.getAllWindows();
    const [win] = windows;
    return [windows.length, win.id, win.webContents.id, win.isVisible(), win.isFocused(), win.webContents.isPainting()];
  });
  await verifyIcon(app);
  await verifyMenu(app);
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
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('show').click());
  assert.deepEqual(await observe(), initial);
  await settled(page, reply);
  assert.equal(await input.inputValue(), draft);
  await page.mouse.move(600, 350);
  await shot('restored');
  // 原生菜单或系统关闭请求不依赖渲染器按钮。
  const closeWindow = () => app.evaluate(({ Menu, BrowserWindow }) => {
    if (process.platform === 'darwin') Menu.getApplicationMenu().getMenuItemById('close').click();
    else BrowserWindow.getAllWindows()[0].close();
  });
  await closeWindow();
  assert.deepEqual(await observe(), hidden);
  assert.equal((await tabs())[0].pid, tab.pid);
  if (mac) {
    // 调用程序坞事件的实际处理器，不在测试机上激活应用。
    await app.evaluate(({ app }) => { app.emit('activate', {}, false); });
    assert.deepEqual(await observe(), initial);
    assert.equal(await input.inputValue(), draft);
    await closeWindow();
    assert.deepEqual(await observe(), hidden);
  }
}

try {
  await Promise.all([workspace, agent, join(root, 'natives'), output].map(dir => mkdir(dir, { recursive: true })));
  provider = await offlineProvider(agent);
  const win = await openWindow(root, workspace, output);
  try {
    await verify(win);
    await win.close();
    console.log(`通过：关窗驻留、后台完成、原窗口和草稿恢复、再次关闭、原生菜单退出。截图：${output}`);
  } catch (error) { await win.failure(error); }
} finally {
  provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
