import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, LocateFixed, Maximize2, Minimize2, WrapText, X } from 'lucide-react';
import type { Preview } from '../model';
import { useWorkbench } from '../store';
import { CopyButton } from '../components/markdown/copy';
import { fileInfo } from '../components/markdown/syntax';
import { Tooltip } from '../components/ui';
import { FileMark } from './file-mark';
import { PreviewCode, previewText } from './preview-code';
import { ReadResult } from './read-result';
import { SaveImage } from './generated-image';
import { forgetPreviewOrigin, hasPreviewOrigin, restorePreviewFocus } from './preview-origin';
import { readRangeHint, snapshotDiff } from './tool-data';

const compactWidth = 800;
const minPane = 380;

function PreviewAction({ label, action, children, pressed, hidden, onClick }: {
  /** 中文操作名。 */ label: string;
  /** 可访问操作标识。 */ action: string;
  /** 操作图标。 */ children: ReactNode;
  /** 切换控件的按下状态。 */ pressed?: boolean;
  /** 窄屏不用显示分栏控制。 */ hidden?: boolean;
  /** 操作回调。 */ onClick(): void;
}) {
  return !hidden && <Tooltip text={label} shortcut={action === 'close' ? 'Esc' : undefined}>
    <button type="button" className={`tool-icon pv-${action}`} data-action={action}
      aria-label={label} aria-pressed={pressed} onClick={onClick}>{children}</button>
  </Tooltip>;
}

// 只折叠当前项目的完整目录前缀，不能让相邻目录或项目外路径看起来属于本项目。
function Directory({ directory, chatId }: {
  /** 文件所属的原始目录。 */ directory: string;
  /** 打开快照的会话。 */ chatId: string;
}) {
  const cwd = useWorkbench(s => s.chats.find(chat => chat.id === chatId)?.cwd);
  const root = cwd && cwd.replaceAll('\\', '/').replace(/\/?$/, '/');
  const path = directory.replaceAll('\\', '/');
  if (!root || !path.startsWith(root)) return <div>{directory}</div>;
  return <div>{path.slice(root.length).split('/').map((part, i) => part &&
    <Fragment key={i}>{part}<ChevronRight size={12} aria-hidden="true" /></Fragment>)}</div>;
}

