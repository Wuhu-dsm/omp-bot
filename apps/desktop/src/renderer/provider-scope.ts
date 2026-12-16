/** 目录按项目隔离，临时会话没有公开路径，必须沿用各自的宿主身份。 */
import type { ModelSummary, OfflineCatalog, ProviderScope } from '@omp-bot/protocol';
import type { Chat, Workbench } from './model';
import { newChatModel } from './model';

function catalogScope(state: Workbench, chat = state.chats.find(item => item.id === state.active)) {
  if (!chat) return { scope: { cwd: state.project.cwd }, id: state.project.cwd };
  const { cwd, path, tab } = chat;
  return {
    scope: { cwd, tabId: tab?.tabId, sessionPath: path },
    id: cwd || (tab || path ? chat.id : ''),
  };
}

/** 只传当前页面已有的索引，不把标签中的内部工作区直接当授权。 */
export function providerScope(state: Workbench, chat?: Chat): ProviderScope {
  return catalogScope(state, chat).scope;
}

interface CatalogEntry {
  /** 冷目录在同一版本内只读一次。 */ cold?: Promise<OfflineCatalog>;
  /** 热态回报只更新模型，不改变工作区开关。 */ models?: ModelSummary[];
}

const empty: OfflineCatalog = { models: [], magicKeywords: [] };

/** 版本在配置变更时失效；冷读与热会话回报共用同一个顺序门禁。 */
export class WorkspaceModels {
  private readonly entries = new Map<string, CatalogEntry>();
  private revision = 0;
  private visible?: {
    /** 当前加载的目录键。 */ id: string;
    /** 目录发布完成；启动期间改版时沿用最新请求。 */ loaded: Promise<void>;
  };
  private published?: string;

  constructor(private readonly get: () => Workbench, private readonly set: (patch: Partial<Workbench>) => void) {}

  private entry(id: string) {
    let entry = this.entries.get(id);
    if (!entry) this.entries.set(id, entry = {});
    return entry;
  }

  private cold(entry: CatalogEntry, scope: ProviderScope): Promise<OfflineCatalog> {
    if (!entry.cold) entry.cold = this.get().client.cold.models(scope).catch(() => empty);
    return entry.cold;
  }

  /** 首次登记消耗欢迎页的暂存工作区；原目录归该会话，新欢迎页不沿用。 */
  attachTemporary(id: string) {
    const entry = this.entries.get('');
    if (entry) this.entries.set(id, entry);
    else this.entries.delete(id);
    this.entries.delete('');
    if (this.visible?.id === '') this.visible.id = id;
    if (this.published === '') this.published = id;
  }

  /** 读取历史或排队投递时，即使项目已切走也使用原目录。 */
  async read(chat?: Chat): Promise<ModelSummary[]> {
    const { scope, id } = catalogScope(this.get(), chat);
    for (;;) {
      const entry = this.entry(id);
      if (entry.models) return entry.models;
      const catalog = await this.cold(entry, scope);
      if (this.entries.get(id) === entry) return entry.models ?? catalog.models;
    }
  }

  /** 已经发起的热请求不能覆盖后来打开的设置快照。 */
  capture(chat: Chat) {
    const revision = this.revision;
    const entry = this.entry(catalogScope(this.get(), chat).id);
    return (models: ModelSummary[]) => {
      if (revision !== this.revision) return;
      entry.models = models;
      if (this.visible && this.entries.get(this.visible.id) === entry) this.set({ models });
    };
  }

  /** 切项目立即撤下旧选项和词谱，只发布当前范围及版本的结果。 */
  async sync(version?: number) {
    const { scope, id } = catalogScope(this.get());
    if (version !== undefined) {
      if (version <= this.revision) return;
      this.revision = version;
      this.entries.clear();
    } else if (this.visible?.id === id) return this.visible.loaded;
    const entry = this.entry(id);
    const publish = async (): Promise<void> => {
      const catalog = await this.cold(entry, scope);
      if (this.visible !== visible) return this.visible?.loaded;
      const switched = this.published !== visible.id;
      this.published = visible.id;
      const models = entry.models ?? catalog.models;
      const { magicKeywords } = catalog;
      const { active, welcome, prefs } = this.get();
      if (!active && (switched || !welcome.model)) {
        this.set({ models, magicKeywords, loadingModels: false, welcome: { ...welcome, model: newChatModel(models, prefs.defaultModel) } });
      } else this.set({ models, magicKeywords, loadingModels: false });
    };
    const visible = this.visible = { id, loaded: publish() };
    this.set({ ...empty, loadingModels: true });
    return visible.loaded;
  }
}
