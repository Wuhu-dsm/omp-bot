import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, ExternalLink, Folder, LocateFixed, Maximize2, Minimize2, WrapText, X } from 'lucide-react';
import type { Preview } from '../model';
import { useWorkbench } from '../store';
import { CopyButton } from '../components/markdown/copy';
import { fileInfo } from '../components/markdown/syntax';
import { message, Tooltip } from '../components/ui';
import { LocalContent, usePreviewContent, WebPage } from './local-preview';
import { FileMark } from './file-mark';
import { PreviewCode, previewRanges, previewText } from './preview-code';
import { ReadResult } from './read-result';
import { legacyReadText, withDirectorySlash } from './read-target';
import { SaveImage } from './generated-image';
import { forgetPreviewOrigin, hasPreviewOrigin, restorePreviewFocus } from './preview-origin';
import { readRangeHint, snapshotDiff } from './tool-data';
import { cn } from '../lib/cn';
import {
  PV_ACTIONS_CLASS,
  PV_ADD_CLASS,
  PV_BROWSER_CLASS,
  PV_HEAD_CLASS,
  PV_ICON_BTN_CLASS,
  PV_JUMP_DIFF_CLASS,
  PV_JUMP_ITEM_CLASS,
  PV_JUMPS_CLASS,
  PV_MODE_BTN_CLASS,
  PV_MODE_GROUP_CLASS,
  PV_MODES_CLASS,
  PV_OVERLAY_CLASS,
  PV_PANEL_CLASS,
  PV_PATH_CLASS,
  PV_RANGE_NOTE_CLASS,
  PV_READ_FACTS_CLASS,
  PV_READ_MODES_CLASS,
  PV_REMOVE_CLASS,
  PV_RESIZE_CLASS,
  PV_STATS_CLASS,
} from './preview.styles';

const compactWidth = 800;
const minPane = 380;

function focusPreview(panel: HTMLElement) {
  (panel.querySelector<HTMLElement>('.pv-code, .pv-result[tabindex]') ?? panel).focus({ preventScroll: true });
}

