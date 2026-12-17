/** 只读实时 Git 差异状态钩子：按会话事件防抖刷新摘要，抽屉打开时按需拉取单文件差异。 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProviderScope } from '@omp-bot/protocol';
import type { Desktop, GitDiffScope, GitFileDiffDetail, GitReviewSummary } from '../../shared/desktop';
import type { Chat } from '../model';

const REFRESH_DEBOUNCE_MS = 300;
const DETAIL_CACHE_LIMIT = 64;

/** 供概览入口与审阅抽屉共享的实时 Git 差异控制器。 */
export interface GitReviewController {
  /** 当前工作区是否为有效 Git 仓库。 */
  isRepo: boolean;
  /** 当前展示模式：未提交改动或对比分支。 */
  scope: GitDiffScope;
  /** 用户选中的对比基线分支。 */
  baseRef?: string;
  /** 最近一次拉取的只读摘要。 */
  summary?: GitReviewSummary;
  /** 正在拉取摘要。 */
  loading: boolean;
  /** 摘要查询失败提示。 */
  error?: string;
  /** 当前选中的相对路径。 */
  selectedPath?: string;
  /** 当前选中文件的按需文本差异。 */
  detail?: GitFileDiffDetail;
  /** 正在加载单文件文本差异。 */
  detailLoading: boolean;
  /** 单文件加载失败提示。 */
  detailError?: string;
  /** 切换未提交改动 / 对比分支模式。 */
  setScope(scope: GitDiffScope): void;
  /** 切换对比分支基线。 */
  setBaseRef(ref: string): void;
  /** 切换选中的文件。 */
  selectPath(path: string): void;
  /** 立即刷新当前摘要并失效缓存。 */
  refresh(): void;
}

function resolveWorkspaceClient(injected?: Desktop['workspace']): Desktop['workspace'] | undefined {
  if (injected) return injected;
  if (typeof window === 'undefined') return undefined;
  return window.ompDesktop?.workspace;
}

function buildScope(chat: Chat): ProviderScope | undefined {
  if (!chat.cwd || chat.blocked === 'offline') return undefined;
  if (chat.tab?.tabId) {
    return {
      cwd: chat.cwd,
      tabId: chat.tab.tabId,
      ...(chat.tab.sessionPath && { sessionPath: chat.tab.sessionPath }),
    };
  }
  return {
    cwd: chat.cwd,
    ...(chat.path && { sessionPath: chat.path }),
  };
}

