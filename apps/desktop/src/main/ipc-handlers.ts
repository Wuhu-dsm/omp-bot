/** 只有主窗口的主帧可调用已注册操作。路径权限来自目录选择器、当前目录和宿主索引。 */
import { app, clipboard, dialog, ipcMain, type BrowserWindow } from 'electron';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { HostError, type HostControlFacade } from '@omp-bot/host-core';
import type { Desktop, Preferences, Registration } from '../shared/desktop';
import { repository } from './catalog';
import { createProviders } from './providers';
import { deleteSessionFile } from './delete-session';
import { openPreferences } from './preferences';
import { PreviewImages } from './preview-images';
import { recordReferences, type ProviderScope } from '@omp-bot/protocol';
import { openInBrowser } from './file-browser';
import { PreviewFiles } from './preview-files';
import { installPages } from './preview-pages';
import { sampleResources } from './resources';
import { createSessionNotices } from './session-notices';
import type { WindowLifecycle } from './window-lifecycle';

/** 从预加载契约推导请求和返回类型，订阅和 File 对象不跨 IPC。 */
type Handlers = {
  [Group in keyof Desktop]: {
    [Method in keyof Desktop[Group] as Desktop[Group][Method] extends (...args: never[]) => Promise<unknown>
      ? Method : never]: Desktop[Group][Method];
  }
};

