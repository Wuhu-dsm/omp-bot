/** 桌面可编辑的 OMP 原生名册；不接受文件路径。 */
export type AdvisorSettingsScope = 'user' | 'project';

/** 单个 WATCHDOG 名册项。未设置字段由 SDK 解释。 */
export interface AdvisorSettingsEntry {
  /** 顾问名称。 */ name: string;
  /** 原生模型选择器，可带思考档后缀。 */ model?: string;
  /** 未设置为继承；空数组为明确禁用工具。 */ tools?: string[];
  /** 专属指令。 */ instructions?: string;
  /** 单项开关，不替代全局设置。 */ enabled?: boolean;
  /** 原生审阅时机。 */ reviewMode?: 'turn' | 'agent-end';
  /** 每几次符合条件的更新审阅一次。 */ reviewInterval?: number;
  /** 未设置时沿用全局积压策略。 */ syncBacklog?: 'off' | '1' | '3' | '5' | 'strict';
  /** 原生单项意见预算。 */ maxNotesPerUpdate?: number;
  /** 会话类型范围。 */ scope?: 'main' | 'subagent' | 'all';
  /** 是否把主代理思考纳入审阅。 */ includeReasoning?: boolean;
}

/** 单层原始名册，不包含继承项。 */
export interface AdvisorSettingsDocument {
  /** 本层共享指令。 */ instructions?: string;
  /** 本层原生共享意见预算。 */ maxNotesPerUpdate?: number;
  /** 本层显式条目。 */ advisors: AdvisorSettingsEntry[];
}

/** 能提交的名册及并发保护信息。 */
export interface AdvisorSettingsLayer {
  /** 读时修订号，不含路径。 */ revision: string;
  /** 可编辑原始文档。 */ document: AdvisorSettingsDocument;
  /** 配置损坏或不能无损保存时的中文说明。 */ blocked?: string;
}

/** 与 SDK 同源的设置回读，含本次热会话应用结果。 */
export interface AdvisorSettingsSnapshot {
  /** 用户配置中已保存的总开关。 */ enabled: boolean;
  /** 活跃会话总开关；没有热会话时省略。 */ effectiveEnabled?: boolean;
  /** 当前热会话实际可供顾问使用的工具。 */ tools?: string[];
  /** 两层实际文档。 */ layers: Record<AdvisorSettingsScope, AdvisorSettingsLayer>;
  /** 由 SDK 发现的生效名册；空列表意味着没有显式顾问。 */ effective: {
    /** 生效名称。 */ name: string;
    /** 生效配置来源。 */ source: AdvisorSettingsScope;
    /** 显式模型，未填时使用角色。 */ model?: string;
  }[];
  /** 两层以原生规则合并后的共享指令。 */ sharedInstructions?: string;
  /** 保存后的热应用结果；冷会话不计入。 */ application?: {
    /** 已应用会话数。 */ applied: number;
    /** 未能应用的会话数。 */ failed: number;
  };
}

/** 只有主进程可把所选工作区和配置目录传给 Worker。 */
export type AdvisorSettingsChange =
  | { /** 读取当前事实。 */ type: 'advisor_read' }
  | { /** 持久化用户级开关。 */ type: 'advisor_toggle'; /** 保存值。 */ enabled: boolean }
  | { /** 保存指定层。 */ type: 'advisor_save'; /** 作用层。 */ scope: AdvisorSettingsScope;
      /** 编辑前修订号。 */ revision: string; /** 原始层的新文档。 */ document: AdvisorSettingsDocument }
  | { /** 仅重试热应用，不写文件。 */ type: 'advisor_apply';
      /** 应用变更类型；开关仅重载 SDK 设置。 */ scope: AdvisorSettingsScope | 'toggle' };

/** 受管 Worker 的热设置观测及应用请求。 */
export interface AdvisorReloadRequest {
  /** 只读、重载 SDK 设置或重载名册。 */ mode: 'read' | 'toggle' | 'roster';
  /** 项目写入时由宿主提供可信工作区，Worker 判断原生仓库根是否一致。 */ cwd?: string;
  /** 名册修订号，重试不重复重载已应用的修订。 */ revision?: string;
}

/** 会话实际生效的开关及可用工具。 */
export interface AdvisorReloadResult {
  /** 项目根不匹配时为 false。 */ matched: boolean;
  /** 会话当前启用状态。 */ enabled: boolean;
  /** 顾问实际可用工具。 */ tools: string[];
}
