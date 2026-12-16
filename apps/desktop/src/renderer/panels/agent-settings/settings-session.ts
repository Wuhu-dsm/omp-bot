/** 冷读与提交共用一次串行设置会话，仅用宿主回读替换已显示的配置。 */
import type { AgentSettingsChange, AgentSettingsDraft, AgentSettingsResult, AgentSettingsSnapshot } from '@omp-bot/protocol';

type Write = Exclude<AgentSettingsChange, { type: 'read' | 'generate' }>;
type Request = (change: AgentSettingsChange) => Promise<AgentSettingsResult>;

/** IPC 跨隔离世界仅保留带机器码的 message；展示主进程已映射的中文原因。 */
function settingsError(cause: unknown, fallback: string) {
  const detail = cause instanceof Error ? cause.message.replace(/^[A-Z][A-Z0-9_]*:\s*/, '') : '';
  return /\p{Script=Han}/u.test(detail) ? detail : fallback;
}

interface State {
  /** 最近一次成功读取的配置。 */ data?: AgentSettingsSnapshot;
  /** 当前操作，用于标记相应的界面区域。 */ busy?: AgentSettingsChange['type'];
  /** 操作失败时保留原状态并显示原因。 */ error?: string;
  /** 写后回读失败或定义版本冲突时，重新读取前禁止再次修改。 */ needsRead?: boolean;
  /** 保存结果与覆盖、回退说明。 */ notice?: string;
  /** 只定位宿主回读成功后仍存在的定义。 */ reveal?: string;
}

/** 视图订阅的设置会话，只显示最近一次成功的配置回读。 */
export interface SettingsSession {
  /** 为 React 外部存储订阅当前会话。 */ subscribe(listener: () => void): () => void;
  /** 返回当前不可变界面快照。 */ getSnapshot(): State;
  /** 只读原生配置。 */ read(): Promise<boolean>;
  /** 提交一项配置变更，返回是否得到有效回读。 */ save(change: SettingsWrite): Promise<boolean>;
  /** 根据职责生成草稿，不变更配置快照。 */ generate(description: string): Promise<AgentSettingsDraft | undefined>;
  /** 停止等待当前草稿；模型请求可能已发出。 */ cancelGeneration(): void;
  /** 关闭或切换编辑器时清理不再相关的反馈。 */ clearFeedback(): void;
}

/** 将配置操作暴露为与视图生命周期解耦的可订阅会话。 */
export function createSettingsSession(request: Request): SettingsSession {
  const listeners = new Set<() => void>();
  let state: State = {};
  let generation = 0;
  const update = (next: State) => {
    state = next;
    for (const listener of listeners) listener();
  };

  async function commit(change: Write | { type: 'read' }) {
    if (state.busy || (state.needsRead && change.type !== 'read')) return false;
    const { data, needsRead } = state;
    update({ data, needsRead, busy: change.type });
    try {
      const result = await request(change);
      if ('draft' in result) throw new Error('配置服务未返回设置，请重新读取。');
      update({
        data: result,
        notice: result.notice ?? (change.type === 'read' ? data && '已重新读取配置。'
          : change.type === 'create' ? `已创建 ${change.identifier.trim()}。` : '已保存并重新读取配置。'),
        reveal: (change.type === 'create' || change.type === 'delete')
          ? result.agents.find(agent => agent.name === (change.type === 'create' ? change.identifier.trim() : change.name))?.name
          : undefined,
      });
      return true;
    } catch (cause) {
      const error = settingsError(cause, '未能完成设置操作，请重新读取后再试。');
      // IPC 只向 UI 传递安全错误文本；按 Worker 的已写、过期提示保留原稿且要求回读。
      const stale = change.type !== 'read' && /已(?:保存|变更)[，。；]|请重新读取(?:，不要重复提交|设置)|定义已变化/.test(error);
      update({ data, error, needsRead: needsRead || stale });
      return false;
    }
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => state,
    read: () => commit({ type: 'read' }),
    save: change => commit(change),
    async generate(description) {
      if (state.busy) return;
      const id = ++generation;
      const data = state.data;
      update({ data, busy: 'generate' });
      try {
        const result = await request({ type: 'generate', description });
        if (id !== generation) return;
        if (!('draft' in result)) throw new Error('模型未返回可复核的草稿。');
        update({ data });
        return result.draft;
      } catch (cause) {
        if (id === generation) update({ data, error: settingsError(cause, '未能生成草稿，请重试或手动填写。') });
      }
    },
    cancelGeneration() {
      if (state.busy !== 'generate') return;
      generation++;
      update({ data: state.data });
    },
    clearFeedback() {
      if (!state.busy && !state.needsRead && (state.error || state.notice)) update({ data: state.data });
    },
  };
}

/** 非生成类的受限配置变更。 */
export type SettingsWrite = Write;
