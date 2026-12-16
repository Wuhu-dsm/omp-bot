/** 会话概览和审阅抽屉共用当前分支的本地证据，不发起宿主请求。 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, FileDiff, Info, Maximize2, Minimize2, X } from 'lucide-react';
import { fileInfo } from '../components/markdown/syntax';
import { Tooltip } from '../components/ui';
import type { Chat } from '../model';
import { FileMark } from '../stream/file-mark';
import { PreviewCode } from '../stream/preview-code';
import { sessionReview, type ReviewCounts, type ReviewFile, type ReviewVersion, type SessionReview } from './review-data';
import './review.css';

import { reviewTarget } from './review-data';

interface ReviewNavigation {
  /** 当前互斥抽屉是否为审阅。 */ open: boolean;
  /** 打开审阅，并告知确切的返回焦点。 */ onOpen(source?: HTMLElement): void;
  /** 返回概览或主界面。 */ onClose(): void;
  /** 同步通栏覆盖状态，以免键盘进入被覆盖的主界面。 */ onExpand?(expanded: boolean): void;
}

interface Selection {
  /** 选择仅属于原会话。 */ chatId: string;
  /** 完整文件身份。 */ file: string;
  /** 用户选择的独立快照段；缺省跟随该文件最新留存的版本。 */ version?: string;
}

/** 概览入口和只读抽屉共享的会话审阅视图。 */
export interface ReviewPanel extends SessionReview {
  /** 从具体工具调用进入相应文件版本。 */ reveal(source: HTMLElement, toolId: string, path?: string): void;
  /** 事实与当前选择所属的会话。 */ chatId: string;
  /** 当前是否展示审阅抽屉。 */ open: boolean;
  /** 会话有至少一条可展示的写入记录。 */ available: boolean;
  /** 所选文件，空态时缺省。 */ file?: ReviewFile;
  /** 当前文件在导航中的索引。 */ index: number;
  /** 所选的独立历史快照段。 */ version?: ReviewVersion;
  /** 打开审阅、记录返回焦点。 */ show(source: HTMLElement): void;
  /** 收起审阅。 */ close(): void;
  /** 将占据主区的状态同步给工作区。 */ reportExpand?(expanded: boolean): void;
  /** 根据完整路径身份切换文件。 */ selectFile(key: string): void;
  /** 选择该文件的历史快照段。 */ selectVersion(id: string): void;
}

/** 从活动分支选择文件和可核验的版本，抽屉开合可由工作区托管。 */
export function useReviewPanel(chat: Chat, navigation?: ReviewNavigation): ReviewPanel {
  const data = useMemo(() => sessionReview(chat.turns, chat.cwd), [chat.turns, chat.cwd]);
  const [localOpen, setLocalOpen] = useState<string>();
  const [selection, setSelection] = useState<Selection>();
  const current = selection?.chatId === chat.id ? selection : undefined;
  const index = Math.max(0, data.files.findIndex(file => file.key === current?.file));
  const file = data.files[index];
  const version = file?.versions.find(candidate => candidate.id === current?.version) ?? file?.versions.at(-1);
  return {
    ...data, chatId: chat.id, open: navigation?.open ?? localOpen === chat.id,
    available: data.files.length > 0 || data.unlocated > 0, file, index, version,
    show: (source: HTMLElement) => navigation ? navigation.onOpen(source) : setLocalOpen(chat.id),
    close: () => navigation ? navigation.onClose() : setLocalOpen(undefined),
    reportExpand: navigation?.onExpand,
    reveal(source, call, path) {
      const target = reviewTarget(data, chat.cwd, call, path);
      if (!target) return;
      setSelection({ chatId: chat.id, ...target });
      if (navigation) navigation.onOpen(source);
      else setLocalOpen(chat.id);
    },
    selectFile: (key: string) => setSelection({ chatId: chat.id, file: key }),
    selectVersion: id => { if (file) setSelection({ chatId: chat.id, file: file.key, version: id }); },
  };
}

