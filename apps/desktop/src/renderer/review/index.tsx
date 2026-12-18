/** 统一改动审阅入口与右侧抽屉：支持实时 Git（未提交/对比分支）、本轮改动与会话快照四种只读视图。 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, FileDiff, Info, Maximize2, Minimize2, X } from 'lucide-react';
import type { Desktop } from '../../shared/desktop';
import { Tooltip } from '../components/ui';
import { cn } from '../lib/cn';
import type { Chat } from '../model';
import { GitReviewView } from './git-review-view';
import type { OpenReview } from './open';
import { fileKey, reviewTarget, sessionReview, type ReviewFile, type ReviewVersion, type SessionReview } from './review-data';
import { ReviewCountsView, SnapshotReviewView } from './snapshot-review-view';
import {
  RV_DRAWER_CLASS, RV_HEADER_CLASS, RV_HEADER_TITLE_CLASS, RV_ICON_BTN_CLASS,
  RV_MODES_CLASS, RV_MODE_BTN_ACTIVE, RV_MODE_BTN_BASE, RV_MODE_BTN_IDLE,
  RV_NOTICE_CLASS, RV_RECEIPT_CLASS, RV_RECEIPT_SMALL_CLASS, RV_SUMMARY_CLASS,
  RV_SUMMARY_LABEL_CLASS, RV_SUMMARY_SMALL_CLASS,
} from './styles';
import { turnReview } from './turn-diff-adapter';
import { useGitReview, type GitReviewController } from './use-git-review';

/** 审阅抽屉的四种只读视图模式。 */
export type ReviewMode = 'uncommitted' | 'branch' | 'turn' | 'session';

interface ReviewNavigation {
  /** 当前互斥抽屉是否为审阅。 */ open: boolean;
  /** 打开审阅，并告知确切的返回焦点。 */ onOpen(source?: HTMLElement): void;
  /** 返回概览或主界面。 */ onClose(): void;
  /** 同步通栏覆盖状态，以免键盘进入被覆盖的主界面。 */ onExpand?(expanded: boolean): void;
  /** 可选注入桌面 workspace 客户端（测试或显式传递）。 */ workspace?: Desktop['workspace'];
  /** 窗口前台状态，驱动回焦刷新实时 Git 改动。 */ foreground?: boolean;
}

interface Selection {
  /** 选择仅属于原会话。 */ chatId: string;
  /** 完整文件身份。 */ file: string;
  /** 用户选择的独立快照段；缺省跟随最新留存版本。 */ version?: string;
}

/** 概览入口和只读抽屉共享的审阅视图控制器。 */
export interface ReviewPanel extends SessionReview {
  /** 从具体工具调用进入会话快照视图，同时附带从单轮 Diff 卡直达本轮改动视图的方法。 */ reveal: OpenReview;
  /** 从单轮底部 Diff 卡直接打开「本轮改动」视图并定位目标文件。 */ openTurn(source: HTMLElement, turnId: string, path?: string): void;
  /** 事实与当前选择所属的会话。 */ chatId: string;
  /** 当前是否展示审阅抽屉。 */ open: boolean;
  /** 概览入口始终可见；没有改动时抽屉只展示空态。 */ available: boolean;
  /** 当前抽屉激活的视图模式。 */ mode: ReviewMode;
  /** 切换抽屉视图模式。 */ setMode(mode: ReviewMode): void;
  /** 实时只读 Git 差异状态。 */ git: GitReviewController;
  /** 当前「本轮改动」视图关联的汇总数据。 */ turnData?: SessionReview;
  /** 当前「本轮改动」视图选中的文件。 */ turnFile?: ReviewFile;
  /** 当前「本轮改动」视图的文件索引。 */ turnIndex: number;
  /** 当前「本轮改动」视图选中的版本段。 */ turnVersion?: ReviewVersion;
  /** 选择「本轮改动」中的文件。 */ selectTurnFile(key: string): void;
  /** 会话快照视图当前选中的文件。 */ file?: ReviewFile;
  /** 会话快照视图当前文件索引。 */ index: number;
  /** 会话快照视图当前版本段。 */ version?: ReviewVersion;
  /** 打开审阅、记录返回焦点。 */ show(source: HTMLElement): void;
  /** 收起审阅。 */ close(): void;
  /** 将占据主区的状态同步给工作区。 */ reportExpand?(expanded: boolean): void;
  /** 根据完整路径身份切换会话快照文件。 */ selectFile(key: string): void;
  /** 选择会话快照文件的历史段。 */ selectVersion(id: string): void;
}

