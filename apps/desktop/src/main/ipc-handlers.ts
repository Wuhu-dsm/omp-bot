/** 只有主窗口的主帧可调用已注册操作。路径权限来自目录选择器、当前目录和宿主索引。 */
import { app, clipboard, dialog, ipcMain, shell, type BrowserWindow } from 'electron';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { HostError, type HostControlFacade } from '@omp-bot/host-core';
import type { Desktop, Registration } from '../shared/desktop';
import { worktreeBridge } from './worktree-bridge';
import { runWorktree } from './worktree-worker';
import { createProviders } from './providers';
import { createCustomProviderActions, createTabAssetResolver, handlePlanSave } from './ipc-extras';
import { createLocalTerminals } from './local-terminal';
import { createInputs } from './inputs';
import { runAdvisorSettings, runAgentSettings } from './agent-settings';
import { deleteSessionFile } from './delete-session';
import { openPreferences, sanitizePreferencesPatch } from './preferences';
import { PreviewImages } from './preview-images';
import { recordReferences, type ProviderScope } from '@omp-bot/protocol';
import { openInBrowser } from './file-browser';
import { PreviewFiles } from './preview-files';
import { installPages } from './preview-pages';
import { sampleResources } from './resources';
import { readGitFileDiff, readGitReviewSummary } from './git-review';
import { createSessionNotices } from './session-notices';
import { allowedRoot, listWorkspace, readWorkspaceText } from './workspace-browse';
import { createBrowserPanel } from './browser-panel';
import { BROWSER_HOME } from './external-links';
import { createUsageStats } from './usage-stats';
import { createWindowMaximizeControls } from './window-controls';
import { createWorkspaceDirectoryActions, recordPickedDirectory } from './workspace-directory-actions';
import type { WindowLifecycle } from './window-lifecycle';

/** 从预加载契约推导请求和返回类型，订阅和 File 对象不跨 IPC。 */
type Handlers = {
  [Group in keyof Desktop]: Group extends 'input' ? ReturnType<typeof createInputs>['actions'] : {
    [Method in keyof Desktop[Group] as Desktop[Group][Method] extends (...args: never[]) => Promise<unknown>
      ? Method : never]: Desktop[Group][Method];
  }
};

