/** 读取的逻辑来源，不代表当前窗口可以访问它。 */
export type ReadSource = 'file' | 'directory' | 'web' | 'archive' | 'database' | 'batch' | 'resource'
  | 'skill' | 'memory' | 'agent' | 'local' | 'vault' | 'attachment' | 'rule' | 'history' | 'session'
  | 'cfg' | 'security' | 'git' | 'omp' | 'help' | 'conflict' | 'proc' | 'ssh' | 'issue' | 'pr' | 'mr' | 'mcp';

/** 只声明有返回依据的形态；无法分类时保留原结果。 */
export type ReadResult = 'directory' | 'text' | 'full' | 'lines' | 'empty' | 'partial' | 'structure' | 'code'
  | 'conflicts' | 'batch' | 'page' | 'html' | 'resource' | 'filter' | 'tables' | 'query' | 'archive' | 'member'
  | 'document' | 'cells' | 'json' | 'analysis' | 'image' | 'imageInfo' | 'answer' | 'screenshot' | 'audio'
  | 'video' | 'frame' | 'metadata' | 'notice' | 'none' | 'unknown' | 'error';

/** 已逐行核对过的原文闭区间。 */
export interface ReadRange {
  /** 首行，从一开始。 */ start: number;
  /** 末行，包含该行。 */ end: number;
}

/** 当次读取的可见事实。目标、子项、请求均不带秘密或查询参数。 */
export interface ReadFacts {
  /** 原始逻辑来源类别。 */ source: ReadSource;
  /** 脱敏来源，不能用于授予文件访问权限。 */ target?: string;
  /** 开始执行时尚无结果。 */ result?: ReadResult;
  /** 仅记录安全的请求选择器，不表示实际覆盖。 */ selector?: string;
  /** 本次返回中可定位的原文行段。 */ ranges?: ReadRange[];
  /** 确认完整覆盖时的源行数。 */ lines?: number;
  /** 结构概览省略的段数。 */ elidedSpans?: number;
  /** 结构概览省略的行数。 */ elidedLines?: number;
  /** 返回被截断，不等于超过本地展示上限。 */ truncated?: true;
  /** 本次检测到的冲突数，零也有意义。 */ conflicts?: number;
  /** 批量来源，顺序与合并结果一致。 */ targets?: string[];
  /** 归档成员名，不是文件路径。 */ member?: string;
  /** 确认的数据库表名，不含键或条件。 */ table?: string;
  /** 有图像结果的文档页。 */ page?: number;
  /** 视频帧序号，零也有意义。 */ frame?: number;
  /** 视频定位时间。 */ timestamp?: string;
}
