/** 仅桥接具名动作；订阅端不向页面泄露 Electron 的事件对象。 */
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { Desktop } from '../shared/desktop';

function listen<T>(channel: string, cb: (value: T) => void) {
  const receive = (_: Electron.IpcRendererEvent, value: T) => cb(value);
  ipcRenderer.on(channel, receive);
  return () => ipcRenderer.off(channel, receive);
}

let promptSequence = 0;

async function call(channel: string, ...args: unknown[]) {
  let result;
  if (channel === 'host:sendPrompt') {
    const seq = ++promptSequence;
    const done = Promise.withResolvers<{ error?: { code: string; message: string }; value?: unknown }>();
    ipcRenderer.once(`host:promptResult:${seq}`, (_, response) => done.resolve(response));
    ipcRenderer.send(channel, seq, ...args);
    result = await done.promise;
  } else result = await ipcRenderer.invoke(channel, ...args);
  // 控制面依赖具体错误码区分断连与结果未知；通用桌面错误只有面向用户的原因。
  if (result.error) {
    const { code, message } = result.error;
    throw new Error(code === 'DESKTOP_ERROR' ? message : `${code}: ${message}`);
  }
  return result.value;
}

// 仅在用户触发的粘贴事件中发放一次原生格式读取权限，异步页面不能稍后重读剪贴板。
let nativePaste: { files: File[]; text: string; html: string; rich: string } | undefined;
window.addEventListener('paste', event => {
  if (!event.isTrusted || !event.clipboardData) return;
  const data = event.clipboardData;
  nativePaste = { files: Array.from(data.files), text: data.getData('text/plain'),
    html: data.getData('text/html'), rich: data.getData('application/x-omp-richtext') };
  setTimeout(() => { nativePaste = undefined; }, 0);
}, true);

