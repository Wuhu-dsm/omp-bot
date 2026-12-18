/** 顾问设置只持有编辑草稿；保存与生效事实始终使用宿主回读。 */
import type { AdvisorSettingsChange, AdvisorSettingsDocument, AdvisorSettingsEntry, AdvisorSettingsScope,
  AdvisorSettingsSnapshot } from '@omp-bot/protocol';

export type AdvisorDraftEntry = Omit<AdvisorSettingsEntry, 'reviewInterval'> & {
  /** 编辑间隔时保留尚未完成或无效的输入，不改写为默认值。 */ reviewInterval?: string;
};
export type AdvisorDraft = Omit<AdvisorSettingsDocument, 'advisors'> & {
  /** 正在编辑的原始层条目，不含继承项。 */ advisors: AdvisorDraftEntry[];
};

type ApplicationTarget = Extract<AdvisorSettingsChange, { type: 'advisor_apply' }>['scope'];
type ApplicationResult = NonNullable<AdvisorSettingsSnapshot['application']>;
interface State {
  /** 最近一次宿主回读。 */ data?: AdvisorSettingsSnapshot;
  /** 当前编辑层，默认全局。 */ scope: AdvisorSettingsScope;
  /** 只在本层存在未保存编辑时创建，期间不重绑定修订号。 */ draft?: {
    /** 开始编辑时读到的修订号。 */ revision: string;
    /** 未编辑的原始层。 */ baseline: AdvisorDraft;
    /** 当前草稿。 */ document: AdvisorDraft;
  };
  /** 当前串行 IPC。 */ busy?: AdvisorSettingsChange['type'];
  /** 失败原因；不覆盖上次成功回读。 */ error?: string;
  /** 名册保存未确认，重新读取前禁止再次写入。 */ needsRead?: boolean;
  /** 非本层编辑的操作不会清除此前未成功的应用。 */ failures: Partial<Record<ApplicationTarget, ApplicationResult>>;
  /** 成功的操作提示。 */ notice?: string;
}

/** 顾问面板与可信桌面设置请求之间的串行编辑会话。 */
export interface AdvisorSettingsSession {
  /** 获取可供 React 订阅的稳定快照。 */ getSnapshot(): State;
  /** 订阅回读或草稿变化。 */ subscribe(listener: () => void): () => void;
  /** 显式回读；成功后才丢弃过期草稿。 */ read(): Promise<boolean>;
  /** 切换已确认的编辑层，不搬运草稿。 */ selectScope(scope: AdvisorSettingsScope): void;
  /** 根据所选原始层制作草稿。 */ edit(change: (document: AdvisorDraft) => AdvisorDraft): void;
  /** 独立保存总开关，不影响未保存的名册。 */ toggle(enabled: boolean): Promise<boolean> | undefined;
  /** 只提交发起编辑时的版本与显式条目。 */ save(): Promise<boolean> | undefined;
  /** 仅重试写盘成功但应用失败的目标，不重写名册或总开关。 */ retry(scope: ApplicationTarget): Promise<boolean> | undefined;
}

/** 文本输入用字符串；其他字段按原文档保留。 */
export function advisorDraft(document: AdvisorSettingsDocument): AdvisorDraft {
  return { ...document, advisors: document.advisors.map(advisor => ({ ...advisor, reviewInterval: advisor.reviewInterval?.toString() })) };
}

/** 间隔采用 SDK 的正安全整数约束，空值恢复原生默认值。 */
export function validAdvisorInterval(value?: string) {
  return !value || (/^\d+$/.test(value) && Number(value) >= 1 && Number.isSafeInteger(Number(value)));
}

/** 不送出空名、同层重名或无效间隔；模型与原生标识交由宿主验证。 */
export function advisorDraftIssue(document: AdvisorDraft) {
  const seen = new Set<string>();
  for (const entry of document.advisors) {
    const name = entry.name.trim();
    if (!name) return '请填写每位顾问的名称。';
    if (seen.has(name)) return '同一层的顾问名称不能重复。';
    if (!validAdvisorInterval(entry.reviewInterval)) return '审阅间隔必须是正整数。';
    seen.add(name);
  }
}