/** 汇总当前会话的实时 Git 差异、单轮全树差异与历史快照，抽屉开合可由工作区托管。 */
export function useReviewPanel(chat: Chat, navigation?: ReviewNavigation): ReviewPanel {
  const sessionData = useMemo(() => sessionReview(chat.turns, chat.cwd), [chat.turns, chat.cwd]);
  const [localOpen, setLocalOpen] = useState<string>();
  const [modeState, setModeState] = useState<{ chatId: string; mode: ReviewMode }>();
  const [sessionSel, setSessionSel] = useState<Selection>();
  const [turnSel, setTurnSel] = useState<{ chatId: string; turnId: string; file?: string }>();

  const open = navigation?.open ?? localOpen === chat.id;
  const rawMode = modeState?.chatId === chat.id ? modeState.mode : undefined;
  const gitActive = open && (rawMode === 'uncommitted' || rawMode === 'branch' || rawMode === undefined);
  const git = useGitReview(chat, gitActive, { workspace: navigation?.workspace, foreground: navigation?.foreground });

  // 找到当前定位的单轮（或最近一个有改动的轮次）作为「本轮改动」视图数据源。
  const targetTurn = useMemo(() => {
    const turns = chat.turns ?? [];
    if (turnSel?.chatId === chat.id) {
      const explicit = turns.find(item => item.id === turnSel.turnId);
      if (explicit) return explicit;
    }
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i].turnDiff?.files.length) return turns[i];
    }
    return undefined;
  }, [chat.turns, chat.id, turnSel]);
  const turnData = useMemo(() => (targetTurn ? turnReview(targetTurn, chat.cwd) : undefined), [targetTurn, chat.cwd]);

  const effectiveMode: ReviewMode = useMemo(() => {
    if (rawMode === 'uncommitted' || rawMode === 'branch') return git.isRepo ? rawMode : 'session';
    if (rawMode === 'turn') return turnData?.files.length ? 'turn' : (git.isRepo ? 'uncommitted' : 'session');
    if (rawMode === 'session') return 'session';
    return git.isRepo ? git.scope : 'session';
  }, [rawMode, git.isRepo, git.scope, turnData?.files.length]);

  const openDrawer = useCallback((source: HTMLElement) => {
    if (navigation) navigation.onOpen(source);
    else setLocalOpen(chat.id);
  }, [navigation, chat.id]);

  const setMode = useCallback((next: ReviewMode) => {
    setModeState({ chatId: chat.id, mode: next });
    if (next === 'uncommitted' || next === 'branch') git.setScope(next);
  }, [chat.id, git]);

  const openTurn = useCallback((source: HTMLElement, turnId: string, path?: string) => {
    setTurnSel({ chatId: chat.id, turnId, file: path ? fileKey(path, chat.cwd) : undefined });
    setModeState({ chatId: chat.id, mode: 'turn' });
    openDrawer(source);
  }, [chat.id, chat.cwd, openDrawer]);

  const reveal = useMemo<OpenReview>(() => {
    const fn: OpenReview = (source, call, path) => {
      const target = reviewTarget(sessionData, chat.cwd, call, path);
      if (!target) return;
      setSessionSel({ chatId: chat.id, ...target });
      setModeState({ chatId: chat.id, mode: 'session' });
      openDrawer(source);
    };
    fn.openTurn = openTurn;
    return fn;
  }, [sessionData, chat.cwd, chat.id, openDrawer, openTurn]);

  const curSession = sessionSel?.chatId === chat.id ? sessionSel : undefined;
  const index = Math.max(0, sessionData.files.findIndex(file => file.key === curSession?.file));
  const file = sessionData.files[index];
  const version = file?.versions.find(candidate => candidate.id === curSession?.version) ?? file?.versions.at(-1);

  const turnFiles = turnData?.files ?? [];
  const turnKey = turnSel?.chatId === chat.id ? turnSel.file : undefined;
  const turnIndex = Math.max(0, turnFiles.findIndex(item => item.key === turnKey));
  const turnFile = turnFiles[turnIndex];
  const turnVersion = turnFile?.versions.at(-1);

  // 概览入口始终可打开；没有改动时抽屉只展示空态，不隐藏入口。
  const available = true;

  return {
    ...sessionData,
    chatId: chat.id,
    open,
    available,
    mode: effectiveMode,
    setMode,
    git,
    turnData,
    turnFile,
    turnIndex,
    turnVersion,
    selectTurnFile: (key: string) => {
      if (targetTurn) setTurnSel({ chatId: chat.id, turnId: targetTurn.id, file: key });
    },
    file,
    index,
    version,
    show: (source: HTMLElement) => {
      if (git.isRepo) {
        setModeState({ chatId: chat.id, mode: git.scope });
      } else {
        setModeState({ chatId: chat.id, mode: 'session' });
      }
      openDrawer(source);
    },
    close: () => (navigation ? navigation.onClose() : setLocalOpen(undefined)),
    reportExpand: navigation?.onExpand,
    reveal,
    openTurn,
    selectFile: (key: string) => setSessionSel({ chatId: chat.id, file: key }),
    selectVersion: id => { if (file) setSessionSel({ chatId: chat.id, file: file.key, version: id }); },
  };
}

