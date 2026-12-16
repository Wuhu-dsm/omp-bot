/** Electron 唯一窗口持有会话池；退出前先停止订阅、回收全部内核。 */
import { app, BrowserWindow, dialog, Menu } from 'electron';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHostControlFacade } from '@omp-bot/host-core';
import { bindDesktop } from './ipc-handlers';

// CDP 回归仍渲染正式页面，但从创建到关闭都不显示或激活系统窗口。
const hidden = process.env.OMP_BOT_E2E_HIDDEN === '1';

async function start() {
  await app.whenReady();
  const agentDir = process.env.OMP_BOT_AGENT_DIR || join(homedir(), '.omp', 'agent');
  const executable = process.platform === 'win32' ? 'omp-bot-worker.exe' : 'omp-bot-worker';
  const workerExecutable = resolve(app.getAppPath(), '../../dist/worker', executable);
  if (!existsSync(workerExecutable)) throw new Error('未找到会话内核，请先运行 bun run build:worker');
  const host = createHostControlFacade({ agentDir, workerExecutable });
  Menu.setApplicationMenu(null);
  const win = new BrowserWindow({
    title: 'omp-bot', width: 1392, height: 900, minWidth: 320, minHeight: 420,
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
  const unsubscribe = bindDesktop(win, host, agentDir);
  let closing = false;
  win.on('close', event => {
    event.preventDefault();
    if (closing) return;
    closing = true;
    unsubscribe();
    void host.dispose().finally(() => win.destroy());
  });
  win.webContents.on('render-process-gone', () => win.close());
  if (!hidden) win.once('ready-to-show', () => win.show());
  await win.loadFile(join(app.getAppPath(), 'dist/renderer/index.html'));
}

app.on('window-all-closed', () => app.quit());
void start().catch(err => {
  if (hidden) console.error('无法启动工作台', err.message);
  else dialog.showErrorBox('无法启动工作台', err.message);
  app.quit();
});
