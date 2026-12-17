/** 一次设置浏览使用一个独立注册表；重开、主动刷新或授权变更均由宿主重建进程。 */
import { getAgentDir, setAgentDir } from '@oh-my-pi/pi-utils/dirs';
import { Settings, type ModelRegistry } from '@oh-my-pi/pi-coding-agent';
import { setCommandConfigValuesEnabled } from '@oh-my-pi/pi-coding-agent/config/resolve-config-value';
import type { ProviderCatalog, WorkerCommandName } from '@omp-bot/protocol';
import { createDesktopModelRegistry } from './model-options.ts';
import { providerDirectory, providerDetail } from './provider-directory.ts';
import { providerExtensions, registerProviderExtensions } from './provider-extensions.ts';
import { applyProviderIcons } from './provider-icons.ts';
import { ProviderLoginFlow, logoutProvider } from './provider-login.ts';
import { setPreferredProviderAccount } from './provider-priority.ts';

/** 遵循 SDK 的环境配置档和目录优先级。 */
export function desktopAgentDir() {
  return getAgentDir();
}

/** 仅挂接独立配置管道。操作 ID 不复用，回答不进入会话事件。 */
export class ProviderService {
  private registry?: ModelRegistry;
  private settings?: Settings;
  private active?: { operation: string; flow: ProviderLoginFlow };
  private readonly targets = new Set<string>();
  private readonly logins = new Set<string>();
  private failed?: string;

  constructor(private readonly agentDir: string, private readonly cwd: string) {
    if (getAgentDir() !== agentDir) setAgentDir(agentDir);
    setCommandConfigValuesEnabled(false);
  }

  /** 停止转发步骤；显式取消会等待原生流程清理，断连由宿主限时回收。 */
  cancel() {
    const flow = this.active?.flow;
    this.active = undefined;
    return flow?.cancel();
  }

  private async load(paths: string[], online: boolean, id?: string): Promise<ProviderCatalog> {
    if (this.registry) throw new Error('配置已加载');
    const { agentDir, cwd } = this;
    const settings = await Settings.loadReadOnly({ agentDir, cwd });
    this.settings = settings;
    const registry = await createDesktopModelRegistry(settings, agentDir, false);
    this.registry = registry;
    const files = await providerExtensions(cwd, agentDir, settings);
    const plugins = [...new Set([...files, ...paths])].map(path => ({ path, trusted: paths.includes(path) }));
    let extensionError = false;
    const ids = await registerProviderExtensions(registry, settings, cwd, agentDir, paths).catch(() => {
      extensionError = true;
      return [];
    });
    await registry.refresh('offline');
    if (online) {
      try {
        if (id) await registry.refreshProvider(id, 'online');
        else await registry.refresh('online');
      } catch {
        this.failed = id ?? '*';
      }
    }
    const directory = providerDirectory(registry, settings, ids);
    for (const brand of directory.brands) for (const entry of brand.entries) {
      this.targets.add(entry.target);
      if (!entry.unavailable) this.logins.add(entry.id);
    }
    for (const item of directory.configured) this.targets.add(item.id);
    await applyProviderIcons(directory, registry.modelsConfigPath());
    const failures = online && registry.getDiscoveryFailures({ runtimeOnly: false }).some(row => !id || row.provider === id);
    const warning = extensionError ? '已授权的插件加载失败，请检查文件或撤销授权。'
      : directory.warning ?? (failures || this.failed ? '模型刷新失败，当前显示上次结果。' : undefined);
    return { ...directory, warning, agentDir, plugins };
  }

  /** 只接受配置命令，不接收聊天请求或可执行路径参数以外的任意 SDK 配置。 */
  async request(command: WorkerCommandName, params: Record<string, unknown> = {}) {
    const { id, operation, question, value, credentialId, remote, paths } = params;
    if (command === 'providers.catalog' || command === 'providers.refresh') {
      if (!Array.isArray(paths) || !paths.every(item => typeof item === 'string') ||
        (id !== undefined && typeof id !== 'string')) throw new Error('无效配置');
      return this.load(paths, command === 'providers.refresh', id);
    }
    if (command === 'providers.prefer') {
      if (this.active || typeof id !== 'string' || !id || (credentialId !== null && typeof credentialId !== 'number')) {
        throw new Error('无效的优先账号参数');
      }
      if (this.registry) {
        if (!this.targets.has(id)) throw new Error('未知的供应商');
        await setPreferredProviderAccount(this.registry.authStorage, this.agentDir, this.cwd, id, credentialId);
        this.settings = await Settings.loadReadOnly({ agentDir: this.agentDir, cwd: this.cwd });
        return { ok: true };
      }
      const settings = await Settings.loadReadOnly({ agentDir: this.agentDir, cwd: this.cwd });
      const transient = await createDesktopModelRegistry(settings, this.agentDir, false);
      try {
        await setPreferredProviderAccount(transient.authStorage, this.agentDir, this.cwd, id, credentialId);
        return { ok: true };
      } finally {
        transient.authStorage.close();
      }
    }
    const registry = this.registry;
    if (!registry) throw new Error('尚未读取配置');
    if (command === 'providers.detail' && typeof id === 'string' && this.targets.has(id)) {
      const detail = await providerDetail(registry, id, this.settings);
      if (this.failed === id || this.failed === '*') detail.state = 'failed';
      return detail;
    }
    if (command === 'providers.logout' && !this.active && typeof id === 'string' && this.targets.has(id)
      && typeof credentialId === 'number' && typeof remote === 'boolean') {
      const result = await logoutProvider(registry, id, credentialId, remote, this.agentDir, this.cwd);
      this.settings = await Settings.loadReadOnly({ agentDir: this.agentDir, cwd: this.cwd });
      return result;
    }
    if (typeof operation !== 'string' || !operation) throw new Error('未指定操作');
    if (command === 'providers.login') {
      if (this.active || typeof id !== 'string' || !this.logins.has(id)) throw new Error('登录入口不可用');
      this.active = { operation, flow: new ProviderLoginFlow(registry, id, operation) };
    } else if (this.active?.operation !== operation) throw new Error('操作已失效');
    const { flow } = this.active;
    switch (command) {
      case 'providers.login':
      case 'providers.next': {
        const step = await flow.next();
        if (step.result && this.active?.flow === flow) this.active = undefined;
        return step;
      }
      case 'providers.answer':
        if (typeof question === 'string' && typeof value === 'string') return flow.answer(question, value);
        break;
      case 'providers.cancel': return this.cancel();
    }
    throw new Error('操作无效');
  }
}