function Pane({ current }: { /** 同一会话中显示的快照及模式。 */ current: Preview }) {
  const { snapshot, chatId, diff } = current;
  const inspect = useWorkbench(s => s.inspect);
  const [size, setSize] = useState(0);
  const [requestedWidth, setWidth] = useState<number>();
  const [expanded, setExpanded] = useState(false);
  const [wrapPreference, setWrap] = useState<boolean>();
  const [jump, setJump] = useState(0);
  const panel = useRef<HTMLElement>(null);
  const compact = size > 0 && size < compactWidth;
  const overlay = expanded || compact;
  const width = Math.round(Math.max(minPane, Math.min(requestedWidth ?? size * 0.49, size - minPane)));
  const wrap = wrapPreference ?? (overlay ? size : width) < 540;
  const change = snapshot.before === undefined ? undefined : snapshotDiff(snapshot);
  const { name, directory, language } = fileInfo(snapshot.path);
  const line = snapshot.start;
  const hint = readRangeHint(snapshot.rangeIssue);
  const showCode = !snapshot.image && (!snapshot.result || snapshot.text);
  const range = line === undefined ? undefined : `第 ${line}${snapshot.end !== undefined && snapshot.end !== line ? `–${snapshot.end}` : ''} 行`;

  useLayoutEffect(() => {
    const stage = panel.current?.parentElement;
    if (!stage) return;
    setSize(stage.clientWidth);
    const observer = new ResizeObserver(() => setSize(stage.clientWidth));
    observer.observe(stage);
    return () => {
      observer.disconnect();
      stage.classList.remove('pv-dragging');
    };
  }, []);

  useLayoutEffect(() => {
    const element = panel.current;
    const layout = element?.parentElement?.querySelector<HTMLElement>('.m2-chat-layout');
    if (!overlay || !layout || !element) return;
    // 聚焦内容可直接滚动；聚焦关闭按钮会弹出提示层，截走第一次 Esc。
    if (layout.contains(document.activeElement)) element.querySelector<HTMLElement>('.pv-code, .pv-result')?.focus({ preventScroll: true });
    layout.inert = true;
    return () => { layout.inert = false; };
  }, [overlay]);

  useEffect(() => {
    const element = panel.current;
    if (!hasPreviewOrigin(snapshot) && !element?.contains(document.activeElement)) {
      element?.querySelector<HTMLElement>('.pv-code, .pv-result')?.focus({ preventScroll: true });
    }
    return () => forgetPreviewOrigin(snapshot);
  }, [snapshot]);

  function close() {
    const element = panel.current;
    const stage = element?.parentElement;
    const layout = stage?.querySelector<HTMLElement>('.m2-chat-layout');
    if (layout) layout.inert = false;
    // 原控件仍挂在对话里时，先归还焦点再移除预览本身。
    if (element) restorePreviewFocus(snapshot, element);
    inspect(undefined);
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing
        || useWorkbench.getState().modal || document.querySelector('[role=dialog][data-state=open], dialog[open]')) return;
      event.preventDefault();
      close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  return <>
    {!overlay && size > 0 && <div className="pv-resize" role="separator" tabIndex={0} aria-label="调整预览宽度"
      aria-orientation="vertical" aria-valuemin={minPane} aria-valuemax={size - minPane} aria-valuenow={width}
      aria-valuetext={`${width} 像素`} title="拖动调整宽度，双击还原"
      onDoubleClick={() => setWidth(undefined)}
      onPointerDown={event => {
        if (event.button !== 0) return;
        const target = event.currentTarget;
        target.setPointerCapture(event.pointerId);
        target.parentElement?.classList.add('pv-dragging');
      }}
      onPointerMove={event => {
        const target = event.currentTarget;
        const stage = target.parentElement;
        if (stage && target.hasPointerCapture(event.pointerId)) setWidth(stage.getBoundingClientRect().right - event.clientX);
      }}
      onLostPointerCapture={event => event.currentTarget.parentElement?.classList.remove('pv-dragging')}
      onKeyDown={event => {
        const next = { ArrowLeft: width + 32, ArrowRight: width - 32, Home: minPane, End: size - minPane };
        if (!Object.hasOwn(next, event.key)) return;
        event.preventDefault();
        setWidth(next[event.key as keyof typeof next]);
      }} />}
    <aside ref={panel} className={`pv-panel desktop-file-preview${overlay ? ' is-overlay' : ''}`}
      style={{ width: overlay ? '100%' : size ? width : '49%' }} aria-label="文件预览">
      <div className="pv-head">
        <div className="pv-path" data-language={language} title={snapshot.path} aria-label={snapshot.path}>
          <Directory directory={directory} chatId={chatId} /><FileMark language={language} /><strong>{name}</strong>
        </div>
        <div className="pv-actions">
          {showCode && <>
            <PreviewAction label="自动换行" action="wrap" pressed={wrap} onClick={() => setWrap(!wrap)}><WrapText size={15} /></PreviewAction>
            <CopyButton label={diff ? '复制差异' : snapshot.result ? '复制读取结果' : '复制文件内容'}
              text={() => previewText(snapshot, diff)} className="tool-icon" kind="preview" />
          </>}
          {snapshot.generatedSrc && snapshot.image && <SaveImage reference={snapshot.image.ref} />}
          <PreviewAction label={expanded ? '恢复分栏' : '展开预览'} action="expand" hidden={compact}
            pressed={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</PreviewAction>
          <PreviewAction label="关闭预览" action="close" onClick={close}><X size={15} /></PreviewAction>
        </div>
      </div>
      <div className="pv-modes">
        {change ? <>
          <div role="group" aria-label="预览内容">
            <button type="button" data-mode="file" aria-pressed={!diff} onClick={() => !diff || inspect({ chatId, snapshot, diff: false })}>文件</button>
            <button type="button" data-mode="diff" aria-pressed={diff} onClick={() => diff || inspect({ chatId, snapshot, diff: true })}>差异</button>
          </div>
          <div className="pv-stats" aria-label={`新增 ${change.added} 行，删除 ${change.removed} 行`}>
            <span className="tool-add">+{change.added}</span><span className="tool-remove">-{change.removed}</span>
          </div>
        </> : <span>{range ? '读取范围' : snapshot.image ? '图片快照' : snapshot.result ? '读取结果' : '文件快照'}</span>}
        {hint && <span className="pv-range-note">{hint.detail}</span>}
        {(range || (diff && change && (change.added > 0 || change.removed > 0))) && <button type="button" className="pv-jump"
          onClick={() => setJump(n => n + 1)} title={range ? `定位到${range}` : '定位到本次变更'}>
          <LocateFixed size={14} />{range ?? '定位到变更'}
        </button>}
      </div>
      {snapshot.result ? <ReadResult snapshot={snapshot} name={name} wrap={wrap} />
        : <PreviewCode snapshot={snapshot} diff={diff} name={name} language={language} wrap={wrap} jump={jump} />}
    </aside>
  </>;
}

/** 右侧预览只订阅活动会话的快照，关闭时释放视图状态。 */
export function FilePreview() {
  const preview = useWorkbench(s => s.preview);
  return preview && <Pane key={preview.chatId} current={preview} />;
}