/** 草稿不自行加上默认值，也不复制任何生效层。 */
function toDocument(draft: AdvisorDraft): AdvisorSettingsDocument {
  return { ...draft, instructions: draft.instructions?.trim() ? draft.instructions : undefined,
    advisors: draft.advisors.map(entry => ({ ...entry,
      instructions: entry.instructions?.trim() ? entry.instructions : undefined,
      reviewInterval: entry.reviewInterval ? Number(entry.reviewInterval) : undefined })) };
}

/** 配置回读变化不能让旧草稿携带新修订号写出。 */
export function advisorReloadRequired({ needsRead, scope, data, draft }: State) {
  return !!needsRead || (!!draft && draft.revision !== data?.layers[scope].revision);
}

/** 配置读取、写入及仅重试应用共用同一串行通道。 */
export function createAdvisorSettingsSession(request: (change: AdvisorSettingsChange) => Promise<AdvisorSettingsSnapshot>): AdvisorSettingsSession {
  let state: State = { scope: 'user', failures: {} };
  const listeners = new Set<() => void>();
  function publish(next: State) {
    state = next;
    for (const listener of listeners) listener();
  }

  async function run(change: AdvisorSettingsChange) {
    if (state.busy) return false;
    publish({ ...state, busy: change.type, error: undefined, notice: undefined });
    try {
      const data = await request(change);
      const next: State = { ...state, data, busy: undefined };
      if (change.type === 'advisor_read') {
        next.draft = undefined;
        next.needsRead = undefined;
      } else {
        const target = change.type === 'advisor_toggle' ? 'toggle' : change.scope;
        if (change.type === 'advisor_save') next.draft = undefined;
        if (data.application?.failed) next.failures = { ...next.failures, [target]: data.application };
        else {
          if (next.failures[target]) {
            next.failures = { ...next.failures };
            delete next.failures[target];
          }
          const count = data.application?.applied ?? 0;
          next.notice = change.type === 'advisor_apply'
            ? count ? `已重新应用到 ${count} 个热会话。` : '没有需要应用的热会话。'
            : count ? `已保存并应用到 ${count} 个热会话。` : '已保存，没有需要应用的热会话。';
        }
      }
      publish(next);
      return true;
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message
        .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '')
        .replace(/^[A-Z][A-Z0-9_]*:\s*/, '') : '';
      const fallback = change.type === 'advisor_read' ? '无法读取顾问设置。' : change.type === 'advisor_apply'
        ? '无法应用到热会话，可直接重试应用。' : '未能确认顾问设置是否已保存。';
      publish({ ...state, busy: undefined, error: /\p{Script=Han}/u.test(detail) ? detail : fallback,
        needsRead: change.type === 'advisor_save' || state.needsRead });
      return false;
    }
  }

  return {
    getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    read: () => run({ type: 'advisor_read' }),
    selectScope(scope: AdvisorSettingsScope) {
      if (!state.busy && scope !== state.scope) publish({ ...state, scope, draft: undefined });
    },
    edit(change) {
      const layer = state.data?.layers[state.scope];
      if (!layer || layer.blocked || state.busy || advisorReloadRequired(state)) return;
      const revision = state.draft?.revision ?? layer.revision;
      const baseline = state.draft?.baseline ?? advisorDraft(layer.document);
      const document = change(state.draft?.document ?? baseline);
      publish({ ...state, draft: JSON.stringify(baseline) === JSON.stringify(document) ? undefined : { revision, baseline, document } });
    },
    toggle(enabled: boolean) {
      if (state.data?.enabled !== enabled) return run({ type: 'advisor_toggle', enabled });
    },
    save() {
      const { scope, draft, data } = state;
      if (!draft || data?.layers[scope].blocked || advisorReloadRequired(state) || advisorDraftIssue(draft.document)) return;
      return run({ type: 'advisor_save', scope, revision: draft.revision, document: toDocument(draft.document) });
    },
    retry(scope: ApplicationTarget) {
      if (state.failures[scope]) return run({ type: 'advisor_apply', scope });
    },
  };
}
