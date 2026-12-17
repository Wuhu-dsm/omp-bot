import { describe, expect, test } from 'bun:test';
import type { Desktop, Preferences } from '../shared/desktop';
import { defaultProjectName, displayProjectName, orderProjects } from './project-actions';
import { boot, useWorkbench } from './store';

async function bootWithProjects(options: {
  current?: string;
  prefs?: Partial<Preferences>;
  history?: Array<{ cwd: string; sessionPath: string; title: string; updatedAtMs: number; projectCwd?: string }>;
  onUpdatePrefs?: (patch: Partial<Preferences>) => void;
  onReveal?: (cwd: string) => Promise<void>;
  onRemove?: (cwd: string) => Promise<void>;
  onPick?: () => Promise<string | null>;
}) {
  const target = new EventTarget();
  const globals = {
    window: target,
    document: { documentElement: { dataset: {} } },
    matchMedia: () => ({ matches: false }),
  };
  const previous = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  const unsubscribe = () => () => {};
  const prefs: Preferences = {
    theme: 'dark',
    background: 'vice',
    sendKey: 'enter',
    mode: 'steer',
    workspaces: [],
    pinnedProjects: [],
    projectNames: {},
    hiddenProjects: [],
    titles: {},
    pinned: [],
    hidden: [],
    unread: [],
    ...options.prefs,
  };
  try {
    for (const [key, value] of Object.entries(globals)) {
      Object.defineProperty(globalThis, key, { value, configurable: true });
    }
    await boot({
      prefs: {
        get: async () => prefs,
        update: async (patch: Partial<Preferences>) => {
          Object.assign(prefs, patch);
          options.onUpdatePrefs?.(patch);
        },
      },
      workspace: {
        current: async () => options.current ?? '/work/alpha',
        repository: async () => null,
        pickDirectory: async () => (options.onPick ? options.onPick() : null),
        revealDirectory: async (cwd: string) => { await options.onReveal?.(cwd); },
        removeDirectory: async (cwd: string) => { await options.onRemove?.(cwd); },
      },
      cold: {
        listSessions: async () => options.history ?? [],
        models: async () => ({ models: [], magicKeywords: [] }),
      },
      providers: { onChange: unsubscribe },
      host: { onEvent: unsubscribe, closeTab: async () => {} },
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

describe('project-actions', () => {
  test('orderProjects 将置顶项目排在前列并保留未置顶项原有顺序', () => {
    const list = [
      { cwd: '/a', name: 'a' },
      { cwd: '/b', name: 'b' },
      { cwd: '/c', name: 'c' },
    ];
    expect(orderProjects(list, ['/c', '/a']).map(p => p.cwd)).toEqual(['/c', '/a', '/b']);
    expect(displayProjectName('/a/demo', { '/a/demo': '自定义名' })).toBe('自定义名');
    expect(displayProjectName('/a/demo', { '/a/demo': '   ' })).toBe('demo');
    expect(defaultProjectName('/a/demo')).toBe('demo');
  });

  test('支持项目置顶、自定义别名与恢复默认、访达定位以及安全移除并切换当前项目', async () => {
    const prefPatches: Array<Partial<Preferences>> = [];
    const revealed: string[] = [];
    const removed: string[] = [];
    let nextPicked: string | null = '/work/alpha';

    await bootWithProjects({
      current: '/work/alpha',
      prefs: { workspaces: ['/work/beta'], hiddenProjects: ['/work/hidden-old'] },
      history: [
        { cwd: '/work/alpha', sessionPath: '/sessions/s1.jsonl', title: '会话一', updatedAtMs: 1_700_000_000_000 },
        { cwd: '/work/hidden-old', sessionPath: '/sessions/s-old.jsonl', title: '旧会话', updatedAtMs: 1_700_000_000_000 },
      ],
      onUpdatePrefs: patch => prefPatches.push(patch),
      onReveal: async cwd => { revealed.push(cwd); },
      onRemove: async cwd => { removed.push(cwd); },
      onPick: async () => nextPicked,
    });

    // 启动时已隐藏的项目不应复活
    expect(useWorkbench.getState().projects.map(p => p.cwd)).toEqual(['/work/alpha', '/work/beta']);

    // 1. 置顶 beta，beta 排到最前并持久化
    await useWorkbench.getState().togglePinProject('/work/beta');
    expect(useWorkbench.getState().projects.map(p => p.cwd)).toEqual(['/work/beta', '/work/alpha']);
    expect(useWorkbench.getState().prefs.pinnedProjects).toEqual(['/work/beta']);

    // 取消置顶 beta
    await useWorkbench.getState().togglePinProject('/work/beta');
    expect(useWorkbench.getState().prefs.pinnedProjects).toEqual([]);

    // 2. 自定义修改项目别名并同步到项目列表、当前项目及归属会话，再恢复默认名
    await useWorkbench.getState().renameProject('/work/alpha', '核心前端');
    expect(useWorkbench.getState().projects.find(p => p.cwd === '/work/alpha')?.name).toBe('核心前端');
    expect(useWorkbench.getState().project.name).toBe('核心前端');
    expect(useWorkbench.getState().chats.find(c => c.id === '/sessions/s1.jsonl')?.name).toBe('核心前端');
    expect(useWorkbench.getState().prefs.projectNames).toEqual({ '/work/alpha': '核心前端' });

    await useWorkbench.getState().renameProject('/work/alpha', '');
    expect(useWorkbench.getState().projects.find(p => p.cwd === '/work/alpha')?.name).toBe('alpha');
    expect(useWorkbench.getState().prefs.projectNames).toEqual({});

    // 3. 在访达中显示
    await useWorkbench.getState().revealProject('/work/beta');
    expect(revealed).toEqual(['/work/beta']);

    // 4. 运行中会话阻止移除项目
    useWorkbench.setState(s => ({
      chats: s.chats.map(c => c.id === '/sessions/s1.jsonl' ? { ...c, running: true } : c),
    }));
    expect(await useWorkbench.getState().removeProject('/work/alpha')).toBe(false);
    expect(removed).toEqual([]);

    // 停止运行后允许移除，且当前选中项目安全切换到剩余项目 beta
    useWorkbench.setState(s => ({
      active: '/sessions/s1.jsonl',
      chats: s.chats.map(c => c.id === '/sessions/s1.jsonl' ? { ...c, running: false } : c),
    }));
    expect(await useWorkbench.getState().removeProject('/work/alpha')).toBe(true);
    expect(removed).toEqual(['/work/alpha']);
    expect(useWorkbench.getState().projects.map(p => p.cwd)).toEqual(['/work/beta']);
    expect(useWorkbench.getState().active).toBeUndefined();
    expect(useWorkbench.getState().project.cwd).toBe('/work/beta');
    expect(useWorkbench.getState().prefs.hiddenProjects).toContain('/work/alpha');

    // 5. 通过目录选择器重新添加已移除项目后应恢复显示
    nextPicked = '/work/alpha';
    await useWorkbench.getState().pickDirectory('new');
    expect(useWorkbench.getState().projects.some(p => p.cwd === '/work/alpha')).toBe(true);
    expect(useWorkbench.getState().prefs.hiddenProjects).not.toContain('/work/alpha');
    expect(prefPatches.length).toBeGreaterThan(0);
  });
});