/** 仅在浏览器运行时向主进程只读查询 Git 状态；SSR、非 Git 与离线回放静默降级。 */
export function useGitReview(
  chat: Chat,
  drawerInGitMode: boolean,
  options?: {
    /** 注入桌面 workspace 客户端（测试用）。 */ workspace?: Desktop['workspace'];
    /** 窗口是否处于前台，用于失焦回焦后自动刷新。 */ foreground?: boolean;
  },
): GitReviewController {
  const workspace = resolveWorkspaceClient(options?.workspace);
  const foreground = options?.foreground ?? true;
  const providerScope = useMemo(() => buildScope(chat), [chat.cwd, chat.blocked, chat.tab?.tabId, chat.tab?.sessionPath, chat.path]);
  const [scope, setScopeState] = useState<GitDiffScope>('uncommitted');
  const [baseRef, setBaseRefState] = useState<string | undefined>();
  const [summary, setSummary] = useState<GitReviewSummary | undefined>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [selectedPath, setSelectedPath] = useState<string | undefined>();
  const [detail, setDetail] = useState<GitFileDiffDetail | undefined>();
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | undefined>();
  const [nonce, setNonce] = useState(0);

  const summaryReq = useRef(0);
  const detailReq = useRef(0);
  const cache = useRef(new Map<string, GitFileDiffDetail>());
  const lastChat = useRef(chat.id);

  // 切换会话或工作目录时清空旧会话缓存，避免短暂串显上一项目数据。
  useEffect(() => {
    if (lastChat.current === chat.id) return;
    lastChat.current = chat.id;
    summaryReq.current++;
    detailReq.current++;
    cache.current.clear();
    setScopeState('uncommitted');
    setBaseRefState(undefined);
    setSummary(undefined);
    setError(undefined);
    setSelectedPath(undefined);
    setDetail(undefined);
    setDetailError(undefined);
  }, [chat.id]);

  const fetchSummary = useCallback((mode: GitDiffScope, base?: string) => {
    if (!workspace?.gitDiffSummary || !providerScope) {
      setSummary(undefined);
      setLoading(false);
      setError(undefined);
      return;
    }
    const id = ++summaryReq.current;
    setLoading(true);
    setError(undefined);
    void workspace.gitDiffSummary(providerScope, mode, mode === 'branch' ? base : undefined).then(
      result => {
        if (summaryReq.current !== id) return;
        setSummary(result);
        setLoading(false);
        if (result.scope === 'branch' && result.baseRef && !base) setBaseRefState(result.baseRef);
      },
      err => {
        if (summaryReq.current !== id) return;
        setLoading(false);
        setError(err instanceof Error ? err.message : '无法读取工作区 Git 改动');
      },
    );
  }, [workspace, providerScope]);

  // 会话打开、切换对比模式/基线、抽屉打开或手动刷新时立即拉取。
  useEffect(() => {
    fetchSummary(scope, baseRef);
  }, [fetchSummary, scope, baseRef, nonce, drawerInGitMode]);

  // 轮次改动、后台任务变化或窗口回到前台时防抖 300ms 刷新。
  const lastTurn = chat.turns?.at(-1);
  const signal = `${chat.running}:${lastTurn?.ended ?? ''}:${lastTurn?.completions ?? 0}:${lastTurn?.turnDiff?.files.length ?? 0}:${lastTurn?.turnDiff?.totals?.added ?? ''}:${lastTurn?.turnDiff?.totals?.removed ?? ''}:${chat.jobs?.running ?? 0}:${chat.jobs?.pendingDelivery ?? 0}:${foreground ? 1 : 0}`;
  const initialSignal = useRef(true);
  useEffect(() => {
    if (initialSignal.current) {
      initialSignal.current = false;
      return;
    }
    if (!workspace?.gitDiffSummary || !providerScope) return;
    const timer = window.setTimeout(() => fetchSummary(scope, baseRef), REFRESH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [signal, fetchSummary, scope, baseRef, workspace, providerScope]);

  const files = summary?.isRepo ? summary.files : [];
  const activeFile = useMemo(
    () => (selectedPath ? files.find(item => item.path === selectedPath) : undefined) ?? files[0],
    [files, selectedPath],
  );

  // 仅当抽屉当前停留在 Git 模式且选中了有效文件时，按需读取单文件差异详情。
  useEffect(() => {
    if (!drawerInGitMode || !activeFile || !summary?.isRepo || !workspace?.gitFileDiff || !providerScope) {
      setDetail(undefined);
      setDetailLoading(false);
      setDetailError(undefined);
      return;
    }
    const cacheKey = `${chat.id}\0${summary.scope}\0${summary.baseRef ?? ''}\0${summary.sampledAt}\0${activeFile.path}\0${activeFile.oldPath ?? ''}`;
    const cached = cache.current.get(cacheKey);
    if (cached) {
      setDetail(cached);
      setDetailLoading(false);
      setDetailError(undefined);
      return;
    }
    const id = ++detailReq.current;
    setDetailLoading(true);
    setDetailError(undefined);
    void workspace.gitFileDiff(providerScope, activeFile.path, summary.scope, summary.baseRef, activeFile.oldPath).then(
      result => {
        if (detailReq.current !== id) return;
        if (cache.current.size >= DETAIL_CACHE_LIMIT) {
          const oldest = cache.current.keys().next().value;
          if (oldest !== undefined) cache.current.delete(oldest);
        }
        cache.current.set(cacheKey, result);
        setDetail(result);
        setDetailLoading(false);
      },
      err => {
        if (detailReq.current !== id) return;
        setDetail(undefined);
        setDetailLoading(false);
        setDetailError(err instanceof Error ? err.message : '无法读取文件差异');
      },
    );
  }, [drawerInGitMode, activeFile, summary?.isRepo, summary?.scope, summary?.baseRef, summary?.sampledAt, workspace, providerScope, chat.id]);

  const setScope = useCallback((next: GitDiffScope) => {
    setScopeState(next);
    setDetail(undefined);
  }, []);

  const setBaseRef = useCallback((ref: string) => {
    setBaseRefState(ref);
    setDetail(undefined);
  }, []);

  const refresh = useCallback(() => {
    cache.current.clear();
    setNonce(n => n + 1);
  }, []);

  return {
    isRepo: Boolean(summary?.isRepo),
    scope,
    baseRef: summary?.baseRef ?? baseRef ?? summary?.baseCandidates[0],
    summary,
    loading,
    error,
    selectedPath: activeFile?.path,
    detail,
    detailLoading,
    detailError,
    setScope,
    setBaseRef,
    selectPath: setSelectedPath,
    refresh,
  };
}
