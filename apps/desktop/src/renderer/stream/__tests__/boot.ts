import type { Desktop } from '../../../shared/desktop';
import { boot } from '../../store';

let ready: Promise<void> | undefined;

/** 给跨模块的冷开渲染初始化真实工作台，只挂载读屏、主题与历史所需的隔离宿主。 */
export function bootTestWorkbench() {
  return ready ??= initialize();
}

async function initialize() {
  const target = new EventTarget();
  const globals = { window: target, document: { documentElement: { dataset: {} } }, matchMedia: () => ({ matches: false }) };
  const previous = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  const unsubscribe = () => () => {};
  try {
    for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
    await boot({
      prefs: { get: async () => ({ workspaces: [], unread: [], hidden: [], theme: 'light' }) },
      workspace: { current: async () => '' },
      cold: { listSessions: async () => [], models: async () => ({ models: [], magicKeywords: [] }) },
      providers: { onChange: unsubscribe },
      host: { onEvent: unsubscribe },
      window: { onForeground: unsubscribe, onSessionNoticeClick: unsubscribe, isForeground: async () => true },
    } as unknown as Desktop);
  } finally {
    target.dispatchEvent(new Event('pagehide'));
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}
