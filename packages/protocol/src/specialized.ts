/** 单个文件在本次调用中的结果，不把申请的操作当作已执行。 */
export interface ToolChangeFile {
  /** SDK 返回的文件身份。 */
  path: string;
  /** 移动前的文件身份，仅在 SDK 返回时保留。 */
  sourcePath?: string;
  /** 从原生结果与快照确认的文件状态。 */
  state: 'created' | 'updated' | 'deleted' | 'moved' | 'failed' | 'unverified' | 'proposed';
  /** 指向同一事件已核验的快照；单快照使用 0。 */
  snapshot?: number;
  /** 快照包含脱敏替换，不能按其差异声称精确增删。 */
  redacted?: true;
}

/** 本次编辑的文件记录；不重复传输补丁或文件原文。 */
export interface ToolChanges {
  /** 编辑卡片。 */
  kind: 'changes';
  /** 原生报告的文件条目总数。 */
  total: number;
  /** 有界的逐文件记录。 */
  files: ToolChangeFile[];
}

/** 检索工具返回的单个路径。 */
export interface ToolSearchFile {
  /** 原生结果中的路径。 */
  path: string;
  /** SDK 在该文件返回的匹配数。 */
  matches?: number;
}

/** 文本、结构或路径检索。 */
export interface ToolSearchResults {
  /** 原生检索工具。 */
  kind: 'grep' | 'glob' | 'ast_grep';
  /** 实际检索的范围标签。 */
  scope?: string;
  /** SDK 返回的匹配数；未知时不填零。 */
  matches?: number;
  /** SDK 返回的文件数；未知时不填零。 */
  fileCount?: number;
  /** 有界的原生文件结果。 */
  files: ToolSearchFile[];
  /** 结果不完整，如达到页限、范围缺失或输出裁剪。 */
  partial?: boolean;
}

/** 单次语言服务请求的已报告信息。 */
export interface ToolLanguageResult {
  /** 语言服务卡片。 */
  kind: 'lsp';
  /** 原生操作名。 */
  action: string;
  /** 实际响应的语言服务。 */
  server?: string;
  /** 原生请求对应的文件。 */
  file?: string;
  /** 原生请求使用的一基行号。 */
  line?: number;
  /** 原生请求中的符号。 */
  symbol?: string;
}

/** 任务清单中的可读条目。 */
export interface ToolTodoItem {
  /** 任务名称。 */
  text: string;
  /** 原生生命周期。 */
  state: 'pending' | 'in_progress' | 'completed' | 'abandoned';
  /** 所属阶段的名称。 */
  phase: string;
}

/** 本次调用返回的有效任务清单。 */
export interface ToolTodoResult {
  /** 任务卡片。 */
  kind: 'todo';
  /** SDK 返回的任务总数。 */
  total: number;
  /** SDK 返回的已完成任务数。 */
  completed: number;
  /** 有界的当前任务列表。 */
  items: ToolTodoItem[];
}

/** 搜索结果出处，不携带查询串、鉴权信息或外部内容。 */
export interface ToolWebSource {
  /** 返回的来源标题。 */
  title: string;
  /** 经 HTTP(S) 来源地址解析的主机名。 */
  host: string;
}

/** 搜索引擎实际返回的网页或引用来源。 */
export interface ToolWebResult {
  /** 网页检索卡片。 */
  kind: 'web_search';
  /** 实际响应的搜索引擎。 */
  provider?: string;
  /** 去重后可安全展示的来源数。 */
  total: number;
  /** 有界且只读的来源摘要。 */
  sources: ToolWebSource[];
}

/** SDK 原生结果中可安全放到时间线上的信息；原始输出仍单独保留。 */
export type ToolPresentation = ToolChanges | ToolSearchResults | ToolLanguageResult | ToolTodoResult | ToolWebResult;
