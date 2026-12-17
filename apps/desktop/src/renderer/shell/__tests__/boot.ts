import type { Desktop } from '../../../shared/desktop';
import { boot } from '../../store';

/** 为每个壳层测试文件初始化独立的真实工作台状态。 */
export function bootShellWorkbench() {
  return initialize();
}

async function initialize() {
  const target = new EventTarget();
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
      prefs: { get: async () => ({ workspaces: [], unread: [], hidden: [], pinned: [], titles: {}, theme: 'dark', background: 'vice', sendKey: 'enter', mode: 'steer' }) },
      workspace: { current: async () => 'C:/repo', repository: async () => null },
      cold: { listSessions: async () => [], models: async () => ({ models: [], magicKeywords: [] }) },
      providers: { onChange: unsubscribe },
      host: { onEvent: unsubscribe },
      window: {
        onForeground: unsubscribe,
        onSessionNoticeClick: unsubscribe,
        onMaximized: unsubscribe,
        isForeground: async () => true,
        isMaximized: async () => false,
        minimize: async () => {},
        toggleMaximize: async () => {},
        close: async () => {},
        setSessionNotice: async () => {},
      },
    } as unknown as Desktop);
  } finally {
    target.dispatchEvent(new Event('pagehide'));
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}