function PreviewAction({ label, action, children, pressed, hidden, onClick }: {
  /** 中文操作名。 */ label: string;
  /** 可访问操作标识。 */ action: string;
  /** 操作图标。 */ children: ReactNode;
  /** 切换控件的按下状态。 */ pressed?: boolean;
  /** 窄屏不用显示分栏控制。 */ hidden?: boolean;
  /** 操作回调。 */ onClick(): void;
}) {
  return !hidden && <Tooltip text={label} shortcut={action === 'close' ? 'Esc' : undefined}>
    <button type="button" className={cn(PV_ICON_BTN_CLASS, `pv-${action}`)} data-action={action}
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

function Pane({ current, cover }: {
  /** 同一会话中显示的快照及模式。 */ current: Preview;
  /** 已有协作栏时保持两列或覆盖，不压缩两个输入器。 */ cover?: boolean;
}) {
  const { snapshot: source, chatId, diff } = current;
  const { snapshot, target, file, local } = usePreviewContent(current);
  const inspect = useWorkbench(s => s.inspect);
  const client = useWorkbench(s => s.client);
  const [mode, setMode] = useState<{ source: Preview['snapshot']; web: boolean }>();
  const [size, setSize] = useState(0);
  const [requestedWidth, setWidth] = useState<number>();
  const [expanded, setExpanded] = useState(false);
  const [wrapPreference, setWrap] = useState<boolean>();
  const [jump, setJump] = useState<{
    /** 与当前快照一致时才继续使用此定位。 */ source: Preview['snapshot'];
    /** 指定分段首行；差异模式不指定行号。 */ line?: number;
  }>();
  const panel = useRef<HTMLElement>(null);
  const compact = size > 0 && size < compactWidth;
  const overlay = expanded || compact || Boolean(cover);
  const width = Math.round(Math.max(minPane, Math.min(requestedWidth ?? size * 0.49, size - minPane)));
  const wrap = wrapPreference ?? (overlay ? size : width) < 540;
  const change = snapshot?.before === undefined ? undefined : snapshotDiff(snapshot);
  const read = snapshot?.read;
  const result = snapshot?.result || snapshot?.failed || Boolean(snapshot?.image);
  const folder = read?.result === 'directory';
  const targetPath = (read ? read.source === 'batch' ? '批量读取' : read.target
    : result ? legacyReadText(source.path) : file?.path ?? source.path) || '读取结果';
  const path = folder ? withDirectorySlash(targetPath) : targetPath;
  const { name: base, directory, language } = fileInfo(folder ? path.slice(0, -1) : path);
  const name = folder ? `${base}/` : base || path;
  const text = useMemo(() => {
    if (!snapshot) return '';
    if (snapshot.read) return snapshot.text;
    if (snapshot.failed) return legacyReadText(snapshot.text);
    return result && snapshot.path && targetPath !== snapshot.path
      ? snapshot.text.replaceAll(snapshot.path, () => targetPath) : snapshot.text;
  }, [snapshot, result, targetPath]);
  const hint = readRangeHint(snapshot?.rangeIssue, read)?.detail;
  const ranges = useMemo(() => previewRanges(snapshot, local), [snapshot, local]);
  const html = snapshot && !result && /\.html?$/i.test(path);
  const web = html && !diff && (mode?.source === source ? mode.web : local && !ranges?.length);
  // 新版只采用明确的授权路径；旧版只有完整文本快照可沿用原路径，展示名无权打开磁盘。
  const legacyPath = snapshot && !read && !result && !/^[\\/]{2}|:/.test(snapshot.path.replace(/^[a-z]:[\\/]/i, ''))
    ? snapshot.path : undefined;
  const diskPath = !snapshot?.failed && !snapshot?.generatedSrc && !snapshot?.imageSrc
    ? local ? file && target.path : snapshot?.localPath ?? legacyPath : undefined;
  const diskTarget = diskPath ? diskPath === target.path ? target : { chatId: target.chatId, path: diskPath } : undefined;
  const showTextControls = snapshot && !web && (!result || Boolean(text.trim()));

  function selectMode(next: 'web' | 'file' | 'diff') {
    if (html && (web || next === 'web')) setMode({ source, web: next === 'web' });
    if (diff !== (next === 'diff')) inspect({ ...current, diff: !diff });
  }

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
    const stage = element?.parentElement;
    if (!overlay || !stage || !element) return;
    // 聚焦内容可直接滚动；聚焦关闭按钮会弹出提示层，截走第一次 Esc。
    if (!element.contains(document.activeElement)) focusPreview(element);
    const surfaces = stage.querySelectorAll<HTMLElement>('.m2-chat-layout, .sa-workspace-drawer, [data-session-overview]');
    for (const surface of surfaces) surface.inert = true;
    return () => { for (const surface of surfaces) surface.inert = false; };
  }, [overlay, cover]);

  useEffect(() => {
    const element = panel.current;
    if (element && !hasPreviewOrigin(source) && !element.contains(document.activeElement)) focusPreview(element);
    return () => forgetPreviewOrigin(source);
  }, [source]);

  function close() {
    const element = panel.current;
    const stage = element?.parentElement;
    stage?.querySelectorAll<HTMLElement>('.m2-chat-layout, .sa-workspace-drawer, [data-session-overview]').forEach(surface => { surface.inert = false; });
    // 原控件仍挂在对话里时，先归还焦点再移除预览本身。
    if (element) restorePreviewFocus(source, element);
    inspect(undefined);
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing
        || useWorkbench.getState().modal || document.querySelector('[role=dialog][data-state=open], dialog[open]')) return;
      event.preventDefault();
      close();
    };
    const onPageKey = (event: MessageEvent) => {
      if (event.data !== 'omp-page:escape' || useWorkbench.getState().modal) return;
      const frame = panel.current?.querySelector<HTMLIFrameElement>('.pv-web');
      if (frame && document.activeElement === frame && event.source === frame.contentWindow) close();
    };
    if (web) window.addEventListener('message', onPageKey);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); window.removeEventListener('message', onPageKey); };
  });

  return <>
    {!overlay && size > 0 && <div className={PV_RESIZE_CLASS} role="separator" tabIndex={0} aria-label="调整预览宽度"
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
    <aside ref={panel} className={cn(PV_PANEL_CLASS, overlay && PV_OVERLAY_CLASS)}
      style={{ width: overlay ? '100%' : size ? width : '49%' }} aria-label="文件预览" tabIndex={-1}>
      <div className={PV_HEAD_CLASS}>
        <div className={PV_PATH_CLASS} data-language={language} title={path} aria-label={path}>
          {directory && <Directory directory={directory} chatId={chatId} />}
          {folder ? <Folder size={15} aria-hidden="true" /> : <FileMark language={language} />}<strong>{name}</strong>
        </div>
        <div className={PV_ACTIONS_CLASS}>
          {showTextControls && <>
            <PreviewAction label="自动换行" action="wrap" pressed={wrap} onClick={() => setWrap(!wrap)}><WrapText size={15} /></PreviewAction>
            <CopyButton label={diff ? '复制差异' : result ? '复制读取结果' : '复制文件内容'}
              text={() => result ? text : previewText(snapshot, diff)} className={PV_ICON_BTN_CLASS} kind="preview" />
          </>}
          {local && file && <CopyButton label="复制文件路径" text={() => path} className={PV_ICON_BTN_CLASS} kind="path" />}
          {snapshot?.generatedSrc && snapshot.image && <SaveImage reference={snapshot.image.ref} />}
          <PreviewAction label={expanded ? '恢复分栏' : '展开预览'} action="expand" hidden={compact || cover}
            pressed={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</PreviewAction>
          <PreviewAction label="关闭预览" action="close" onClick={close}><X size={15} /></PreviewAction>
        </div>
      </div>
      <div className={cn(PV_MODES_CLASS, Boolean(read || hint || ranges?.length) && PV_READ_MODES_CLASS)}>
        {change || html ? <>
          <div className={PV_MODE_GROUP_CLASS} role="group" aria-label="预览内容">
            {html && <button type="button" className={PV_MODE_BTN_CLASS} data-mode="web" aria-pressed={!!web} onClick={() => selectMode('web')}>网页</button>}
            <button type="button" className={PV_MODE_BTN_CLASS} data-mode="file" aria-pressed={!diff && !web} onClick={() => selectMode('file')}>{html ? '源码' : '文件'}</button>
            {change && <button type="button" className={PV_MODE_BTN_CLASS} data-mode="diff" aria-pressed={diff} onClick={() => selectMode('diff')}>差异</button>}
          </div>
          {change && <div className={PV_STATS_CLASS} aria-label={`新增 ${change.added} 行，删除 ${change.removed} 行`}>
            <span className={PV_ADD_CLASS}>+{change.added}</span><span className={PV_REMOVE_CLASS}>-{change.removed}</span>
          </div>}
        </> : <span>{local ? '本地文件' : snapshot?.failed ? '读取失败' : ranges?.length ? '读取范围'
          : read?.result === 'directory' ? '目录清单' : read?.result === 'answer' ? '问答结果'
          : snapshot?.image ? '图片快照' : result ? '读取结果' : '文件快照'}</span>}
        {hint && <span className={PV_RANGE_NOTE_CLASS}>{hint}</span>}
        {!web && !diff && !!ranges?.length && <div className={PV_JUMPS_CLASS} role="group" aria-label="定位到读取范围">
          {ranges.map(({ start, end }, index) => {
            const label = `第 ${start}${end === start ? '' : `–${end}`} 行`;
            return <button key={index} type="button" className={PV_JUMP_ITEM_CLASS} onClick={() => setJump({ source, line: start })}
              aria-label={`定位到${label}`}><LocateFixed size={14} aria-hidden="true" />{label}</button>;
          })}
        </div>}
        {diff && change && (change.added > 0 || change.removed > 0) && <button type="button" className={PV_JUMP_DIFF_CLASS}
          onClick={() => setJump({ source })} title="定位到本次变更">
          <LocateFixed size={14} aria-hidden="true" />定位到变更
        </button>}
        {diskTarget && !diff && <Tooltip text={local ? '在浏览器中打开' : '在浏览器中打开当前磁盘文件'}>
          <button type="button" className={PV_BROWSER_CLASS} aria-label="在浏览器中打开"
            onClick={() => void client.workspace.openInBrowser(diskTarget).catch(() => message.error('无法打开文件，请检查文件路径和默认浏览器'))}>
            <ExternalLink size={14} />{(local || html) && !change && !ranges?.length && <span>在浏览器中打开</span>}
          </button>
        </Tooltip>}
        {(read?.selector || read?.conflicts !== undefined) && <div className={PV_READ_FACTS_CLASS}>
          {read.selector && <span>请求选择器：<code>{read.selector}</code></span>}
          {read.conflicts !== undefined && <span>{read.conflicts ? `本次发现 ${read.conflicts} 处合并冲突` : '本次未发现合并冲突'}</span>}
        </div>}
      </div>
      {html && (web || mode?.source === source) && <WebPage key={path} html={snapshot.text} target={local ? target : undefined} hidden={!web} />}
      {!snapshot ? <LocalContent key={path} file={file} name={name} />
        : result ? <ReadResult snapshot={snapshot} text={text} name={name} wrap={wrap} />
        // 等分栏或覆盖宽度确定后再按行定位，避免首帧的临时换行把目标滚出视口。
        : !web && size > 0 && <PreviewCode snapshot={snapshot} diff={diff} name={name} language={language} wrap={wrap} ranges={ranges}
          jump={jump?.source === source ? jump : undefined} />}
    </aside>
  </>;
}

/** 右侧预览只订阅活动会话的快照，关闭时释放视图状态。 */
export function FilePreview({ cover }: { /** 多面板并存时使用覆盖模式。 */ cover?: boolean } = {}) {
  const preview = useWorkbench(s => s.preview);
  return preview && <Pane key={preview.chatId} current={preview} cover={cover} />;
}
