import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { app, dialog, Menu, protocol, session, utilityProcess } from "electron";
import { ControlHost } from "./control-host.js";
import { DesktopIpc } from "./desktop-ipc.js";
import { NativeRequests } from "./native-requests.js";
import { secureWorkbenchSession, WORKBENCH_SCHEME } from "./workbench-origin.js";
import { WorkbenchWindow } from "./workbench-window.js";

// 生产和隔离验收以相同目录层级加载各自构建的 Utility。
declare const DAEMON_FILENAME: string;

app.setName("omp-bot");
app.setAppUserModelId(process.execPath);
app.enableSandbox();
protocol.registerSchemesAsPrivileged([
  {
    scheme: WORKBENCH_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

try {
  const dataDir = process.env.OMP_BOT_DATA_DIR;
  if (dataDir) {
    // 自定义数据根也隔离 Chromium 的用户目录和单实例锁。
    const desktopData = resolve(dataDir, "desktop");
    mkdirSync(desktopData, { recursive: true });
    app.setPath("userData", desktopData);
  }
  if (app.requestSingleInstanceLock()) startDesktop();
  else app.quit();
} catch {
  dialog.showErrorBox("无法启动工作台", "请检查桌面数据目录是否可用。");
  app.exit(1);
}

/** 生命周期由 Main 管理，界面关窗和应用退出是两个不同动作。 */
function startDesktop(): void {
  let host: ControlHost | undefined;
  let ipc: DesktopIpc | undefined;
  let workbench: WorkbenchWindow | undefined;
  let quitting = false;
  let exitAllowed = false;

  app.on("activate", () => workbench?.restore());
  app.on("second-instance", () => workbench?.restore());
  app.on("before-quit", (event) => {
    if (exitAllowed) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    ipc?.stop();
    workbench?.stop();
    // 退出以 Utility 的实际进程退出为边界，不抢先终止写者。
    void (async () => {
      await host?.close();
      exitAllowed = true;
      app.quit();
    })();
  });

  void app
    .whenReady()
    .then(async () => {
      if (quitting) return;
      const cwd = process.cwd();
      const entry = join(__dirname, "../../../packages/daemon/dist", DAEMON_FILENAME);
      host = new ControlHost(() =>
        utilityProcess.fork(entry, [], {
          cwd,
          serviceName: "OMP 控制面",
          stdio: "ignore",
        }),
      );
      await host.ready;
      if (quitting) return;

      // 置顶、主题和普通编辑框由工作台私有来源保存，阻塞卡密码不进入偏好。
      const workbenchSession = session.fromPartition("persist:omp-workbench");
      await secureWorkbenchSession(workbenchSession, join(__dirname, "../../web/dist/index.html"));
      if (quitting) return;
      // 主进程持续持有托盘；不使用会默认退出应用的窗口菜单角色。
      Menu.setApplicationMenu(null);
      workbench = new WorkbenchWindow(join(__dirname, "preload.cjs"), workbenchSession, () =>
        app.quit(),
      );
      ipc = new DesktopIpc(workbench.window, new NativeRequests(host, workbench.window));
      workbench.connect(ipc);
      host.onNotice(
        (notice) => {
          ipc?.publish(notice);
          if ("payload" in notice && notice.payload.type === "ui_request") {
            workbench?.notify(notice.sessionId);
          }
        },
        () => ipc?.controlRecovered(),
      );
      await workbench.load();
    })
    .catch(() => {
      if (quitting) return;
      dialog.showErrorBox("无法启动工作台", "请检查受管运行时及桌面安装，再重新打开 omp-bot。");
      app.quit();
    });
}