/** 为单窗口安装控制面并返回退订函数。 */
export function bindDesktop(win: BrowserWindow, host: HostControlFacade, agentDir: string,
  lifecycle: WindowLifecycle, workerExecutable: string, nativesDir?: string) {
  const notices = createSessionNotices(win, lifecycle.show);
  const prefs = openPreferences(join(app.getPath('userData'), 'preferences.json'));
  if (prefs.current.computer) void host.setComputer(prefs.current.computer);
  const directories = new Set([process.cwd(), ...prefs.current.workspaces]);
  const sessions = new Map<string, { cwd: string; sessionId?: string }>();
  const images = new PreviewImages(agentDir);
  const files = new PreviewFiles();
  const pages = installPages(win);
  const browser = createBrowserPanel(win);
  const browseRoots = () => {
    const roots = [...directories];
    for (const session of sessions.values()) roots.push(resolve(session.cwd));
    return roots;
  };
  const awaiting = new Map<string, { tabId: string; epoch: number }>();
  // 无项目不是启动目录的别名。以应用数据目录中的独立子目录承接相对路径，退出不删用户文件。
  const scratch = join(app.getPath('userData'), 'workspaces');
  const unassigned = (cwd: string) => dirname(cwd) === scratch && basename(cwd).startsWith('chat-');
  const canonicalDirectory = (target: string) => {
    if (process.platform === 'win32') {
      const lower = target.toLowerCase();
      for (const existing of directories) if (existing.toLowerCase() === lower) return existing;
    }
    return target;
  };
  function displayProject<T extends { cwd: string }>(session: T): T & { projectCwd?: string } {
    if (unassigned(session.cwd)) return { ...session, cwd: '' };
    const parent = worktrees.parentOf(resolve(session.cwd));
    return parent ? { ...session, projectCwd: canonicalDirectory(parent) } : session;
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
    worktrees.operations.assertAvailable(workspace);
    return host.registerTab({ cwd: workspace, tabId, sessionPath });
  }
  async function resolveWorkspace({ cwd, tabId, sessionPath }: ProviderScope) {
    const tab = tabId && host.listTabs().find(item => item.tabId === tabId);
    if (tabId && (!tab || sessionPath && tab.sessionPath !== sessionPath)) throw new Error('会话归属已变化');
    const known = tab ? tab.cwd : sessionPath ? sessions.get(sessionPath)?.cwd : undefined;
    if (tabId || sessionPath) {
      if (!known || (cwd ? resolve(cwd) !== known : !unassigned(known))) throw new Error('会话工作区无效');
      return known;
    }
    return cwd !== '' ? checkedDirectory(cwd) : temporaryWorkspace();
  }
  const providers = createProviders(win, host, workerExecutable, agentDir, resolveWorkspace, nativesDir);
  const inputs = createInputs(win, resolveWorkspace, workerExecutable, agentDir);
  const usageStats = createUsageStats(workerExecutable, agentDir);
  const resolveTerminalCwd = (chatId: string, requestedCwd: string): string => {
    const tab = host.listTabs().find(item => item.tabId === chatId);
    if (tab?.cwd) return tab.cwd;
    if (requestedCwd) {
      const resolved = resolve(requestedCwd);
      if (directories.has(resolved) || [...sessions.values()].some(s => s.cwd === resolved)) return resolved;
    }
    return process.cwd();
  };
  const terminals = createLocalTerminals(win, workerExecutable, nativesDir, resolveTerminalCwd);
  const worktrees = worktreeBridge({
    dataDir: app.getPath('userData'), host, directories, sessions, checkedDirectory, prefs, moveDraft: inputs.moveDraft,
    run: (cwd, request) => runWorktree(win, workerExecutable, agentDir, cwd, request),
  });
  const preparing = new Set<string>();
  const resolveTabAssets = createTabAssetResolver(host, preparing, unassigned, (scope, assets) => inputs.resolve(scope, assets));
  const maximizeControls = createWindowMaximizeControls(win);
  const directoryActions = createWorkspaceDirectoryActions({
    checkedDirectory, prefs, showItemInFolder: target => shell.showItemInFolder(target),
  });
  const actions: Handlers = {
    providers: providers.actions,
    input: inputs.actions,
    window: {
      minimize: async () => win.minimize(),
      toggleMaximize: async () => maximizeControls.toggleMaximize(),
      close: async () => win.close(), isMaximized: async () => maximizeControls.isMaximized(),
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
        const clean = sanitizePreferencesPatch(patch, checkedDirectory);
        prefs.save(clean);
        if (clean.computer) await host.setComputer(clean.computer);
      },
    },
    workspace: {
      current: async () => process.cwd(),
      agentSettings: async (cwd, change, scope) => runAgentSettings(workerExecutable, agentDir,
        await resolveWorkspace({ cwd, tabId: scope?.tabId, sessionPath: scope?.sessionPath }), change),
      advisorSettings: async (scope, change) => runAdvisorSettings(workerExecutable, agentDir,
        await resolveWorkspace(scope), change, host, scope.tabId),
      pickDirectory: async () => {
        const result = await dialog.showOpenDialog(win, { title: '添加工作区', properties: ['openDirectory'] });
        if (result.canceled) return null;
        const cwd = resolve(result.filePaths[0]);
        recordPickedDirectory(cwd, directories, prefs);
        return cwd;
      },
      ...directoryActions,
      ...worktrees.actions,
      gitDiffSummary: async (scope, mode, baseRef) => readGitReviewSummary(await resolveWorkspace(scope), mode, baseRef),
      gitFileDiff: async (scope, path, mode, baseRef, oldPath) =>
        readGitFileDiff(await resolveWorkspace(scope), path, mode, baseRef, oldPath),
      resources: () => sampleResources(host.listTabs()),
      existingFiles: (chatId, paths) => files.existing(chatId, paths),
      previewFile: target => files.read(target),
      openInBrowser: async target => openInBrowser((await files.locate(target)).path),
      mountPage: async (html, target) => pages.mount(html, target ? (await files.locate(target)).path : undefined),
      releasePage: async url => pages.release(url),
      listEntries: (cwd: string, dir?: string) => listWorkspace(allowedRoot(cwd, browseRoots()), dir ?? ''),
      readEntry: (cwd: string, file: string) => readWorkspaceText(allowedRoot(cwd, browseRoots()), file),
      browserShow: async (bounds: { x: number; y: number; width: number; height: number }, url?: string) => {
        browser.show(bounds, url || BROWSER_HOME);
      },
      browserHide: async () => { browser.hide(); },
    },
    cold: {
      listSessions: async () => {
        const list = await host.listColdSessions({ limit: 0 });
        for (const { cwd, sessionPath, sessionId } of list) {
          if (!unassigned(cwd)) {
            const resolved = resolve(cwd);
            directories.add(resolved);
            const parent = worktrees.parentOf(resolved);
            if (parent) directories.add(canonicalDirectory(parent));
          }
          sessions.set(sessionPath, { cwd: resolve(cwd), sessionId });
        }
        return list.map(displayProject);
      },
      searchSessions: async query => {
        // 避免尚未列举历史时传入 0 导致直接空返，或超大会话库时击穿检索上限。
        const limit = Math.min(Math.max(sessions.size, 50), 200);
        return (await host.searchColdSessions(query, limit))
          .map(hit => ({ ...hit, session: displayProject(hit.session) }));
      },
      readTranscript: async path => {
        const indexed = sessions.get(path);
        if (!indexed) throw new Error('该会话不在本地历史中');
        const entries = await host.readColdTranscript(path);
        const session = files.session(path, indexed.cwd, path, indexed.sessionId);
        for (const entry of entries) {
          if (entry.role === 'assistant') recordReferences(entry.text, session.paths);
          if (!entry.recording) continue;
          session.bindLinks(entry.recording.linkedFiles);
          session.registerInputs(entry.recording.inputs);
          for (const item of entry.recording.activities) if (item.event) {
            images.record(item.event, path);
            session.record(item.event);
          }
        }
        return entries;
      },
      deleteSession: async path => {
        const session = sessions.get(path);
        if (!session) throw new Error('该会话不在本地历史中');
        worktrees.operations.assertAvailable(session.cwd);
        const target = resolve(path);
        const owner = host.listTabs().find(tab => tab.sessionPath && resolve(tab.sessionPath) === target);
        if (owner?.isStreaming) throw new Error('请先停止当前任务');
        if (owner) await host.closeTab(owner.tabId);
        await deleteSessionFile(agentDir, target, session.sessionId);
        sessions.delete(path);
        images.clearEval(path);
      },
      readImage: (ref, scope) => images.load(ref, scope),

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
      closeTab: async id => { await terminals.actions.closeChat(id); await host.closeTab(id); },
      initSession: async (id, { provider, modelId, fork, localOnly }) => {
        const tab = host.listTabs().find(t => t.tabId === id);
        if (!tab) throw new Error('请先登记会话');
        if (fork) {
          const source = sessions.get(fork.sourcePath)?.cwd;
          if (tab.sessionPath || !source || (source !== tab.cwd && !(unassigned(source) && unassigned(tab.cwd)))) {
            throw new Error('分支来源不属于该工作区');
          }
        }
        const state = await host.initSession(id, { provider, modelId, ephemeral: false, sessionPath: tab.sessionPath ?? undefined,
          fork, localOnly: localOnly === true, trustedProviders: providers.paths(tab.cwd) });
        if (state.sessionFile && state.sessionId) {
          sessions.set(state.sessionFile, { cwd: tab.cwd, sessionId: state.sessionId });
          files.session(id, tab.cwd, state.sessionFile, state.sessionId);
        }
        return state;
      },
      sendPrompt: async (id, { assets, attachments, imagePositions, imageAnchors, ...params }) => {
        if (attachments !== undefined || imagePositions !== undefined) throw new Error('请使用当前工作区的附件');
        const verified = await resolveTabAssets(id, assets, params.message, imageAnchors);
        await host.sendPrompt(id, { ...params, ...verified });
        if (assets?.length) void inputs.releaseSnapshots(assets.map(item => item.id));
      },
      abortSession: async id => { preparing.delete(id); await host.abortSession(id); },
      controlSubagent: (id, epoch, command) => host.controlSubagent(id, epoch, command),
      cloneBranch: async (id, epoch, params) => {
        const tab = host.listTabs().find(item => item.tabId === id);
        if (!tab) throw new Error('未找到目标会话');
        const result = await host.cloneBranch(id, epoch, params);
        sessions.set(result.sessionPath, { cwd: tab.cwd, sessionId: result.sessionId });
        return result;
      },
      planEnter: (id, params) => host.planEnter(id, params),
      planExit: id => host.planExit(id),
      planUpdateDraft: (id, params) => host.planUpdateDraft(id, params),
      planReviewResolve: (id, params) => host.planReviewResolve(id, params),
      planSave: (id, params) => handlePlanSave(win, host, id, params),
      preciseToggle: (id, params) => host.preciseToggle(id, params),
      goalAction: async (id, { assets, attachments, imagePositions, imageAnchors, ...params }) => {
        if (attachments !== undefined || imagePositions !== undefined) throw new Error('请使用当前工作区的附件');
        const verified = params.op === 'guided' ? await resolveTabAssets(id, assets, params.initialPrompt ?? '', imageAnchors) : undefined;
        const result = await host.goalAction(id, verified ? { ...params, ...verified } : params);
        // 内核完成附件准备才回执；不等待访谈首轮答复。
        if (verified?.attachments && assets?.length) void inputs.releaseSnapshots(assets.map(item => item.id));
        return result;
      },
      pauseSet: (id, params) => host.pauseSet(id, params),
      scheduleList: id => host.scheduleList(id),
      scheduleAdd: (id, params) => host.scheduleAdd(id, params),
      scheduleCancel: (id, params) => host.scheduleCancel(id, params),
      scheduleRunNow: (id, params) => host.scheduleRunNow(id, params),
      listSessionJobs: (id, display) => host.listSessionJobs(id, { display }),
      inspectSessionJob: ref => host.inspectSessionJob(ref),
      cancelSessionJob: ref => host.cancelSessionJob(ref),
      listProjectServices: (id, epoch) => host.listProjectServices(id, epoch),
      stopProjectService: (id, epoch, item) => host.stopProjectService(id, epoch, item),
      readProjectServiceLogs: (id, epoch, params) => host.readProjectServiceLogs(id, epoch, params),
      terminalWrite: (id, epoch, params) => host.terminalWrite(id, epoch, params),
      terminalResize: (id, epoch, params) => host.terminalResize(id, epoch, params),
      terminalKill: (id, epoch, params) => host.terminalKill(id, epoch, params),
      listModels: id => host.listModels(id),
      previewContext: (id, query) => host.previewContext(id, query),
      respondUi: async (id, epoch, requestId, response) => {
        const route = awaiting.get(requestId);
        if (route?.tabId !== id || route.epoch !== epoch) return false;
        awaiting.delete(requestId);
        return host.respondUi(requestId, response);
      },
    },
    terminal: terminals.actions,
    customProviders: createCustomProviderActions(
      agentDir,
      () => providers.invalidate(),
      () => providers.models({ cwd: process.cwd() }),
    ),
    usageStats,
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
  const onReload = () => {
    pages.clear();
    files.clear();
    images.clear();
    awaiting.clear();
    preparing.clear();
    inputs.reset();
    void terminals.dispose();
    browser.dispose();
  };
  win.webContents.on('did-start-loading', onReload);
  const unsubscribe = host.subscribe(event => {
    if (event.kind === 'ui_request' && !event.request.fireAndForget) {
      awaiting.set(event.requestId, { tabId: event.tabId, epoch: event.runtimeEpoch });
    } else if (event.kind === 'session_event' && event.event.type === 'ui_cancelled' && event.event.requestId) {
      const route = awaiting.get(event.event.requestId);
      if (route?.tabId === event.tabId && route.epoch === event.runtimeEpoch) awaiting.delete(event.event.requestId);
    } else if (event.kind === 'tab_status' || (event.kind === 'session_event' && event.event.type === 'agent_end')) {
      for (const [key, origin] of awaiting) if (origin.tabId === event.tabId) awaiting.delete(key);
    }
    if (event.kind === 'tab_status') {
      if (event.tab.sessionPath && !sessions.has(event.tab.sessionPath)) sessions.set(event.tab.sessionPath, { cwd: event.tab.cwd });
      files.session(event.tabId, event.tab.cwd, event.tab.sessionPath);
    } else if (event.kind === 'session_event') {
      const imageSession = event.event.type === 'tool_end' && event.event.toolName === 'eval'
        ? host.listTabs().find(tab => tab.tabId === event.tabId)?.sessionPath ?? event.tabId : undefined;
      images.record(event.event, imageSession);
      files.record(event.tabId, event.event);
    }
    if (!win.webContents.isDestroyed()) win.webContents.send('host:event', event);
  });
  return () => {
    maximizeControls.dispose();
    win.webContents.off('did-start-loading', onReload);
    unsubscribe();
    notices.dispose();
    preparing.clear();
    pages.clear();
    files.clear();
    images.clear();
    return terminals.dispose().finally(() => providers.dispose()).finally(() => host.dispose()).finally(() => inputs.dispose());
  };
}
