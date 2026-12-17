/** 供应商配置进程按窗口和工作区隔离。只把本次原生流程给出的链接交给系统。 */
import { clipboard, dialog, shell, type BrowserWindow } from 'electron';
import { realpath } from 'node:fs/promises';
import { reapManagedWorker, spawnManagedWorker, type HostControlFacade, type RunningWorker } from '@omp-bot/host-core';
import type { OfflineCatalog, PrivateProviderStep, ProviderApi, ProviderCatalog, ProviderDetail, ProviderLogout, ProviderScope } from '@omp-bot/protocol';
import { coldModels } from './catalog';
import { createCatalogChangeTracker, createProviderUsage } from './provider-usage';

interface View {
  /** 宿主已核验的工作区。 */ cwd: string;
  /** 允许回收尚未完成握手的进程。 */ worker: Promise<RunningWorker>;
  /** 本次可访问的对象。 */ catalog?: ProviderCatalog;
  /** 写入凭据后不再向输入器发布写入前的模型快照。 */ invalidated?: boolean;
  /** 最近展示过的账号，不能从页面猜测编号。 */ accounts: Map<string, ProviderDetail>;
}
interface Operation {
  /** 本次操作标识。 */ id: string;
  /** 登录所属进程。 */ view: View;
  /** 首个 SDK 步骤起累计的超时。 */ timer: NodeJS.Timeout;
  /** 当前展示的单次提问和链接。 */ step?: PrivateProviderStep;
  /** 同时只允许一次等待。 */ waiting: boolean;
}

