/** 右侧精修计划审阅与源码编辑抽屉：单行 44px 顶栏、按需目录浮层、杂志排版、极简双行底栏。 */
import { ChevronDown, Lightbulb, Maximize2, Minimize2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PlanReviewChoiceId } from '@omp-bot/protocol';
import { MarkdownBody } from '../components/markdown';
import { FileLinkSession } from '../components/markdown/file-links';
import { Popover, Tooltip } from '../components/ui';
import { cn } from '../lib/cn';
import type { Chat } from '../model';
import { useWorkbench } from '../store';
import { PlanFooter } from './footer';
import {
  PL_BADGE_CLASS, PL_BODY_CLASS, PL_DRAWER_CLASS, PL_EDITOR_CLASS, PL_EMPTY_CLASS,
  PL_HEADER_CLASS, PL_HEADER_TITLE_CLASS, PL_HEAD_ICON_CLASS, PL_ICON_BTN_CLASS,
  PL_MENU_ITEM_CLASS, PL_PATH_CLASS, PL_PREVIEW_CLASS, PL_SUBBAR_BTN_CLASS, PL_SUBBAR_CLASS,
  PL_SYNC_CLASS, PL_SYNC_OK_CLASS, PL_TABS_CLASS, PL_TAB_BTN_ACTIVE, PL_TAB_BTN_BASE,
  PL_TAB_BTN_IDLE, PL_TOC_LEVEL_CLASS, PL_TOC_MENU_CLASS,
} from './styles';
import { extractPlanHeadings } from './toc';

interface PlanDrawerProps {
  /** 当前会话。 */ chat: Chat;
  /** 是否处于通栏放大态。 */ expanded: boolean;
  /** 切换通栏放大。 */ onExpand(value: boolean): void;
  /** 关闭抽屉。 */ onClose(): void;
  /** 嵌入统一右侧抽屉时省去外层抽屉壳与放大/关闭按钮。 */ embedded?: boolean;
}

