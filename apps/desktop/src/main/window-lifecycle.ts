/** 关闭窗口只收起工作台。应用退出才结束订阅并等待会话内核回收。 */
import { app, Menu, Tray, type BrowserWindow } from 'electron';
import { join } from 'node:path';

/** 主窗口与托盘共用一条退出路径，不向渲染进程暴露应用退出能力。 */
export function bindWindowLifecycle(win: BrowserWindow, dispose: () => Promise<void>) {
  const offscreen = win.webContents.isOffscreen();
  let quitting = false;
  let tray: Tray | undefined;

  function show() {
    if (quitting) return;
    if (offscreen) {
      win.webContents.startPainting();
      return;
    }
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  function hide(event: Electron.Event) {
    event.preventDefault();
    win.hide();
    if (offscreen) win.webContents.stopPainting();
  }

  const menu = Menu.buildFromTemplate([
    { id: 'show', label: '显示主窗口', click: show },
    { type: 'separator' },
    { id: 'quit', label: '退出', click: () => app.quit() },
  ]);
  if (offscreen) {
    // 离屏窗口只切换合成帧，保留同一份原生菜单供 CDP 调用，不占用系统通知区域。
    Menu.setApplicationMenu(menu);
  } else {
    tray = new Tray(join(app.getAppPath(), 'assets', 'omp-bot.ico'));
    tray.setToolTip('omp-bot');
    tray.setContextMenu(menu);
    tray.on('click', show);
    win.once('ready-to-show', show);
  }
  win.on('close', hide);
  app.on('activate', show);

  // 在第一轮退出请求中等异步清理结束，随后解除拦截，让 Electron 正常关窗。
  function shutdown() {
    if (quitting) return;
    quitting = true;
    tray?.destroy();
    void dispose().finally(() => {
      win.off('close', hide);
      app.off('before-quit', quit);
      app.quit();
    });
  }
  function quit(event: Electron.Event) {
    event.preventDefault();
    shutdown();
  }
  app.on('before-quit', quit);
  win.webContents.once('render-process-gone', () => app.quit());
  // Windows 注销和关机可能跳过 before-quit，不阻止系统结束会话。
  win.once('session-end', () => {
    win.off('close', hide);
    shutdown();
  });
}
