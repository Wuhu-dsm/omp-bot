import type { Desktop, DesktopColdSessionSummary, HostControlEvent, SessionNotice } from '../../../shared/desktop';
import { boot } from '../../store';

/** 可在隔离窗口内向真实工作台投递宿主事件，观察桌面通知边界。 */
interface ShellFixture {
  /** 预置的冷态会话。 */ history?: DesktopColdSessionSummary[];
  /** 观察宿主收发的通知。 */ onNotice?(id: string, notice: SessionNotice | null): void;
  /** 在窗口及订阅存活时执行交互。 */ exercise?(emit: (event: HostControlEvent) => void): Promise<void>;
}

/** 为每个壳层测试文件初始化独立的真实工作台状态。 */
export async function bootShellWorkbench({ history = [], onNotice, exercise }: ShellFixture = {}) {
  const target = Object.assign(new EventTarget(), { clearTimeout: globalThis.clearTimeout });
  const listeners = new Set<(event: HostControlEvent) => void>();
  const globals = {
    window: target,
    document: { documentElement: { dataset: {} } },
    matchMedia: () => ({ matches: false }),
  };
  const previous = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  const unsubscribe = () => () => {};
  try {
    for (const [key, value] of Object.entries(globals)) {
      Object.defineProperty(globalThis, key, { value, configurable: true });
    }
    await boot({
      prefs: {
        get: async () => ({ workspaces: [], unread: [], hidden: [], pinned: [], titles: {}, theme: 'dark', background: 'vice', sendKey: 'enter', mode: 'steer' }),
        update: async () => {},
      },
      workspace: { current: async () => 'C:/repo', repository: async () => null },
      cold: { listSessions: async () => history, readTranscript: async () => [], models: async () => ({ models: [], magicKeywords: [] }) },
      providers: { onChange: unsubscribe },
      host: { onEvent: (listener: (event: HostControlEvent) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      } },
      window: {
        onForeground: unsubscribe,
        onSessionNoticeClick: unsubscribe,
        onMaximized: unsubscribe,
        isForeground: async () => true,
        isMaximized: async () => false,
        minimize: async () => {},
        toggleMaximize: async () => {},
        close: async () => {},
        setSessionNotice: async (id: string, kind: SessionNotice | null) => { onNotice?.(id, kind); },
      },
    } as unknown as Desktop);
    await exercise?.(event => { for (const listener of listeners) listener(event); });
  } finally {
    target.dispatchEvent(new Event('pagehide'));
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}
