import type { AuthApiKeyOptions, Model, ResolvedApiKey } from "@oh-my-pi/pi-ai";
import { ModelRegistry, Settings, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import { cfgAuthAccountPolicies } from "@oh-my-pi/pi-coding-agent/config/model-settings";
import { withUpstreamPinOf } from "@oh-my-pi/pi-coding-agent/config/model-resolver";
import { createAuthStorageSettingsSync, type AuthStorageSettingsSync } from "@oh-my-pi/pi-coding-agent/session/auth-broker-config";
import type { ModelSummary } from "@omp-bot/protocol";
import { createDesktopModelRegistry, modelSummary, resolveRequestedModel } from "./model-options.ts";
import { changedPolicyProviders, releaseAutomaticSticky } from "./provider-priority.ts";
import type { AdapterConfig } from "./sdk-types.ts";

interface ModelSelection {
  /** 原选择使用的供应商。 */
  provider: string;
  /** 原选择使用的模型。 */
  modelId: string;
}

/** 阻止拟题等后台请求将热更新后的密钥发给引用仍未更新的旧端点。 */
export class SessionModelRegistry extends ModelRegistry {
  /** 仅限离线/本地会话时，阻止 SDK 恢复路径回退到联网目录刷新。 */
  public localOnly = false;
  private binding: "original" | "refreshing" | "current" = "original";

  /** 离线本地会话始终按 offline 策略刷新，不触发外部端点探测。 */
  public override refresh(
    strategy: Parameters<ModelRegistry["refresh"]>[0] = "online-if-uncached",
    options?: Parameters<ModelRegistry["refresh"]>[1],
  ): Promise<void> {
    return super.refresh(this.localOnly ? "offline" : strategy, options);
  }

  /** 离线本地会话跳过运行时联网模型发现。 */
  public override refreshRuntimeProviders(
    strategy: Parameters<ModelRegistry["refreshRuntimeProviders"]>[0] = "online-if-uncached",
  ): Promise<void> {
    return super.refreshRuntimeProviders(this.localOnly ? "offline" : strategy);
  }

  /** 仅发布重载成功的端点与凭据组合；失败后不向旧请求对象交付新的凭据。 */
  public async reloadSession(settings: Settings, authSync?: AuthStorageSettingsSync, sessionId?: string): Promise<void> {
    await this.awaitBackgroundRefresh();
    this.binding = "refreshing";
    const previousPolicies = cfgAuthAccountPolicies.get(settings);
    await settings.reloadFromDisk({ includeParents: true });
    await authSync?.settled();
    const nextPolicies = cfgAuthAccountPolicies.get(settings);
    if (sessionId) {
      for (const provider of changedPolicyProviders(previousPolicies, nextPolicies)) {
        releaseAutomaticSticky(this.authStorage, sessionId, provider);
      }
    }
    await this.authStorage.credentials.reload();
    await this.refresh("offline");
    if (this.getError()) throw new Error("无法读取模型配置，请检查配置后刷新");
    this.binding = "current";
  }

  /** 面向持有模型对象的 SDK 请求（例如异步拟题）校验端点后再交付密钥。 */
  public override async getApiKey(model: Model, sessionId?: string, options?: { signal?: AbortSignal }): Promise<string | undefined> {
    if (!this.canAuthenticate(model.provider, model.id, model.baseUrl)) return;
    const key = await super.getApiKey(model, sessionId, options);
    return this.canAuthenticate(model.provider, model.id, model.baseUrl) ? key : undefined;
  }

  /** 对 SDK 解析器的重试与首次取钥也使用相同的端点校验。 */
  public override async getApiKeyWithCredentialForProvider(
    provider: string, sessionId?: string, options?: AuthApiKeyOptions,
  ): Promise<ResolvedApiKey | undefined> {
    const id = options?.modelId;
    const baseUrl = options?.baseUrl;
    if (id === undefined || baseUrl === undefined) return super.getApiKeyWithCredentialForProvider(provider, sessionId, options);
    if (!this.canAuthenticate(provider, id, baseUrl)) return;
    const key = await super.getApiKeyWithCredentialForProvider(provider, sessionId, options);
    return this.canAuthenticate(provider, id, baseUrl) ? key : undefined;
  }

  private canAuthenticate(provider: string, id: string, baseUrl: string): boolean {
    return this.binding === "original" || this.binding === "current" && this.find(provider, id)?.baseUrl === baseUrl;
  }
}

/** 在新一轮前重读活会话的原生目录，不重建会话或打断运行中的请求。 */
export class SessionModels {
  /** 当前 AgentSession 用于实际请求的注册表。 */
  public registry?: SessionModelRegistry;
  /** 上次呈现给输入器的原生模型；失效通知立即抛弃。 */
  private offered: readonly Model[] = [];
  private dirty = false;
  private rebind = false;
  private refreshing?: Promise<void>;
  private unavailable?: ModelSelection;
  private authSync?: AuthStorageSettingsSync;

  /** 接管初始化时使用的注册表，保留初始化期间收到的失效通知。 */
  public open(session: AgentSession, registry: SessionModelRegistry, unavailable?: ModelSelection): void {
    this.registry = registry;
    this.unavailable = unavailable;
    this.authSync = createAuthStorageSettingsSync(session, registry.authStorage);
  }

  /** 存在不可用的历史选择时，不将 SDK 临时占位模型展示为当前模型。 */
  public current(session: AgentSession): Model | undefined {
    return this.unavailable ? undefined : session.model;
  }

  /** 仅标记下一轮重载，不改变当前轮的模型、认证、队列或作业。 */
  public invalidate(): void {
    this.dirty = true;
    this.offered = [];
  }

  /** 查询对话模型；活跃轮次中不主动更改其注册表。 */
  public async list(config: AdapterConfig, session: AgentSession | null, busy: boolean): Promise<ModelSummary[]> {
    const live = this.registry;
    if (session && live) {
      if (!busy) await this.refresh(session, live);
      const models = live.getAvailable();
      if (!this.dirty && !this.refreshing) this.offered = models;
      return models.map(model => modelSummary(model, session.settings, live.modelsDbPath));
    }
    const settings = await Settings.loadReadOnly(config);
    const registry = await createDesktopModelRegistry(settings, config.agentDir);
    try {
      await registry.refresh("offline");
      return registry.getAvailable().map(model => modelSummary(model, settings, registry.modelsDbPath));
    } finally {
      registry.authStorage.close();
    }
  }

  /** 首轮或主轮交付前解析原选择；授权撤销或模型移除时要求重新选择。 */
  public async resolve(session: AgentSession, registry: SessionModelRegistry, provider?: string, modelId?: string): Promise<Model> {
    await this.refresh(session, registry);
    if (this.unavailable && (!provider || !modelId)) this.reject(this.unavailable);
    const current = session.model;
    provider ??= current?.provider;
    modelId ??= current?.id;
    if (!provider || !modelId) throw new Error("没有可用的当前模型，请重新选择模型");
    const same = provider === current?.provider && modelId === current?.id;
    if (!this.rebind && !this.unavailable) {
      if (same) return current!;
      return resolveRequestedModel(registry, this.offered, provider, modelId);
    }
    const refreshed = registry.getAvailableForProviders(new Set([provider])).find(model => model.id === modelId);
    if (!refreshed) this.reject({ provider, modelId });
    return same && this.rebind && !this.unavailable ? withUpstreamPinOf(refreshed, current!) : refreshed;
  }

  /** 恢复原选择时只更新内存对象与传输缓存，不追加模型历史或写入模型角色；计划模式内切模走临时切换。 */
  public async apply(session: AgentSession, model: Model, temporary = false): Promise<boolean> {
    const current = session.model;
    const switched = Boolean(this.unavailable || current?.provider !== model.provider || current.id !== model.id);
    if (this.rebind) {
      for (const state of session.providerSessionState.values()) state.close();
      session.providerSessionState.clear();
    }
    if (switched) {
      if (this.registry && !this.registry.hasConfiguredAuth(model)) {
        throw new Error(`模型 ${model.provider}/${model.id} 未配置鉴权或凭证已失效，请检查供应商设置后重试`);
      }
      if (temporary) await session.setModelTemporary(model);
      else await session.setModel(model);
    } else if (this.rebind) session.agent.setModel(model);
    this.rebind = false;
    this.unavailable = undefined;
    return switched;
  }

  /** 等待读取结束，再释放会话自行传入 SDK 的认证存储。 */
  public async close(dispose: () => Promise<void>): Promise<void> {
    try {
      await this.refreshing?.catch(() => {});
      await dispose();
    } finally {
      this.authSync?.stop();
      this.authSync = undefined;
      this.registry?.authStorage.close();
      this.registry = undefined;
      this.offered = [];
      this.rebind = false;
      this.unavailable = undefined;
    }
  }

  private async refresh(session: AgentSession, registry: SessionModelRegistry): Promise<void> {
    while (this.dirty || this.refreshing) {
      if (!this.refreshing) {
        this.dirty = false;
        this.refreshing = registry.reloadSession(session.settings, this.authSync, session.sessionId).then(() => {
          this.rebind = true;
        }).catch(error => {
          this.dirty = true;
          throw error;
        }).finally(() => { this.refreshing = undefined; });
      }
      await this.refreshing;
    }
  }

  private reject(selection: ModelSelection): never {
    throw new Error(`原模型 ${selection.provider}/${selection.modelId} 不可用，请重新选择模型`);
  }
}