function checkedUrl(value?: string) {
  if (!value) throw new Error('授权链接已失效');
  const url = new URL(value);
  if (url.username || url.password || !(url.protocol === 'https:' ||
    (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw new Error('不支持该授权链接');
  return value;
}

/** 主进程控制授权清单和登录租期，不让设置请求获得通用管道能力。 */
export function createProviders(win: BrowserWindow, host: HostControlFacade, workerExecutable: string,
  agentDir: string, workspace: (scope: ProviderScope) => Promise<string>, nativesDir?: string) {
  let current: View | undefined;
  let operation: Operation | undefined;
  let pendingLogin: { /** 在核验工作区前认领的操作标识。 */ id: string } | undefined;
  let version = 0;
  let generation = 0;
  const trusted = new Map<string, string[]>();
  const tracker = createCatalogChangeTracker();
  const paths = (cwd: string) => trusted.get(cwd) ?? [];
  const usage = createProviderUsage({ workerExecutable, agentDir, nativesDir }, workspace, paths);
  const stale = () => new Error('操作已结束，请重新打开设置');

  async function changed(cwd?: string, invalidateUsage = true) {
    tracker.clear(cwd);
    if (invalidateUsage) usage.invalidate(cwd);
    const next = ++version;
    await host.invalidateModels(cwd, cwd ? paths(cwd) : undefined);
    if (!win.webContents.isDestroyed()) win.webContents.send('providers:change', next);
  }
  function spawn(cwd: string): View {
    const worker = spawnManagedWorker({ config: { workerExecutable, agentDir, nativesDir }, providersOnly: true,
      cwd, tabId: 'providers', runtimeEpoch: 1,
      onEvent: unexpected, onUiRequest: unexpected, onUnexpectedExit: unexpected });
    const view: View = { cwd, worker, accounts: new Map() };
    function unexpected() {
      if (current === view) void dispose();
    }
    return view;
  }
  async function dispose() {
    const view = current;
    const login = operation;
    ++generation;
    current = undefined;
    operation = undefined;
    pendingLogin = undefined;
    if (login) clearTimeout(login.timer);
    if (!view) return;
    const worker = await view.worker.catch(() => undefined);
    if (worker) {
      if (login && worker.client.connected) {
        await worker.client.call('providers.cancel', { operation: login.id }, 500).catch(() => undefined);
      }
      await reapManagedWorker(worker);
    }
    // 中止与落盘可能相交；通知所有工作区重读，不尝试回滚账号。
    if (login && !win.webContents.isDestroyed()) await changed();
  }
  async function active(scope: ProviderScope, id?: string) {
    const view = current;
    if (!view?.catalog || await workspace(scope) !== view.cwd || current !== view) throw stale();
    if (id !== undefined && !view.catalog.configured.some(item => item.id === id) &&
      !view.catalog.brands.some(brand => brand.entries.some(entry => entry.target === id))) throw stale();
    return view;
  }
  async function load(scope: ProviderScope, online = false, id?: string, proposed?: string[]) {
    const request = ++generation;
    const cwd = await workspace(scope);
    if (request !== generation || operation) throw stale();
    if (id !== undefined) await active(scope, id);
    if (request !== generation) throw stale();
    const previous = current;
    const view = current = spawn(cwd);
    try {
      const { client } = await view.worker;
      const catalog = await client.call<ProviderCatalog>(online ? 'providers.refresh' : 'providers.catalog',
        { paths: proposed ?? paths(cwd), id });
      if (current !== view) throw stale();
      view.catalog = catalog;
      if (previous?.cwd === cwd) for (const [key, detail] of previous.accounts) {
        if (detail.models.length) view.accounts.set(key, { ...detail, accounts: [] });
      }
      if (proposed) trusted.set(cwd, proposed);
      const mutated = tracker.observeCatalog(cwd, catalog);
      if (online || proposed !== undefined || mutated) {
        await changed(proposed ? cwd : undefined, true);
        tracker.observeCatalog(cwd, catalog);
      }
      return catalog;
    } catch (error) {
      if (current === view) current = previous;
      const code = (error as { code?: unknown })?.code;
      const tag = typeof code === 'string' ? code : error instanceof Error ? error.name : 'Error';
      console.warn(`[providers] 读取供应商目录失败（${tag}）`);
      throw new Error('无法读取供应商，请检查配置、认证代理或已授权的插件');
    } finally {
      const unused = current === previous ? view : previous;
      if (unused) void unused.worker.then(reapManagedWorker, () => undefined);
    }
  }
  function check(id: string) {
    if (!operation || operation.id !== id || operation.view !== current) throw stale();
    return operation;
  }
  async function next(id: string, login?: string) {
    const op = check(id);
    if (op.waiting) throw stale();
    op.waiting = true;
    try {
      const { client } = await op.view.worker;
      const step = await client.call<PrivateProviderStep>(login ? 'providers.login' : 'providers.next',
        { operation: id, id: login }, 0);
      if (step.operation !== id || operation !== op) throw stale();
      op.step = step;
      const { url, launchUrl, ...display } = step;
      if (step.result) {
        clearTimeout(op.timer);
        operation = undefined;
        if (!['failed', 'unsaved', 'cancelled'].includes(step.result)) {
          op.view.invalidated = true;
          await changed();
        }
      }
      return { ...display, link: !!(url || launchUrl) };
    } catch (error) {
      if (operation === op) await dispose();
      const code = (error as { code?: unknown })?.code;
      const tag = typeof code === 'string' ? code : error instanceof Error ? error.name : 'Error';
      console.warn(`[providers] 登录流程异常中止（${tag}）`);
      throw new Error('登录已中止，请刷新后确认账号状态');
    } finally { op.waiting = false; }
  }
  const actions: Omit<ProviderApi, 'onChange'> = {
    catalog: scope => load(scope),
    usage: usage.query,
    refresh: (scope, id) => load(scope, true, id),
    async detail(scope, id) {
      const view = await active(scope, id);
      const { client } = await view.worker;
      const detail = await client.call<ProviderDetail>('providers.detail', { id });
      if (current !== view) throw stale();
      const old = view.accounts.get(id);
      if (old && detail.state === 'failed' && !detail.models.length) detail.models = old.models;
      view.accounts.set(id, detail);
      return detail;
    },
    async login(scope, id, key) {
      if (operation || pendingLogin || typeof key !== 'string' || !key || key.length > 128) throw stale();
      const pending = pendingLogin = { id: key };
      try {
        const view = await active(scope);
        if (pendingLogin !== pending ||
          !view.catalog!.brands.some(group => group.entries.some(item => item.id === id && !item.unavailable))) throw stale();
        operation = { id: key, view, waiting: false, timer: setTimeout(() => { void dispose(); }, 15 * 60_000) };
        return next(key, id);
      } finally {
        if (pendingLogin === pending) pendingLogin = undefined;
      }
    },
    next: key => next(key),
    async answer(key, question, value) {
      const op = check(key);
      if (!op.step?.question || op.step.question.id !== question || typeof value !== 'string' || value.length > 65536) throw stale();
      op.step.question = undefined;
      const { client } = await op.view.worker;
      await client.call('providers.answer', { operation: key, question, value });
    },
    async link(key, action) {
      const step = check(key).step;
      if (action === 'copy') clipboard.writeText(checkedUrl(step?.url ?? step?.launchUrl));
      else if (action === 'open') await shell.openExternal(checkedUrl(step?.launchUrl ?? step?.url)).catch(() => {
        throw new Error('无法打开授权页，请复制链接后在浏览器中打开');
      });
      else throw stale();
    },
    async cancel(key) {
      if (pendingLogin?.id === key && !operation) {
        pendingLogin = undefined;
        return;
      }
      check(key);
      await dispose();
    },
    async close(scope) {
      if (!current || current.cwd === await workspace(scope)) await dispose();
    },
    async logout(scope, id, credentialId, remote) {
      const view = await active(scope, id);
      if (operation || typeof remote !== 'boolean' || !view.accounts.get(id)?.accounts.some(row =>
        row.credentialId === credentialId && (!remote || row.remote))) throw stale();
      const { client } = await view.worker;
      try {
        return await client.call<ProviderLogout>('providers.logout', { id, credentialId, remote });
      } finally {
        view.invalidated = true;
        await changed();
      }
    },
    async prefer(scope, id, credentialId) {
      if (operation || typeof id !== 'string' || !/^[a-z\d][a-z\d_.-]{0,95}$/i.test(id)
        || (credentialId !== null && (!Number.isInteger(credentialId) || credentialId <= 0))) throw stale();
      const cwd = await workspace(scope);
      const live = current?.catalog && current.cwd === cwd ? current : undefined;
      if (live) {
        const known = live.catalog!.configured.some(item => item.id === id)
          || live.catalog!.brands.some(brand => brand.entries.some(entry => entry.target === id));
        if (!known) throw stale();
        const detail = live.accounts.get(id);
        if (detail && credentialId !== null && !detail.accounts.some(row => row.credentialId === credentialId && row.switchable)) {
          throw stale();
        }
        const { client } = await live.worker;
        await client.call('providers.prefer', { id, credentialId });
        live.invalidated = true;
      } else {
        const instance = await spawn(cwd).worker;
        try {
          await instance.client.call('providers.prefer', { id, credentialId });
        } finally {
          await reapManagedWorker(instance);
        }
      }
      usage.setPreferred(id, credentialId);
      await changed(undefined, false);
    },
    async trust(scope, path, enabled) {
      const view = await active(scope);
      const { cwd, catalog } = view;
      if (operation || typeof enabled !== 'boolean' || !catalog!.plugins.some(p => p.path === path && p.trusted !== enabled)) throw stale();
      if (enabled) {
        if (await realpath(path) !== path) throw stale();
        if (process.env.OMP_BOT_E2E_HIDDEN === '1') throw new Error('离屏窗口不允许授予本机执行权限');
        const { response } = await dialog.showMessageBox(win, { type: 'warning', title: '授权供应商插件',
          message: '此插件能以你的身份执行本机代码，读取文件和凭据。仅本次启动在此工作区加载。',
          detail: `工作区：${cwd}\n文件：${path}`, buttons: ['取消', '授权加载'], defaultId: 0, cancelId: 0 });
        if (current !== view) throw stale();
        if (response !== 1) return catalog!;
      }
      const updated = enabled ? [...paths(cwd), path] : paths(cwd).filter(file => file !== path);
      return load(scope, false, undefined, updated);
    },
  };
  async function models(scope: ProviderScope): Promise<OfflineCatalog> {
    const cwd = await workspace(scope);
    let catalog = current?.cwd === cwd && !current.invalidated ? current.catalog : undefined;
    if (!catalog) {
      const approved = paths(cwd);
      if (!approved.length) {
        const result = await coldModels(workerExecutable, agentDir, cwd);
        tracker.observeModels(cwd, result);
        return result;
      }
      const instance = await spawn(cwd).worker;
      try {
        catalog = await instance.client.call<ProviderCatalog>('providers.catalog', { paths: approved });
      } finally { await reapManagedWorker(instance); }
    }
    const { models, magicKeywords } = catalog;
    const result = { models, magicKeywords };
    tracker.observeModels(cwd, result);
    return result;
  }
  async function invalidate() {
    if (current) current.invalidated = true;
    await changed();
  }
  async function disposeWindow() {
    await Promise.all([dispose(), usage.dispose()]);
  }
  win.webContents.on('did-start-loading', () => { void disposeWindow(); });
  win.on('hide', () => { if (operation || pendingLogin) void dispose(); });
  return { actions, paths, models, invalidate, dispose: disposeWindow };
}
