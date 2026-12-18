/** 在主窗口内容区叠一层沙箱网页，只接受 http/https，默认打开 google.com。 */
import { WebContentsView, type BrowserWindow } from 'electron';
import { BROWSER_HOME, browserDestination, safeExternalUrl } from './external-links';

/** 渲染进程报告的抽屉内容区，单位为 CSS 像素。 */
export interface BrowserBounds {
  /** 相对窗口内容区左缘。 */ x: number;
  /** 相对窗口内容区上缘。 */ y: number;
  /** 宽度。 */ width: number;
  /** 高度。 */ height: number;
}

/** 每个主窗口至多一个内嵌浏览器。 */
export function createBrowserPanel(win: BrowserWindow) {
  let view: WebContentsView | undefined;

  function ensure() {
    if (view && !view.webContents.isDestroyed()) return view;
    view = new WebContentsView({
      webPreferences: {
        contextIsolation: true, nodeIntegration: false, sandbox: true, partition: 'omp-browser',
      },
    });
    const contents = view.webContents;
    contents.setWindowOpenHandler(details => {
      const safe = safeExternalUrl(details.url);
      if (safe && !safe.startsWith('mailto:')) void contents.loadURL(safe);
      return { action: 'deny' };
    });
    contents.on('will-navigate', event => {
      const safe = safeExternalUrl(event.url);
      if (!safe || safe.startsWith('mailto:')) event.preventDefault();
    });
    contents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    win.contentView.addChildView(view);
    return view;
  }

  return {
    /** 显示并定位浏览器。传入地址时加载该页，首次打开 google.com。 */
    show(bounds: BrowserBounds, url?: string) {
      if (win.isDestroyed()) return;
      const panel = ensure();
      const [width, height] = win.getContentSize();
      const x = Math.max(0, Math.min(width - 1, Math.round(bounds.x)));
      const y = Math.max(0, Math.min(height - 1, Math.round(bounds.y)));
      panel.setBounds({
        x, y,
        width: Math.max(1, Math.min(width - x, Math.round(bounds.width))),
        height: Math.max(1, Math.min(height - y, Math.round(bounds.height))),
      });
      panel.setVisible(true);
      const current = panel.webContents.getURL();
      const next = url ? browserDestination(url) : current && current !== 'about:blank' ? undefined : BROWSER_HOME;
      if (next) void panel.webContents.loadURL(next);
    },
    /** 收起时隐藏，不销毁当前页。 */ hide() {
      view?.setVisible(false);
    },
    /** 窗口重载时释放网页进程。 */ dispose() {
      if (!view) return;
      if (!win.isDestroyed()) win.contentView.removeChildView(view);
      if (!view.webContents.isDestroyed()) view.webContents.close();
      view = undefined;
    },
  };
}