interface Props {
  /** 当前会话的共享审阅状态。 */ panel: ReviewPanel;
}

function Counts({ values, segment }: {
  /** 只展示已核验的增删行。 */ values: ReviewCounts;
  /** 标注当前快照段，而不是整个会话。 */ segment?: boolean;
}) {
  return <span className="rv-counts" data-review-counts={segment ? 'version' : 'total'}
    data-added={values.added} data-removed={values.removed} aria-label={`新增 ${values.added} 行，删除 ${values.removed} 行`}>
    <span aria-hidden="true">+{values.added}</span><span aria-hidden="true">−{values.removed}</span>
  </span>;
}

function overviewLabel(panel: Props['panel']) {
  return panel.verified ? `${panel.verified} 个文件` : '待核验';
}

/** 有写入证据时在概览顶部露出审阅入口；缺版本的记录不冒充计数。 */
export function ReviewSummary({ panel }: Props) {
  if (!panel.available) return null;
  return <button type="button" className="rv-summary" data-review-summary="" aria-expanded={panel.open}
    onClick={event => panel.show(event.currentTarget)}>
    <FileDiff size={16} aria-hidden="true" /><span className="rv-summary-label">改动审阅</span>
    <small title={panel.verified ? '留有历史快照的文件数' : '写入调用没有留存可核对的快照'}>{overviewLabel(panel)}</small>
    {panel.totals && <Counts values={panel.totals} />}
    <ChevronRight size={14} aria-hidden="true" />
  </button>;
}

const gaps = {
  missing: '中间缺少完整的文件快照，不能合并这些差异。',
  different: '本段起始内容与上一段结束内容不同，段间变化不计入增删。',
  overlap: '记录不足以确认两段的写入先后，分别展示各自的差异。',
} as const;

function Versions({ panel }: Props) {
  const { file, version } = panel;
  if (!file || file.versions.length < 2) return null;
  return <div className="rv-versions" role="group" aria-label="历史快照段">
    {file.versions.map(({ id, counts }, index) => <button type="button" key={id} data-review-version={index + 1}
      aria-pressed={version?.id === id} title={counts ? undefined : '这段没有完整的前后快照'}
      onClick={() => panel.selectVersion(id)}>第 {index + 1} 段{!counts && ' · 无基线'}</button>)}
  </div>;
}

