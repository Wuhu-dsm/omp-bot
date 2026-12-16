/** 系统只收到固定文案，会话标识仅保留在本进程的点击路由中。 */
import { Notification, type BrowserWindow } from 'electron';
import type { SessionNotice } from '../shared/desktop';
import { appIcon, appName } from './app-identity';

const bodies: Record<SessionNotice, string> = {
  complete: '回复已完成',
  failed: '本轮回复失败',
  review: '连接中断，请核对操作结果',
  request: '有请求等待处理',
};

/** 同一会话仅最新通知可恢复窗口，关闭或派发失败不改变阅读状态。 */
export function createSessionNotices(win: BrowserWindow, show: () => void) {
  const active = new Map<string, Notification>();
  const offscreen = win.webContents.isOffscreen();
  let disposed = false;

  function withdraw(tabId: string) {
    const previous = active.get(tabId);
    if (!previous) return;
    active.delete(tabId);
    previous.close();
  }

  function set(tabId: string, kind: SessionNotice | null) {
    if (typeof tabId !== 'string' || !tabId.trim() ||
        (kind !== null && (typeof kind !== 'string' || !Object.hasOwn(bodies, kind)))) {
      throw new Error('无效的会话通知');
    }
    if (disposed) return;
    withdraw(tabId);
    if (kind === null) return;
    try {
      if (!offscreen && !Notification.isSupported()) return;
      // 由系统决定默认提示音与勿扰策略，避免应用再响一次。
      const notice = new Notification({
        title: appName, body: bodies[kind], icon: appIcon, silent: false,
        sound: process.platform === 'darwin' ? 'default' : undefined,
      });
      const release = () => active.get(tabId) === notice && active.delete(tabId);
      notice.on('close', details => {
        // Windows 横幅超时后，通知中心仍可点击这一实例。
        if (details.reason !== 'timedOut') release();
      });
      notice.once('failed', release);
      notice.once('click', () => {
        if (!release()) return;
        // 先路由到目标，再发布前台状态，避免误清原会话未读。
        win.webContents.send('window:sessionNoticeClick', tabId);
        show();
      });
      active.set(tabId, notice);
      if (offscreen) win.emit('omp-bot:offscreen-notification', notice);
      else notice.show();
    } catch {
      // 平台不可用时仍保留应用内标记，不重试或打断会话。
      active.delete(tabId);
    }
  }

  function dispose() {
    disposed = true;
    for (const id of active.keys()) withdraw(id);
  }
  return { set, dispose };
}
