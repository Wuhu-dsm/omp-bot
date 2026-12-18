/** 概览顶部当前分支与工作树信息行：随时显示当前会话所在 Git 分支及工作树位置。 */
import { Folder, FolderGit2, GitBranch, GitFork } from 'lucide-react';
import type { GitReviewSummary } from '../../shared/git-review';
import type { Chat } from '../model';
import {
  OVERVIEW_CONTEXT_BADGE_CLASS,
  OVERVIEW_CONTEXT_BRANCH_CLASS,
  OVERVIEW_CONTEXT_CLASS,
  OVERVIEW_CONTEXT_LINKED_BADGE_CLASS,
} from './styles';

function directoryName(cwd: string): string {
  const clean = cwd.replace(/[\\/]+$/, '');
  return clean.split(/[\\/]/).at(-1) || clean || '临时目录';
}

interface OverviewWorkspaceBannerProps {
  /** 当前会话。 */ chat: Pick<Chat, 'cwd' | 'name' | 'projectCwd'>;
  /** 主进程只读探测返回的 Git 摘要（冷态异步就绪前可能为空）。 */ gitSummary?: GitReviewSummary;
}

/** 单行紧凑展示当前 Git 分支与工作树（主工作区 / 独立工作树 / 非 Git 目录）。 */
export function OverviewWorkspaceBanner({ chat, gitSummary }: OverviewWorkspaceBannerProps) {
  const dir = directoryName(chat.cwd);
  const linkedByChat = Boolean(chat.projectCwd && chat.projectCwd !== chat.cwd);
  const isRepo = gitSummary ? gitSummary.isRepo : linkedByChat;

  if (!isRepo) {
    return <div className={OVERVIEW_CONTEXT_CLASS} data-overview-workspace-context="" data-workspace-kind="plain" title={chat.cwd || '临时会话'}>
      <Folder size={12} className="flex-none text-ink-muted" aria-hidden="true" />
      <span className="truncate flex-1 min-w-0 text-ink-secondary">{chat.name || dir}</span>
      <span className={OVERVIEW_CONTEXT_BADGE_CLASS}>非 Git</span>
    </div>;
  }

  const branch = gitSummary?.head
    ? (gitSummary.detached ? `${gitSummary.head}（游离）` : gitSummary.head)
    : gitSummary?.unborn ? '未提交分支' : '读取分支…';
  const linked = gitSummary?.isLinkedWorktree ?? linkedByChat;
  const worktreeName = gitSummary?.worktreeName || dir;
  const worktreeLabel = linked ? `工作树 · ${worktreeName}` : '主工作区';
  const fullTooltip = [
    `分支：${branch}`,
    linked ? `独立工作树：${worktreeName}` : `主工作区：${worktreeName}`,
    chat.cwd ? `路径：${chat.cwd}` : '',
    chat.projectCwd && chat.projectCwd !== chat.cwd ? `所属主仓库：${chat.projectCwd}` : '',
  ].filter(Boolean).join('\n');

  return <div
    className={OVERVIEW_CONTEXT_CLASS}
    data-overview-workspace-context=""
    data-workspace-kind={linked ? 'worktree' : 'main'}
    data-workspace-branch={gitSummary?.head ?? ''}
    title={fullTooltip}
  >
    <span className={OVERVIEW_CONTEXT_BRANCH_CLASS}>
      <GitBranch size={12} className="flex-none text-[var(--sa-link,var(--prism-violet))]" aria-hidden="true" />
      <span className="truncate">{branch}</span>
    </span>
    <span className="text-ink-faint flex-none" aria-hidden="true">·</span>
    <span className={linked ? OVERVIEW_CONTEXT_LINKED_BADGE_CLASS : OVERVIEW_CONTEXT_BADGE_CLASS}>
      {linked
        ? <GitFork size={11} className="flex-none" aria-hidden="true" />
        : <FolderGit2 size={11} className="flex-none" aria-hidden="true" />}
      <span className="truncate">{worktreeLabel}</span>
    </span>
  </div>;
}
