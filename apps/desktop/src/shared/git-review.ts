/** 主进程只读 Git 分支改动查询与单文件差异的共享协议类型。 */

/** 实时 Git 审阅范围：未提交改动或相对基线分支的整体改动。 */
export type GitDiffScope = 'uncommitted' | 'branch';

/** 单个文件在 Git 差异中的变更类型。 */
export type GitFileStatus = 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked' | 'conflicted';

/** 未提交模式下文件在暂存区与工作区的分布状态。 */
export type GitStagingState = 'staged' | 'partial' | 'unstaged' | 'untracked';

/** 实时 Git 差异摘要中的单个文件条目。 */
export interface GitDiffFileItem {
  /** 相对仓库根目录的 POSIX 路径。 */
  path: string;
  /** 重命名时的原路径。 */
  oldPath?: string;
  /** 文件变更状态。 */
  status: GitFileStatus;
  /** 仅未提交模式下标记暂存区/工作区状态。 */
  staging?: GitStagingState;
  /** 新增行数；二进制或超大未跟踪文件省略。 */
  added?: number;
  /** 删除行数；二进制或超大未跟踪文件省略。 */
  removed?: number;
  /** 二进制文件标记。 */
  binary?: true;
}

/** 工作区只读 Git 差异摘要。 */
export interface GitReviewSummary {
  /** 当前工作区是否位于有效 Git 仓库内。 */
  isRepo: boolean;
  /** 仓库根目录绝对路径。 */
  repoRoot?: string;
  /** 当前工作树目录名（主仓库或独立工作树目录简称）。 */
  worktreeName?: string;
  /** 当前目录是否为独立链接工作树（`.git` 为文件而非目录）。 */
  isLinkedWorktree?: boolean;
  /** 当前分支名或游离提交短 SHA。 */
  head?: string;
  /** 当前是否处于游离 HEAD 状态（`head` 为短提交哈希而非分支名）。 */
  detached?: boolean;
  /** 仓库尚无任何提交（unborn HEAD）。 */
  unborn?: boolean;
  /** 本次查询使用的对比范围。 */
  scope: GitDiffScope;
  /** 对比分支模式下生效的基线引用。 */
  baseRef?: string;
  /** 对比分支模式下实际使用的合并基点短 SHA。 */
  mergeBase?: string;
  /** 可供切换的基线分支候选列表。 */
  baseCandidates: string[];
  /** 文件改动列表。 */
  files: GitDiffFileItem[];
  /** 所有可计数文件的增删行数合计。 */
  totals: {
    /** 新增总行数。 */
    added: number;
    /** 删除总行数。 */
    removed: number;
  };
  /** 采样时间戳（毫秒）。 */
  sampledAt: number;
}

/** 单个 Git 改动文件的前后文本详情，供右侧审阅抽屉按需渲染。 */
export interface GitFileDiffDetail {
  /** 相对仓库根目录的 POSIX 路径。 */
  path: string;
  /** 重命名时的原路径。 */
  oldPath?: string;
  /** 文件变更状态。 */
  status: GitFileStatus;
  /** 变更前文本内容（新增或未跟踪文件为空串）。 */
  before?: string;
  /** 变更后文本内容（已删除文件为空串）。 */
  text?: string;
  /** 无法提供纯文本差异时的明确原因。 */
  reason?: 'binary' | 'too_large' | 'missing';
}