/** 与 ReviewDrawer 共享同一右栏几何与互斥导航，支持预览、实时源码回写与五动作闭环。 */
export function PlanDrawer({ chat, expanded, onExpand, onClose, embedded }: PlanDrawerProps) {
  const plan = chat.plan;
  const review = plan?.review;
  const [tab, setTab] = useState<'preview' | 'source'>('preview');
  const [tocOpen, setTocOpen] = useState(false);
  const [draft, setDraft] = useState(review?.planContent ?? '');
  const [syncState, setSyncState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [busy, setBusy] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const syncTimer = useRef<number | undefined>(undefined);
  const lastReviewId = useRef<string | undefined>(review?.reviewId);

  useEffect(() => {
    if (review && review.reviewId !== lastReviewId.current) {
      lastReviewId.current = review.reviewId;
      setDraft(review.planContent);
      setSyncState('idle');
      setTab('preview');
    } else if (review && syncState === 'idle' && draft !== review.planContent) {
      setDraft(review.planContent);
    }
  }, [review?.reviewId, review?.planContent]);

  useEffect(() => () => window.clearTimeout(syncTimer.current), []);

  const content = review ? draft : '';
  const headings = useMemo(() => extractPlanHeadings(content), [content]);
  const title = review?.title ?? plan?.title ?? '计划草案';
  const filePath = review?.planFilePath ?? plan?.planFilePath ?? plan?.approvedPlanFilePath ?? 'local://PLAN.md';
  const statusLabel = review ? '待审阅' : plan?.status === 'planning' ? '规划中' : '已批准';
  const statusTone = review ? 'plan' : plan?.status === 'planning' ? 'plan' : 'approved';

  function handleSourceChange(value: string) {
    setDraft(value);
    setSyncState('saving');
    window.clearTimeout(syncTimer.current);
    const reviewId = review?.reviewId;
    syncTimer.current = window.setTimeout(() => {
      void useWorkbench.getState().planUpdateDraft(value, reviewId)
        .then(() => setSyncState('saved'))
        .catch(() => setSyncState('idle'));
    }, 380);
  }

  function jumpToHeading(index: number) {
    setTocOpen(false);
    const nodes = bodyRef.current?.querySelectorAll('h1, h2, h3');
    nodes?.[index]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function handleSave() {
    window.clearTimeout(syncTimer.current);
    setBusy(true);
    try {
      await useWorkbench.getState().planSave({ content: content || undefined, pickPath: true });
    } finally {
      setBusy(false);
    }
  }

  async function handleResolve(
    choice: Exclude<PlanReviewChoiceId, 'save'>,
    options: { tierIndex?: number; feedback?: string },
  ) {
    if (!review || busy) return;
    window.clearTimeout(syncTimer.current);
    setBusy(true);
    try {
      const result = await useWorkbench.getState().planResolveReview({
        reviewId: review.reviewId,
        choice,
        tierIndex: options.tierIndex,
        feedback: options.feedback,
        ...(syncState !== 'idle' ? { editedContent: draft } : {}),
      });
      if (result?.accepted) {
        setSyncState('idle');
        onClose();
      }
    } finally {
      setBusy(false);
    }
  }

  const contentView = <>
    <div className={PL_SUBBAR_CLASS}>
      {embedded && <span className={PL_BADGE_CLASS} data-tone={statusTone}>{statusLabel}</span>}
      <code className={PL_PATH_CLASS} title={filePath}>{filePath}</code>
      {syncState === 'saving' && <span className={PL_SYNC_CLASS}>同步中…</span>}
      {syncState === 'saved' && <span className={PL_SYNC_OK_CLASS}>已同步草案</span>}
      {embedded && review && <div className={PL_TABS_CLASS} role="tablist" aria-label="计划视图切换">
        <button type="button" role="tab" id="planTabPreview"
          className={cn(PL_TAB_BTN_BASE, tab === 'preview' ? PL_TAB_BTN_ACTIVE : PL_TAB_BTN_IDLE)}
          aria-selected={tab === 'preview'} onClick={() => setTab('preview')}>预览</button>
        <button type="button" role="tab" id="planTabSource"
          className={cn(PL_TAB_BTN_BASE, tab === 'source' ? PL_TAB_BTN_ACTIVE : PL_TAB_BTN_IDLE)}
          aria-selected={tab === 'source'} onClick={() => { setTocOpen(false); setTab('source'); }}>源码</button>
      </div>}
      {review && tab === 'preview' && headings.length > 0 && <Popover.Root open={tocOpen} onOpenChange={setTocOpen}>
        <Popover.Trigger asChild>
          <button type="button" className={PL_SUBBAR_BTN_CLASS} id="planTocTrigger" aria-label="章节目录">
            <span>目录 · {headings.length} 节</span>
            <ChevronDown size={12} aria-hidden="true" />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className={PL_TOC_MENU_CLASS} side="bottom" align="end" sideOffset={5} collisionPadding={10}>
            {headings.map(item => <button key={item.index} type="button"
              className={cn(PL_MENU_ITEM_CLASS, 'pl-toc-item', PL_TOC_LEVEL_CLASS[item.level])}
              data-level={item.level} onClick={() => jumpToHeading(item.index)}>
              <span>{item.text}</span>
            </button>)}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>}
    </div>

    <div className={PL_BODY_CLASS}>
      {review ? (tab === 'preview'
        ? <div className={PL_PREVIEW_CLASS} ref={bodyRef} tabIndex={0} aria-label="计划正文预览">
            <FileLinkSession chat={chat}><MarkdownBody text={content} /></FileLinkSession>
          </div>
        : <textarea id="planSourceEditor" className={PL_EDITOR_CLASS} value={draft} spellCheck={false}
            aria-label="编辑计划源码" onChange={e => handleSourceChange(e.currentTarget.value)} />)
        : <div className={PL_EMPTY_CLASS}>
            <Lightbulb size={20} aria-hidden="true" />
            <p>{plan?.status === 'planning'
              ? (chat.running ? '正在规划并整理方案草案，提交审阅后将自动呈现至此。' : '计划模式已开启。描述你的目标后，助手将在只读调研后把方案草案提交至此审阅。')
              : '计划已批准并转入执行阶段，可在对话流查看实时实施进展。'}</p>
          </div>}
    </div>

    {review && <PlanFooter key={review.reviewId} review={review} content={draft} edited={syncState !== 'idle'}
      busy={busy} onSave={() => void handleSave()} onResolve={(choice, opts) => void handleResolve(choice, opts)} />}
  </>;

  if (embedded) {
    return <div id="planDrawer" className="flex flex-col flex-1 min-h-0 min-w-0 overflow-hidden"
      aria-label="计划审阅" data-plan-drawer={plan?.status ?? 'inactive'}>{contentView}</div>;
  }

  return <aside id="planDrawer" className={PL_DRAWER_CLASS} aria-label="计划审阅"
    data-plan-drawer={plan?.status ?? 'inactive'} data-expanded={expanded || undefined}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
      if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return;
      event.preventDefault();
      if (expanded) onExpand(false);
      else onClose();
    }}>
    <header className={PL_HEADER_CLASS}>
      <Lightbulb className={PL_HEAD_ICON_CLASS} size={15} aria-hidden="true" />
      <h2 className={PL_HEADER_TITLE_CLASS} title={filePath}>{title}</h2>
      <span className={PL_BADGE_CLASS} data-tone={statusTone}>{statusLabel}</span>
      {review && <div className={PL_TABS_CLASS} role="tablist" aria-label="计划视图切换">
        <button type="button" role="tab" id="planTabPreview"
          className={cn(PL_TAB_BTN_BASE, tab === 'preview' ? PL_TAB_BTN_ACTIVE : PL_TAB_BTN_IDLE)}
          aria-selected={tab === 'preview'} onClick={() => setTab('preview')}>预览</button>
        <button type="button" role="tab" id="planTabSource"
          className={cn(PL_TAB_BTN_BASE, tab === 'source' ? PL_TAB_BTN_ACTIVE : PL_TAB_BTN_IDLE)}
          aria-selected={tab === 'source'} onClick={() => { setTocOpen(false); setTab('source'); }}>源码</button>
      </div>}
      <Tooltip text={expanded ? '还原面板' : '放大面板'}>
        <button type="button" className={PL_ICON_BTN_CLASS} aria-label={expanded ? '还原面板' : '放大面板'} onClick={() => onExpand(!expanded)}>
          {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </button>
      </Tooltip>
      <Tooltip text="收起计划面板">
        <button type="button" className={PL_ICON_BTN_CLASS} id="planCloseBtn" aria-label="收起计划面板" onClick={onClose}>
          <X size={16} />
        </button>
      </Tooltip>
    </header>
    {contentView}
  </aside>;
}
