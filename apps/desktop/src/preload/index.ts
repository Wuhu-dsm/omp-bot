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
  // 跨隔离世界的异常仅保证 message，保留控制面的机器错误码。
  if (result.error) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

const desktop: Desktop = {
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
    pickDirectory: () => call('workspace:pickDirectory'),
    repository: cwd => call('workspace:repository', cwd),
    resources: () => call('workspace:resources'),
    filePath: file => webUtils.getPathForFile(file),
    existingFiles: (chatId, paths) => call('workspace:existingFiles', chatId, paths),
    previewFile: target => call('workspace:previewFile', target),
    openInBrowser: target => call('workspace:openInBrowser', target),
    mountPage: (html, target) => call('workspace:mountPage', html, target),
    releasePage: url => call('workspace:releasePage', url),
  },
  prefs: {
    get: () => call('prefs:get'), update: patch => call('prefs:update', patch),
  },
  cold: {
    listSessions: () => call('cold:listSessions'),
    searchSessions: query => call('cold:searchSessions', query),
    readTranscript: path => call('cold:readTranscript', path),
    deleteSession: path => call('cold:deleteSession', path),
    readImage: ref => call('cold:readImage', ref),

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
    listModels: id => call('host:listModels', id),
    previewContext: (id, query) => call('host:previewContext', id, query),
    respondUi: (id, epoch, key, value) => call('host:respondUi', id, epoch, key, value),
    onEvent: cb => listen('host:event', cb),
  },
};
contextBridge.exposeInMainWorld('ompDesktop', desktop);
