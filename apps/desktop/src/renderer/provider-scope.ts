/** 目录按项目隔离，临时会话没有公开路径，必须沿用各自的宿主身份。 */
import type { ModelSummary, ProviderScope } from '@omp-bot/protocol';
import type { Chat, Workbench } from './model';
import { newChatModel } from './model';

/** 只传当前页面已有的索引，不把标签中的内部工作区直接当授权。 */
export function providerScope(state: Workbench, chat = state.chats.find(item => item.id === state.active)): ProviderScope {
  if (!chat) return { cwd: state.project.cwd };
  return { cwd: chat.cwd, tabId: chat.tab?.tabId, sessionPath: chat.path };
}

function key(scope: ProviderScope) {
  return scope.cwd || scope.sessionPath || scope.tabId || '';
}

/** 版本在配置变更时失效；冷读与热会话回报共用同一个顺序门禁。 */
export class WorkspaceModels {
  private readonly entries = new Map<string, Promise<ModelSummary[]>>();
  private revision = 0;
  private visible: string;

  constructor(initial: string, models: ModelSummary[], private readonly get: () => Workbench,
    private readonly set: (patch: Partial<Workbench>) => void) {
    this.visible = initial;
    this.entries.set(initial, Promise.resolve(models));
  }

  /** 读取历史或排队投递时，即使项目已切走也使用原目录。 */
  async read(chat?: Chat): Promise<ModelSummary[]> {
    const scope = providerScope(this.get(), chat);
    const id = key(scope);
    let pending = this.entries.get(id);
    if (!pending) {
      pending = this.get().client.cold.models(scope).catch(() => []);
      this.entries.set(id, pending);
    }
    const models = await pending;
    return this.entries.get(id) === pending ? models : this.read(chat);
  }

  /** 已经发起的热请求不能覆盖后来打开的设置快照。 */
  capture(chat: Chat) {
    const revision = this.revision;
    const id = key(providerScope(this.get(), chat));
    return (models: ModelSummary[]) => {
      if (revision !== this.revision) return;
      this.entries.set(id, Promise.resolve(models));
      if (this.visible === id) this.set({ models });
    };
  }

  /** 切项目立即撤下旧选项，重载不修改已选模型、正文、队列和偏好。 */
  async sync(version?: number) {
    const id = key(providerScope(this.get()));
    if (version !== undefined) {
      if (version <= this.revision) return;
      this.revision = version;
      this.entries.clear();
    } else if (this.visible === id) return;
    const switched = this.visible !== id;
    this.visible = id;
    this.set({ models: [] });
    const models = await this.read();
    if (this.visible !== id) return;
    const { active, welcome, prefs } = this.get();
    if (!active && (switched || !welcome.model)) {
      this.set({ models, welcome: { ...welcome, model: newChatModel(models, prefs.defaultModel) } });
    } else this.set({ models });
  }
}
