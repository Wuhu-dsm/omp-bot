/** 关闭窗口只收起工作台。应用退出才结束订阅并等待会话内核回收。 */
import { app, Menu, nativeImage, Tray, type BrowserWindow, type MenuItemConstructorOptions } from 'electron';
import { join } from 'node:path';
import { appIcon, appName } from './app-identity';

/** 托盘与会话通知共享主窗口的恢复和前台判定。 */
export interface WindowLifecycle {
  /** 恢复原窗口，不另建窗口。 */ show(): void;
  /** 当前窗口是否处于前台。 */ isForeground(): boolean;
}

/** 状态菜单图标交给 macOS 按系统主题着色；其他平台沿用原图。 */
function trayIcon() {
  if (process.platform !== 'darwin') return appIcon;
  const icon = nativeImage.createFromPath(join(app.getAppPath(), 'assets', 'omp-botTemplate.png'));
  if (icon.isEmpty()) throw new Error('无法加载菜单栏图标');
  icon.setTemplateImage(true);
  return icon;
}

/** 主窗口与托盘共用一条退出路径，不向渲染进程暴露应用退出能力。 */
export function bindWindowLifecycle(win: BrowserWindow, dispose: () => Promise<void>): WindowLifecycle {
  const offscreen = win.webContents.isOffscreen();
  const mac = process.platform === 'darwin';
  let quitting = false;
  let tray: Tray | undefined;
  let foreground: boolean | undefined;

  function isForeground() {
    foreground = offscreen ? win.webContents.isPainting() : win.isVisible() && !win.isMinimized() && win.isFocused();
    return foreground;
  }

  function publishForeground() {
    const previous = foreground;
    const next = isForeground();
    if (next !== previous) win.webContents.send('window:foreground', next);
  }

  function show() {
    if (quitting) return;
    if (offscreen) {
      win.webContents.startPainting();
      publishForeground();
      return;
    }
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  function hide(event: Electron.Event) {
    event.preventDefault();
    if (offscreen) {
      win.webContents.stopPainting();
      publishForeground();
    } else win.hide();
  }

  function actions(accelerator?: string): MenuItemConstructorOptions[] {
    return [
      { id: 'show', label: '显示主窗口', click: show },
      { type: 'separator' },
      { id: 'quit', label: '退出', accelerator, click: () => app.quit() },
    ];
  }

  // macOS 离屏验收保留正式应用菜单，其他平台保留平铺的托盘操作。
  if (mac) {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: appName, submenu: actions('Command+Q') },
      { label: '编辑', submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ] },
      { label: '窗口', submenu: [
        { role: 'minimize', label: '最小化' },
        { id: 'close', label: '关闭窗口', accelerator: 'Command+W', click: () => win.close() },
      ] },
    ]));
  } else if (offscreen) {
    Menu.setApplicationMenu(Menu.buildFromTemplate(actions()));
  }
  if (!offscreen) {
    tray = new Tray(trayIcon());
    tray.setToolTip(appName);
    tray.setContextMenu(Menu.buildFromTemplate(actions()));
    // 状态图标打开菜单时不抢焦点；只有选择恢复或点击程序坞才唤起窗口。
    if (!mac) tray.on('click', show);
    win.once('ready-to-show', show);
  }
  win.on('focus', publishForeground);
  win.on('blur', publishForeground);
  win.on('show', publishForeground);
  win.on('hide', publishForeground);
  win.on('minimize', publishForeground);
  win.on('restore', publishForeground);
  win.on('close', hide);
  app.on('activate', show);

  // 在第一轮退出请求中等异步清理结束，随后解除拦截，让 Electron 正常关窗。
  function shutdown() {
    if (quitting) return;
    quitting = true;
    win.off('focus', publishForeground);
    win.off('blur', publishForeground);
    win.off('show', publishForeground);
    win.off('hide', publishForeground);
    win.off('minimize', publishForeground);
    win.off('restore', publishForeground);
    app.off('activate', show);
    win.off('ready-to-show', show);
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
  return { show, isForeground };
}