/** 为单窗口安装控制面并返回退订函数。 */
export function bindDesktop(win: BrowserWindow, host: HostControlFacade, agentDir: string,
  lifecycle: WindowLifecycle, workerExecutable: string) {
  const notices = createSessionNotices(win, lifecycle.show);
  const prefs = openPreferences(join(app.getPath('userData'), 'preferences.json'));
  const directories = new Set([process.cwd(), ...prefs.current.workspaces]);
  const sessions = new Map<string, { cwd: string; sessionId?: string }>();
  const images = new PreviewImages(agentDir);
  const files = new PreviewFiles();
  const pages = installPages(win);
  const awaiting = new Map<string, { tabId: string; epoch: number }>();
  // 无项目不是启动目录的别名。以应用数据目录中的独立子目录承接相对路径，退出不删用户文件。
  const scratch = join(app.getPath('userData'), 'workspaces');
  const unassigned = (cwd: string) => dirname(cwd) === scratch && basename(cwd).startsWith('chat-');
  function displayProject<T extends { cwd: string }>(session: T) {
    return unassigned(session.cwd) ? { ...session, cwd: '' } : session;
  }
  const checkedDirectory = (cwd: string) => {
    if (!cwd) throw new Error('请先选择工作区');
    const path = resolve(cwd);
    if (!directories.has(path)) throw new Error('请先添加该工作区');
    return path;
  };
  let temporary: Promise<string> | undefined;
  function temporaryWorkspace() {
    temporary ??= mkdir(scratch, { recursive: true }).then(() => mkdtemp(join(scratch, 'chat-')));
    return temporary;
  }
  async function register({ cwd, tabId, sessionPath }: Registration) {
    let workspace: string;
    if (sessionPath) {
      const indexed = sessions.get(sessionPath)?.cwd;
      if (!indexed || (cwd ? checkedDirectory(cwd) !== indexed : !unassigned(indexed))) {
        throw new Error('会话不属于该工作区');
      }
      workspace = indexed;
    } else if (cwd === '') {
      const selected = temporaryWorkspace();
      temporary = undefined;
      workspace = await selected;
    } else workspace = checkedDirectory(cwd);
    return host.registerTab({ cwd: workspace, tabId, sessionPath });
  }
  async function resolveWorkspace({ cwd, tabId, sessionPath }: ProviderScope) {
    const tab = tabId && host.listTabs().find(item => item.tabId === tabId);
    const known = tab ? tab.cwd : sessionPath ? sessions.get(sessionPath)?.cwd : undefined;
    if (tabId || sessionPath) {
      if (!known || (cwd ? resolve(cwd) !== known : !unassigned(known))) throw new Error('会话工作区无效');
      return known;
    }
    return cwd !== '' ? checkedDirectory(cwd) : temporaryWorkspace();
  }
  const providers = createProviders(win, host, workerExecutable, agentDir, resolveWorkspace);
  const actions: Handlers = {
    providers: providers.actions,
    window: {
      minimize: async () => win.minimize(),
      toggleMaximize: async () => win.isMaximized() ? win.unmaximize() : win.maximize(),
      close: async () => win.close(), isMaximized: async () => win.isMaximized(),
      isForeground: async () => lifecycle.isForeground(),
      setSessionNotice: async (id, kind) => notices.set(id, kind),
      copyText: async text => {
        if (typeof text !== 'string') throw new Error('待复制内容无效');
        await clipboard.writeText(text);
      },
    },
    prefs: {
      get: async () => prefs.current,
      update: async patch => {
        const clean: Partial<Preferences> = {};
        if (patch.recentProject) clean.recentProject = checkedDirectory(patch.recentProject);
        if (Array.isArray(patch.unread) && patch.unread.every(path => typeof path === 'string')) {
          clean.unread = [...new Set(patch.unread)];
        }
        const hidden = patch.hiddenUsageProviders;
        if (Array.isArray(hidden) && hidden.every(id => typeof id === 'string')) {
          clean.hiddenUsageProviders = [...new Set(hidden)];
        }
        const { defaultModel } = patch;
        if (typeof defaultModel?.provider === 'string' && typeof defaultModel.id === 'string') {
          clean.defaultModel = { provider: defaultModel.provider, id: defaultModel.id };
        }
        for (const key of ['theme', 'sendKey', 'mode', 'titles', 'hidden', 'pinned'] as const) {
          if (key in patch) Object.assign(clean, { [key]: patch[key] });
        }
        prefs.save(clean);
      },
    },
    workspace: {
      current: async () => process.cwd(),
      pickDirectory: async () => {
        const result = await dialog.showOpenDialog(win, { title: '添加工作区', properties: ['openDirectory'] });
        if (result.canceled) return null;
        const cwd = resolve(result.filePaths[0]);
        directories.add(cwd);
        if (!prefs.current.workspaces.includes(cwd)) prefs.save({ workspaces: [cwd, ...prefs.current.workspaces] });
        return cwd;
      },
      repository: async cwd => {
        const repo = await repository(checkedDirectory(cwd));
        for (const tree of repo?.trees ?? []) directories.add(tree.cwd);
        return repo;
      },
      resources: () => sampleResources(host.listTabs()),
      existingFiles: (chatId, paths) => files.existing(chatId, paths),
      previewFile: target => files.read(target),
      openInBrowser: async target => openInBrowser((await files.locate(target)).path),
      mountPage: async (html, target) => pages.mount(html, target ? (await files.locate(target)).path : undefined),
      releasePage: async url => pages.release(url),
    },
    cold: {
      listSessions: async () => {
        const list = await host.listColdSessions({ limit: 0 });
        for (const { cwd, sessionPath, sessionId } of list) {
          if (!unassigned(cwd)) directories.add(resolve(cwd));
          sessions.set(sessionPath, { cwd: resolve(cwd), sessionId });
        }
        return list.map(displayProject);
      },
      searchSessions: async query => (await host.searchColdSessions(query, sessions.size))
        .map(hit => ({ ...hit, session: displayProject(hit.session) })),
      readTranscript: async path => {
        const indexed = sessions.get(path);
        if (!indexed) throw new Error('该会话不在本地历史中');
        const entries = await host.readColdTranscript(path);
        const session = files.session(path, indexed.cwd, path, indexed.sessionId);
        for (const entry of entries) {
          if (entry.role === 'assistant') recordReferences(entry.text, session.paths);
          if (!entry.recording) continue;
          session.bindLinks(entry.recording.linkedFiles);
          for (const item of entry.recording.activities) if (item.event) {
            images.record(item.event);
            session.record(item.event);
          }
        }
        return entries;
      },
      deleteSession: async path => {
        if (!sessions.has(path)) throw new Error('该会话不在本地历史中');
        const target = resolve(path);
        const owner = host.listTabs().find(tab => tab.sessionPath && resolve(tab.sessionPath) === target);
        if (owner?.isStreaming) throw new Error('请先停止当前任务');
        if (owner) await host.closeTab(owner.tabId);
        await deleteSessionFile(agentDir, target);
        sessions.delete(path);
      },
      readImage: ref => images.load(ref),

      saveImage: ref => images.save(ref, async extensions => {
        const result = await dialog.showSaveDialog(win, {
          title: '保存生成的图片',
          defaultPath: `生成图片.${extensions[0]}`,
          buttonLabel: '保存',
          filters: [{ name: '图片', extensions: [...extensions] }],
          properties: ['showOverwriteConfirmation'],
        });
        return result.canceled ? null : result.filePath;
      }),
      models: scope => providers.models(scope ?? { cwd: process.cwd() }),
    },
    host: {
      registerTab: register,
      activateTab: id => host.activateTab(id),
      listTabs: async () => host.listTabs(),
      sleepTab: async id => {
        if (host.listTabs().find(t => t.tabId === id)?.isStreaming) throw new Error('请先停止当前任务');
        await host.sleepTab(id);
      },
      closeTab: id => host.closeTab(id),
      initSession: async (id, { provider, modelId, fork }) => {
        const tab = host.listTabs().find(t => t.tabId === id);
        if (!tab) throw new Error('请先登记会话');
        if (fork) {
          const source = sessions.get(fork.sourcePath)?.cwd;
          if (tab.sessionPath || !source || (source !== tab.cwd && !(unassigned(source) && unassigned(tab.cwd)))) {
            throw new Error('分支来源不属于该工作区');
          }
        }
        const state = await host.initSession(id, { provider, modelId, ephemeral: false, sessionPath: tab.sessionPath ?? undefined,
          fork, trustedProviders: providers.paths(tab.cwd) });
        if (state.sessionFile && state.sessionId) {
          sessions.set(state.sessionFile, { cwd: tab.cwd, sessionId: state.sessionId });
          files.session(id, tab.cwd, state.sessionFile, state.sessionId);
        }
        return state;
      },
      sendPrompt: async (id, params) => { await host.sendPrompt(id, params); },
      abortSession: async id => { await host.abortSession(id); },
      listModels: id => host.listModels(id),
      previewContext: (id, query) => host.previewContext(id, query),
      respondUi: async (id, epoch, requestId, response) => {
        const route = awaiting.get(requestId);
        if (route?.tabId !== id || route.epoch !== epoch) return false;
        awaiting.delete(requestId);
        return host.respondUi(requestId, response);
      },
    },
  };
  for (const [group, methods] of Object.entries(actions)) {
    for (const [name, invoke] of Object.entries(methods)) {
      const channel = `${group}:${name}`;
      const handle = async (event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent, ...args: unknown[]) => {
        try {
          if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) throw new Error('无权访问工作台');
          return { value: await invoke(...args) };
        } catch (err) {
          const code = err instanceof HostError ? err.code : 'DESKTOP_ERROR';
          const message = err instanceof Error ? err.message : '工作台操作失败';
          return { error: { code, message } };
        }
      };
      // invoke 的响应可越过已发出的 host:event。主请求与插话同样走有序消息，防止提前清理本轮。
      if (channel === 'host:sendPrompt') {
        ipcMain.on(channel, async (event, seq: number, ...args) => {
          const result = await handle(event, ...args);
          if (!event.sender.isDestroyed()) event.reply(`host:promptResult:${seq}`, result);
        });
      } else ipcMain.handle(channel, handle);
    }
  }
  win.on('maximize', () => win.webContents.send('window:maximized', true));
  win.on('unmaximize', () => win.webContents.send('window:maximized', false));
  const unsubscribe = host.subscribe(event => {
    if (event.kind === 'ui_request' && !event.request.fireAndForget) {
      awaiting.set(event.requestId, { tabId: event.tabId, epoch: event.runtimeEpoch });
    } else if (event.kind === 'tab_status' || (event.kind === 'session_event' && event.event.type === 'agent_end')) {
      for (const [key, origin] of awaiting) if (origin.tabId === event.tabId) awaiting.delete(key);
    }
    if (event.kind === 'tab_status') {
      if (event.tab.sessionPath && !sessions.has(event.tab.sessionPath)) sessions.set(event.tab.sessionPath, { cwd: event.tab.cwd });
      files.session(event.tabId, event.tab.cwd, event.tab.sessionPath);
    } else if (event.kind === 'session_event') {
      images.record(event.event);
      files.record(event.tabId, event.event);
    }
    if (!win.webContents.isDestroyed()) win.webContents.send('host:event', event);
  });
  return () => {
    unsubscribe();
    notices.dispose();
    return providers.dispose();
  };
}