interface Props {
  /** 当前会话的共享审阅状态。 */ panel: ReviewPanel;
  /** 嵌入统一右侧抽屉时省略外层抽屉壳与重复标题栏。 */ embedded?: boolean;
}

function sessionLabel(data: SessionReview) {
  return data.verified ? `${data.verified} 个文件` : '待核验';
}

/** 概览顶部审阅入口：Git 仓库显示实时未提交/分支改动，非 Git 或离线显示会话快照摘要。 */
export function ReviewSummary({ panel }: Props) {
  if (panel.git.isRepo && panel.git.summary && panel.git.summary.files.length > 0) {
    const { files, totals, scope, baseRef } = panel.git.summary;
    const tag = scope === 'branch' && baseRef ? `对比 ${baseRef} · ${files.length} 个文件` : `${files.length} 个文件`;
    return <button type="button" className={RV_SUMMARY_CLASS} data-review-summary="" data-review-source="git"
      aria-expanded={panel.open} onClick={event => panel.show(event.currentTarget)}>
      <FileDiff size={16} aria-hidden="true" />
      <span className={RV_SUMMARY_LABEL_CLASS}>审阅</span>
      <small className={RV_SUMMARY_SMALL_CLASS} title="当前工作区实时 Git 改动文件数（只读）">{tag}</small>
      <ReviewCountsView values={totals} />
      <ChevronRight size={14} aria-hidden="true" />
    </button>;
  }
  return <button type="button" className={RV_SUMMARY_CLASS} data-review-summary="" data-review-source="session"
    aria-expanded={panel.open} onClick={event => panel.show(event.currentTarget)}>
    <FileDiff size={16} aria-hidden="true" />
    <span className={RV_SUMMARY_LABEL_CLASS}>审阅</span>
    <small className={RV_SUMMARY_SMALL_CLASS} title={panel.files.length || panel.unlocated ? '留有历史快照的文件数' : '当前没有可审阅的改动'}>{panel.files.length || panel.unlocated ? sessionLabel(panel) : '暂无改动'}</small>
    {panel.totals && <ReviewCountsView values={panel.totals} />}
    <ChevronRight size={14} aria-hidden="true" />
  </button>;
}

function ModeTabs({ panel }: Props) {
  const tabs: { mode: ReviewMode; label: string; disabled?: boolean; title?: string }[] = [];
  if (panel.git.isRepo) {
    const canBranch = !panel.git.summary?.unborn && (panel.git.summary?.baseCandidates.length ?? 0) > 0;
    tabs.push({ mode: 'uncommitted', label: '未提交改动' });
    tabs.push({
      mode: 'branch',
      label: '对比分支',
      disabled: !canBranch,
      title: canBranch ? '对比当前分支与基线分支的全部改动' : '仓库尚无可供对比的基线分支',
    });
  }
  if (panel.turnData?.files.length) {
    tabs.push({ mode: 'turn', label: '本轮改动' });
  }
  if (panel.files.length > 0 || panel.unlocated > 0 || !tabs.length) {
    tabs.push({ mode: 'session', label: '会话快照' });
  }
  if (tabs.length <= 1) return null;
  return <div className={RV_MODES_CLASS} role="tablist" aria-label="审阅范围">
    {tabs.map(tab => {
      const selected = panel.mode === tab.mode;
      return <button key={tab.mode} type="button" role="tab" data-review-mode={tab.mode}
        className={cn(RV_MODE_BTN_BASE, selected ? RV_MODE_BTN_ACTIVE : RV_MODE_BTN_IDLE)}
        aria-selected={selected} disabled={tab.disabled} title={tab.title}
        onClick={() => panel.setMode(tab.mode)}>{tab.label}</button>;
    })}
  </div>;
}