function ReviewContent({ panel }: Props) {
  const { file, version, index, files } = panel;
  const selected = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const item = selected.current;
    const view = list.current;
    if (!item || !view) return;
    const row = item.getBoundingClientRect();
    const viewport = view.getBoundingClientRect();
    if (row.top < viewport.top) view.scrollTop += row.top - viewport.top;
    else if (row.bottom > viewport.bottom) view.scrollTop += row.bottom - viewport.bottom;
  }, [file?.key]);

  if (!file || !version) return <p className="rv-empty">{panel.unlocated
    ? '会话记录未保留可核对的目标文件和快照。' : '当前会话还没有可审阅的文件改动。'}</p>;
  const { snapshot, counts } = version;
  const { name, language } = fileInfo(file.path);
  return <div className="rv-body">
    <nav className="rv-files" aria-label="会话改动文件">
      <h3>会话文件</h3>
      <ul ref={list}>
        {files.map(entry => {
          const item = fileInfo(entry.path);
          return <li key={entry.key}><button type="button" ref={entry.key === file.key ? selected : undefined}
            data-review-file={entry.path} aria-current={entry.key === file.key ? 'true' : undefined}
            title={entry.path} onClick={() => panel.selectFile(entry.key)}>
            <FileMark language={item.language} />
            <span className="rv-file-path"><strong>{item.name}</strong><small dir="ltr">{item.directory}</small></span>
            {entry.counts ? <Counts values={entry.counts} segment /> : <small>{entry.verified ? '无基线' : '无快照'}</small>}
          </button></li>;
        })}
      </ul>
    </nav>
    <section className="rv-detail" aria-label="历史文件差异">
      <div className="rv-file-head">
        <span className="rv-selected-path" title={file.path}>{name}</span>
        <div className="rv-file-step" role="group" aria-label="跨文件导航">
          <button type="button" className="rv-icon" aria-label="上一个文件" title="上一个文件" data-review-prev-file=""
            aria-disabled={!index || undefined} onClick={() => { if (index) panel.selectFile(files[index - 1].key); }}>
            <ChevronLeft size={16} aria-hidden="true" /></button>
          <span aria-label={`第 ${index + 1} 个文件，共 ${files.length} 个`}>{index + 1}/{files.length}</span>
          <button type="button" className="rv-icon" aria-label="下一个文件" title="下一个文件" data-review-next-file=""
            aria-disabled={index + 1 >= files.length || undefined} onClick={() => {
              if (index + 1 < files.length) panel.selectFile(files[index + 1].key);
            }}><ChevronRight size={16} aria-hidden="true" /></button>
        </div>
      </div>
      <Versions panel={panel} />
      {version.gap && <p className="rv-notice" data-review-version-gap={version.gap}>
        <Info size={14} aria-hidden="true" />{gaps[version.gap]}</p>}
      {snapshot ? <>
        {counts ? <div className="rv-evidence"><span>{version.operations === 1 ? '本次写入快照' : `连续 ${version.operations} 次写入的首尾快照`}</span>
          <Counts values={counts} segment />{!counts.added && !counts.removed && <small>首尾无文本差异</small>}</div>
          : <p className="rv-notice" data-review-no-baseline=""><Info size={14} aria-hidden="true" />未留存改动前的版本，仅显示操作后的快照。</p>}
        <div className="rv-diff" data-review-diff={counts ? 'verified' : 'after'}>
          <PreviewCode snapshot={snapshot} diff={Boolean(counts)} name={name} language={language} wrap={false} />
        </div>
      </> : <p className="rv-empty" data-review-no-baseline="">这次调用未留存文件快照，无法核验文件内容或增删。</p>}
    </section>
  </div>;
}

function DrawerView({ panel }: Props) {
  const [expanded, setExpanded] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);

  function resize(value: boolean) {
    setExpanded(value);
    panel.reportExpand?.(value);
  }

  return <aside className="sa-workspace-drawer rv-drawer desktop-file-preview" aria-label="改动审阅" data-review-drawer=""
    data-expanded={expanded ? 'true' : undefined} onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      if (expanded) resize(false);
      else panel.close();
    }}>
    <header className="rv-header">
      <FileDiff size={17} aria-hidden="true" /><h2 ref={heading} tabIndex={-1}>改动审阅</h2>
      <Tooltip text={expanded ? '还原审阅' : '放大审阅'}><button type="button" className="rv-icon" data-review-expand=""
        aria-label={expanded ? '还原审阅' : '放大审阅'} aria-pressed={expanded} onClick={() => resize(!expanded)}>
        {expanded ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
      </button></Tooltip>
      <Tooltip text="收起审阅" shortcut="Esc"><button type="button" className="rv-icon" data-review-close=""
        aria-label="收起审阅" onClick={panel.close}><X size={16} aria-hidden="true" /></button></Tooltip>
    </header>
    {panel.available && <div className="rv-receipt">
      <span>{overviewLabel(panel)}</span>{panel.totals && <Counts values={panel.totals} />}
      <small title={panel.partial ? '部分版本未留存或不连续，段间变化不计入' : '以会话留存的历史快照为准'}>
        仅统计可核验的改动 · 只读
      </small>
    </div>}
    {panel.unlocated > 0 && <p className="rv-notice"><Info size={14} aria-hidden="true" />有 {panel.unlocated} 次调用未保留可核对的文件路径。</p>}
    <ReviewContent panel={panel} />
  </aside>;
}

/** 审阅与其他右侧抽屉互斥，关闭后仅保留会话内的文件和版本选择。 */
export function ReviewDrawer({ panel }: Props) {
  return panel.open ? <DrawerView key={panel.chatId} panel={panel} /> : null;
}
