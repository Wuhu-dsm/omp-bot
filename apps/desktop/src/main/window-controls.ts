/** 封装主窗口最大化/全屏控制与状态推送，隔离 macOS 与其他平台差异。 */

/** 窗口最大化与全屏控制所需的最小宿主窗口接口。 */
export interface MaximizeWindowTarget {
  /** 查询窗口是否已最大化。 */ isMaximized(): boolean;
  /** 最大化窗口。 */ maximize(): void;
  /** 还原已最大化窗口。 */ unmaximize(): void;
  /** 查询窗口是否处于系统全屏。 */ isFullScreen(): boolean;
  /** 进入或退出系统全屏。 */ setFullScreen(flag: boolean): void;
  /** 查询窗口是否允许进入系统全屏。 */ isFullScreenable?(): boolean;
  /** 设置窗口是否允许进入系统全屏。 */ setFullScreenable?(flag: boolean): void;
  /** 注册窗口状态事件监听。 */ on(
    event: 'maximize' | 'unmaximize' | 'enter-full-screen' | 'leave-full-screen',
    listener: () => void,
  ): unknown;
  /** 注销窗口状态事件监听。 */ off(
    event: 'maximize' | 'unmaximize' | 'enter-full-screen' | 'leave-full-screen',
    listener: () => void,
  ): unknown;
  /** 渲染进程通信句柄。 */ webContents: {
    /** 查询渲染进程是否已销毁。 */ isDestroyed(): boolean;
    /** 向渲染进程推送窗口最大化/全屏状态。 */ send(channel: 'window:maximized', maximized: boolean): void;
  };
}

/** 构造窗口最大化/全屏控制逻辑，并绑定对应平台的窗口状态推送。 */
export function createWindowMaximizeControls(
  win: MaximizeWindowTarget,
  platform: NodeJS.Platform = process.platform,
) {
  const mac = platform === 'darwin';
  const isMaximized = () => (mac ? win.isFullScreen() : win.isMaximized());
  const toggleMaximize = () => {
    if (mac) {
      if (win.isFullScreenable && !win.isFullScreenable()) win.setFullScreenable?.(true);
      win.setFullScreen(!win.isFullScreen());
      return;
    }
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  };
  const publish = () => {
    if (!win.webContents.isDestroyed()) win.webContents.send('window:maximized', isMaximized());
  };
  const events = mac
    ? (['enter-full-screen', 'leave-full-screen'] as const)
    : (['maximize', 'unmaximize'] as const);
  for (const event of events) win.on(event, publish);
  const dispose = () => {
    for (const event of events) win.off(event, publish);
  };
  return { isMaximized, toggleMaximize, dispose };
}