function DrawerView({ panel, embedded }: Props) {
  const [expanded, setExpanded] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { if (!embedded) heading.current?.focus({ preventScroll: true }); }, [embedded]);

  function resize(value: boolean) {
    setExpanded(value);
    panel.reportExpand?.(value);
  }

  const isGit = panel.mode === 'uncommitted' || panel.mode === 'branch';
  const isTurn = panel.mode === 'turn';
  const activeSnapshotData = isTurn ? panel.turnData : panel;

  const body = <>
    <ModeTabs panel={panel} />

    {isGit ? (
      <GitReviewView git={panel.git} />
    ) : isTurn && activeSnapshotData ? (
      <>
        <div className={RV_RECEIPT_CLASS}>
          <span>本轮 {activeSnapshotData.files.length} 个文件</span>
          {activeSnapshotData.totals && <ReviewCountsView values={activeSnapshotData.totals} />}
          <small className={RV_RECEIPT_SMALL_CLASS} title={activeSnapshotData.partial ? '部分文件为二进制、过大、已脱敏或含外部改写' : '仅包含本轮主代理与子代理产生的改动'}>
            本轮全树改动 · 只读
          </small>
        </div>
        <SnapshotReviewView data={activeSnapshotData} scopeTitle="本轮改动文件"
          emptyMessage="本轮暂无可审阅的文件改动。" file={panel.turnFile} index={panel.turnIndex}
          version={panel.turnVersion} selectFile={panel.selectTurnFile} selectVersion={() => {}} />
      </>
    ) : (
      <>
        {(panel.files.length > 0 || panel.unlocated > 0) && <div className={RV_RECEIPT_CLASS}>
          <span>{sessionLabel(panel)}</span>
          {panel.totals && <ReviewCountsView values={panel.totals} />}
          <small className={RV_RECEIPT_SMALL_CLASS} title={panel.partial ? '部分版本未留存或不连续，段间变化不计入' : '以会话留存的历史快照为准'}>
            仅统计可核验的改动 · 只读
          </small>
        </div>}
        {panel.unlocated > 0 && <p className={RV_NOTICE_CLASS}>
          <Info size={14} aria-hidden="true" />有 {panel.unlocated} 次调用未保留可核对的文件路径。
        </p>}
        <SnapshotReviewView data={panel} scopeTitle="会话文件"
          emptyMessage="当前会话还没有可审阅的文件改动。" file={panel.file} index={panel.index}
          version={panel.version} selectFile={panel.selectFile} selectVersion={panel.selectVersion} />
      </>
    )}
  </>;

  if (embedded) {
    return <div className="flex flex-col flex-1 min-h-0 min-w-0 overflow-hidden" aria-label="改动审阅"
      data-review-drawer="" data-review-active-mode={panel.mode}>{body}</div>;
  }

  return <aside className={RV_DRAWER_CLASS} aria-label="改动审阅"
    data-review-drawer="" data-review-active-mode={panel.mode} data-expanded={expanded ? 'true' : undefined}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      if (expanded) resize(false);
      else panel.close();
    }}>
    <header className={RV_HEADER_CLASS}>
      <FileDiff size={17} aria-hidden="true" />
      <h2 ref={heading} className={RV_HEADER_TITLE_CLASS} tabIndex={-1}>改动审阅</h2>
      <Tooltip text={expanded ? '还原审阅' : '放大审阅'}>
        <button type="button" className={RV_ICON_BTN_CLASS} data-review-expand=""
          aria-label={expanded ? '还原审阅' : '放大审阅'} aria-pressed={expanded} onClick={() => resize(!expanded)}>
          {expanded ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
        </button>
      </Tooltip>
      <Tooltip text="收起审阅" shortcut="Esc">
        <button type="button" className={RV_ICON_BTN_CLASS} data-review-close="" aria-label="收起审阅" onClick={panel.close}>
          <X size={16} aria-hidden="true" />
        </button>
      </Tooltip>
    </header>
    {body}
  </aside>;
}

/** 审阅与其他右侧抽屉互斥，关闭后仅保留会话内的文件和版本选择。 */
export function ReviewDrawer({ panel, embedded }: Props) {
  return panel.open || embedded ? <DrawerView key={panel.chatId} panel={panel} embedded={embedded} /> : null;
}
