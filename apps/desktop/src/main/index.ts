/** Electron 唯一窗口持有会话池；退出前先停止订阅、回收全部内核。 */
import { app, BrowserWindow, dialog, Menu, protocol } from 'electron';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHostControlFacade } from '@omp-bot/host-core';
import { bindDesktop } from './ipc-handlers';
import { bindWindowLifecycle } from './window-lifecycle';

// CDP 回归仍渲染正式页面，但从创建到关闭都不显示或激活系统窗口。
const hidden = process.env.OMP_BOT_E2E_HIDDEN === '1';

// 每次预览使用不同的主机名；标准协议使网页的相对资源仍受同源与内容策略约束。
protocol.registerSchemesAsPrivileged([{ scheme: 'omp-page', privileges: { standard: true, secure: true } }]);

async function start() {
  await app.whenReady();
  const appIcon = join(app.getAppPath(), 'assets', 'omp-bot.ico');
  const agentDir = process.env.OMP_BOT_AGENT_DIR || join(homedir(), '.omp', 'agent');
  const executable = process.platform === 'win32' ? 'omp-bot-worker.exe' : 'omp-bot-worker';
  const workerExecutable = resolve(app.getAppPath(), '../../dist/worker', executable);
  if (!existsSync(workerExecutable)) throw new Error('未找到会话内核，请先运行 bun run build:worker');
  const host = createHostControlFacade({ agentDir, workerExecutable });
  Menu.setApplicationMenu(null);
  if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? 'omp-bot' : process.execPath);
  const win = new BrowserWindow({
    title: 'omp-bot', width: 1392, height: 900, minWidth: 320, minHeight: 420,
    icon: appIcon,
    frame: false, show: false, focusable: !hidden, skipTaskbar: hidden, backgroundColor: '#070708',
    webPreferences: {
      // 仅隐藏原生窗口时 Chromium 仍会降到每秒一帧，离屏渲染才能正常采集过渡与流式状态。
      offscreen: hidden, backgroundThrottling: !hidden,
      preload: join(app.getAppPath(), 'dist/preload.cjs'), sandbox: true,
      contextIsolation: true, nodeIntegration: false, webviewTag: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  const lifecycle = bindWindowLifecycle(win, () => {
    unsubscribe();
    return host.dispose();
  });
  const unsubscribe = bindDesktop(win, host, agentDir, lifecycle, workerExecutable);
  await win.loadFile(join(app.getAppPath(), 'dist/renderer/index.html'));
}

app.on('window-all-closed', () => app.quit());
void start().catch(err => {
  if (hidden) console.error('无法启动工作台', err.message);
  else dialog.showErrorBox('无法启动工作台', err.message);
  app.quit();
});