const desktop: Desktop = {
  input: {
    search: (scope, query) => call('input:search', scope, query),
    pick: (scope, kind) => call('input:pick', scope, kind),
    drop: (scope, files) => call('input:drop', scope, files.map(file => webUtils.getPathForFile(file))),
    children: (scope, id) => call('input:children', scope, id),
    image: (scope, id) => call('input:image', scope, id),
    paste: async (scope, data) => {
      const native = nativePaste;
      nativePaste = undefined;
      if (!native) return call('input:paste', scope, data);
      const { files, ...snapshot } = native;
      const paths: string[] = [];
      const bytes = [];
      let size = 0;
      for (const file of files) {
        const path = webUtils.getPathForFile(file);
        if (path) paths.push(path);
        else {
          size += file.size;
          if (size > 64 * 1024 * 1024) throw new Error('粘贴的文件总大小不能超过 64 MB');
          bytes.push({ name: file.name, mime: file.type, bytes: new Uint8Array(await file.arrayBuffer()) });
        }
      }
      return call('input:paste', scope, { ...snapshot, files: bytes }, { paths, readRich: true });
    },
    copy: (scope, text, files, imageAnchors) => call('input:copy', scope, text, files, imageAnchors),
  },
  providers: {
    catalog: scope => call('providers:catalog', scope),
    usage: (scope, refresh) => call('providers:usage', scope, refresh),
    detail: (scope, id) => call('providers:detail', scope, id),
    refresh: (scope, id) => call('providers:refresh', scope, id),
    login: (scope, id, operation) => call('providers:login', scope, id, operation),
    next: operation => call('providers:next', operation),
    answer: (operation, question, value) => call('providers:answer', operation, question, value),
    link: (operation, action) => call('providers:link', operation, action),
    cancel: operation => call('providers:cancel', operation),
    logout: (scope, id, credentialId, remote) => call('providers:logout', scope, id, credentialId, remote),
    prefer: (scope, id, credentialId) => call('providers:prefer', scope, id, credentialId),
    trust: (scope, path, enabled) => call('providers:trust', scope, path, enabled),
    close: scope => call('providers:close', scope),
    onChange: cb => listen('providers:change', cb),
  },
  window: {
    minimize: () => call('window:minimize'),
    toggleMaximize: () => call('window:toggleMaximize'),
    close: () => call('window:close'),
    isMaximized: () => call('window:isMaximized'),
    onMaximized: cb => listen('window:maximized', cb),
    isForeground: () => call('window:isForeground'),
    onForeground: cb => listen('window:foreground', cb),
    setSessionNotice: (id, kind) => call('window:setSessionNotice', id, kind),
    onSessionNoticeClick: cb => listen('window:sessionNoticeClick', cb),
    copyText: text => call('window:copyText', text),
  },
  workspace: {
    current: () => call('workspace:current'),
    agentSettings: (cwd, change, scope) => call('workspace:agentSettings', cwd, change, scope),
    advisorSettings: (scope, change) => call('workspace:advisorSettings', scope, change),
    pickDirectory: () => call('workspace:pickDirectory'),
    revealDirectory: cwd => call('workspace:revealDirectory', cwd),
    removeDirectory: cwd => call('workspace:removeDirectory', cwd),
    repository: cwd => call('workspace:repository', cwd),
    gitDiffSummary: (scope, mode, baseRef) => call('workspace:gitDiffSummary', scope, mode, baseRef),
    gitFileDiff: (scope, path, mode, baseRef, oldPath) => call('workspace:gitFileDiff', scope, path, mode, baseRef, oldPath),
    createWorktree: (cwd, request, ids) => call('workspace:createWorktree', cwd, request, ids),
    removeWorktree: (source, target, branch) => call('workspace:removeWorktree', source, target, branch),
    resources: () => call('workspace:resources'),
    existingFiles: (chatId, paths) => call('workspace:existingFiles', chatId, paths),
    previewFile: target => call('workspace:previewFile', target),
    openInBrowser: target => call('workspace:openInBrowser', target),
    mountPage: (html, target) => call('workspace:mountPage', html, target),
    releasePage: url => call('workspace:releasePage', url),
    listEntries: (cwd, dir) => call('workspace:listEntries', cwd, dir),
    readEntry: (cwd, file) => call('workspace:readEntry', cwd, file),
    browserShow: (bounds, url) => call('workspace:browserShow', bounds, url),
    browserHide: () => call('workspace:browserHide'),
  },
  prefs: {
    get: () => call('prefs:get'), update: patch => call('prefs:update', patch),
  },
  cold: {
    listSessions: () => call('cold:listSessions'),
    searchSessions: query => call('cold:searchSessions', query),
    readTranscript: path => call('cold:readTranscript', path),
    deleteSession: path => call('cold:deleteSession', path),
    readImage: (ref, scope) => call('cold:readImage', ref, scope),

    saveImage: ref => call('cold:saveImage', ref),
    models: scope => call('cold:models', scope),
  },
  host: {
    registerTab: input => call('host:registerTab', input),
    activateTab: id => call('host:activateTab', id),
    sleepTab: id => call('host:sleepTab', id),
    closeTab: id => call('host:closeTab', id),
    listTabs: () => call('host:listTabs'),
    initSession: (id, params) => call('host:initSession', id, params),
    sendPrompt: (id, params) => call('host:sendPrompt', id, params),
    abortSession: id => call('host:abortSession', id),
    controlSubagent: (id, epoch, command) => call('host:controlSubagent', id, epoch, command),
    cloneBranch: (id, epoch, params) => call('host:cloneBranch', id, epoch, params),
    planEnter: (id, params) => call('host:planEnter', id, params),
    planExit: id => call('host:planExit', id),
    planUpdateDraft: (id, params) => call('host:planUpdateDraft', id, params),
    planReviewResolve: (id, params) => call('host:planReviewResolve', id, params),
    planSave: (id, params) => call('host:planSave', id, params),
    preciseToggle: (id, params) => call('host:preciseToggle', id, params),
    goalAction: (id, params) => call('host:goalAction', id, params),
    pauseSet: (id, params) => call('host:pauseSet', id, params),
    scheduleList: id => call('host:scheduleList', id),
    scheduleAdd: (id, params) => call('host:scheduleAdd', id, params),
    scheduleCancel: (id, params) => call('host:scheduleCancel', id, params),
    scheduleRunNow: (id, params) => call('host:scheduleRunNow', id, params),
    listSessionJobs: (id, display) => call('host:listSessionJobs', id, display),
    inspectSessionJob: ref => call('host:inspectSessionJob', ref),
    cancelSessionJob: ref => call('host:cancelSessionJob', ref),
    listProjectServices: (id, epoch) => call('host:listProjectServices', id, epoch),
    stopProjectService: (id, epoch, item) => call('host:stopProjectService', id, epoch, item),
    readProjectServiceLogs: (id, epoch, params) => call('host:readProjectServiceLogs', id, epoch, params),
    terminalWrite: (id, epoch, params) => call('host:terminalWrite', id, epoch, params),
    terminalResize: (id, epoch, params) => call('host:terminalResize', id, epoch, params),
    terminalKill: (id, epoch, params) => call('host:terminalKill', id, epoch, params),
    listModels: id => call('host:listModels', id),
    previewContext: (id, query) => call('host:previewContext', id, query),
    respondUi: (id, epoch, key, value) => call('host:respondUi', id, epoch, key, value),
    onEvent: cb => listen('host:event', cb),
  },
  terminal: {
    open: (chatId, cwd, cols, rows) => call('terminal:open', chatId, cwd, cols, rows),
    write: (id, data) => call('terminal:write', id, data),
    resize: (id, cols, rows) => call('terminal:resize', id, cols, rows),
    close: id => call('terminal:close', id),
    closeChat: chatId => call('terminal:closeChat', chatId),
    onEvent: cb => listen('terminal:event', cb),
  },
  customProviders: {
    list: () => call('customProviders:list'),
    save: input => call('customProviders:save', input),
    remove: id => call('customProviders:remove', id),
    fetchModels: input => call('customProviders:fetchModels', input),
  },
  usageStats: {
    overview: (range, sync) => call('usageStats:overview', range, sync),
    wrapped: (year, sync) => call('usageStats:wrapped', year, sync),
    today: sync => call('usageStats:today', sync),
  },
};
contextBridge.exposeInMainWorld('ompDesktop', desktop);
