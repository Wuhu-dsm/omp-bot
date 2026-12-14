import { BrowserWindow, Menu, Notification, nativeImage, type Session, Tray } from "electron";
import type { DesktopIpc } from "./desktop-ipc.js";
import { WORKBENCH_URL } from "./workbench-origin.js";

// 32px π 图标直接随 Main 分发，不依赖当前工作目录或外部资源。
const ICON =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAx0lEQVR4nO2XwQYCURSG7wNE256v52jRokWLWUQtWrRo0SIphkaKUUkxRERERMwr/Pu/bTOao8Wd7k3ncnaX7/NzOL8xwuvWsbYxEkOEVis12piPZWxCJRln8EKJb8LfSvy3gAt4RsJbgbQBPprgvQXe2uA1AC8d8NwDT33wOACTIXgYgbsxuJmCcQiuInCxBOcxGG7B2R6cJFCBH0zgdfICRf/yAta2QAU0AU1AE9AESr0HnJ9kKuBFMfGimhkfyqkkU1Y9fwICc3BHnYQUGgAAAABJRU5ErkJggg==";

/** 薄壳管理窗口、托盘及只负责定位的系统通知。 */
export class WorkbenchWindow {
  /** 当前可信工作台窗口。 */
  readonly window: BrowserWindow;
  readonly #tray: Tray;
  readonly #notifications = new Map<string, Notification>();
  #ipc: DesktopIpc | undefined;
  #stopping = false;

  constructor(preload: string, session: Session, quit: () => void) {
    const icon = nativeImage.createFromDataURL(ICON);
    this.window = new BrowserWindow({
      title: "omp-bot 工作台",
      icon,
      show: false,
      backgroundColor: "#09090b",
      width: 1360,
      height: 900,
      minWidth: 760,
      minHeight: 540,
      webPreferences: {
        preload,
        session,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        webviewTag: false,
        webSecurity: true,
        navigateOnDragDrop: false,
      },
    });
    this.window.on("close", (event) => {
      if (this.#stopping) return;
      event.preventDefault();
      this.window.hide();
    });
    this.window.once("ready-to-show", () => this.restore());
    const contents = this.window.webContents;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event) => event.preventDefault());
    contents.on("will-frame-navigate", (event) => event.preventDefault());
    contents.on("will-redirect", (event) => event.preventDefault());
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.on("render-process-gone", () => {
      if (!this.#stopping && !contents.isDestroyed()) contents.reload();
    });

    this.#tray = new Tray(icon);
    this.#tray.setToolTip("omp-bot 工作台");
    this.#tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "还原工作台", click: () => this.restore() },
        { label: "彻底退出", click: quit },
      ]),
    );
    this.#tray.on("click", () => this.restore());
  }

  /** 连接原生点击与渲染侧只读定位信号。 */
  connect(ipc: DesktopIpc): void {
    this.#ipc = ipc;
  }

  /** 只在 Main 已经打开控制面后加载可信文档。 */
  load(): Promise<void> {
    return this.window.loadURL(WORKBENCH_URL);
  }

  /** 托盘点击和通知点击都可以还原窗口；收到通知本身不会抢焦点。 */
  restore(): void {
    if (this.#stopping || this.window.isDestroyed()) return;
    if (this.window.isMinimized()) this.window.restore();
    this.window.show();
    this.window.focus();
  }

  /** 同一会话归并系统提醒，不在通知中放入审批正文或项目路径。 */
  notify(sessionId: string): void {
    if (this.#stopping || !Notification.isSupported() || this.#notifications.has(sessionId)) return;
    const notification = new Notification({
      title: "omp-bot 等待你的回复",
      body: "有会话需要处理，点击打开原会话。",
    });
    const release = () => {
      if (this.#notifications.get(sessionId) === notification)
        this.#notifications.delete(sessionId);
    };
    notification.once("click", () => {
      if (this.#stopping) return;
      release();
      this.restore();
      // 不提交任何命令；工作台定位后重新读取这一会话的当前待答。
      this.#ipc?.publish({ type: "focus", sessionId });
    });
    notification.once("close", release);
    notification.once("failed", release);
    this.#notifications.set(sessionId, notification);
    notification.show();
  }

  /** 允许真正关窗，并清除不再有效的宿主交互入口。 */
  stop(): void {
    this.#stopping = true;
    this.#tray.destroy();
    for (const notification of this.#notifications.values()) notification.close();
    this.#notifications.clear();
  }
}
