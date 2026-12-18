/** 嵌入统一右侧抽屉的对话流文件/工具快照预览页：支持代码高亮、差异对比、Markdown 富文本与网页/媒体预览。 */
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { ChevronRight, ExternalLink, Folder, LocateFixed, WrapText } from 'lucide-react';
import type { Preview } from '../model';
import { MarkdownBody } from '../components/markdown';
import { CopyButton } from '../components/markdown/copy';
import { fileInfo } from '../components/markdown/syntax';
import { message, Tooltip } from '../components/ui';
import { cn } from '../lib/cn';
import { useWorkbench } from '../store';
import { FileMark } from './file-mark';
import { SaveImage } from './generated-image';
import { LocalContent, usePreviewContent, WebPage } from './local-preview';
import { PreviewCode, previewRanges, previewText } from './preview-code';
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
  PV_PATH_CLASS,
  PV_RANGE_NOTE_CLASS,
  PV_READ_FACTS_CLASS,
  PV_READ_MODES_CLASS,
  PV_REMOVE_CLASS,
  PV_STATS_CLASS,
} from './preview.styles';
import { ReadResult } from './read-result';
import { legacyReadText, withDirectorySlash } from './read-target';
import { readRangeHint, snapshotDiff } from './tool-data';

function PreviewAction({ label, action, children, pressed, onClick }: {
  /** 中文操作名。 */ label: string;
  /** 可访问操作标识。 */ action: string;
  /** 操作图标。 */ children: ReactNode;
  /** 切换控件的按下状态。 */ pressed?: boolean;
  /** 操作回调。 */ onClick(): void;
}) {
  return <Tooltip text={label}>
    <button type="button" className={cn(PV_ICON_BTN_CLASS, `pv-${action}`)} data-action={action}
      aria-label={label} aria-pressed={pressed} onClick={onClick}>{children}</button>
  </Tooltip>;
}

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

/** 渲染于统一右侧抽屉内的文件/快照预览标签页，复用完整只读预览与 Markdown 富文本视图。 */
export function StreamPreviewPane({ current, onChangeDiff }: {
  /** 当前标签页绑定的预览载荷。 */ current: Preview;
  /** 切换原文与差异视图。 */ onChangeDiff(diff: boolean): void;
}) {
  const { snapshot: source, chatId, diff } = current;
  const { snapshot, target, file, local } = usePreviewContent(current);
  const client = useWorkbench(s => s.client);
  const [viewMode, setViewMode] = useState<{ source: Preview['snapshot']; kind: 'web' | 'markdown' | 'file' }>();
  const [wrap, setWrap] = useState(false);
  const [jump, setJump] = useState<{
    /** 与当前快照一致时才继续使用此定位。 */ source: Preview['snapshot'];
    /** 指定分段首行；差异模式不指定行号。 */ line?: number;
  }>();

  const change = snapshot?.before === undefined ? undefined : snapshotDiff(snapshot);
  const read = snapshot?.read;
  const result = snapshot?.result || snapshot?.failed || Boolean(snapshot?.image);
  const folder = read?.result === 'directory';
  const targetPath = (read ? read.source === 'batch' ? '批量读取' : read.target
    : result ? legacyReadText(source.path) : file?.path ?? source.path) || '读取结果';
  const path = folder ? withDirectorySlash(targetPath) : targetPath;
  const { name: base, directory, language } = fileInfo(folder ? path.slice(0, -1) : path);
  const name = folder ? `${base || path}/` : base || path;
  const text = useMemo(() => {
    if (!snapshot) return '';
    return result && snapshot.path && snapshot.path !== targetPath
      ? snapshot.text.replaceAll(snapshot.path, () => targetPath) : snapshot.text;
  }, [snapshot, result, targetPath]);
  const hint = readRangeHint(snapshot?.rangeIssue, read)?.detail;
  const ranges = useMemo(() => previewRanges(snapshot, local), [snapshot, local]);
  const html = Boolean(snapshot && !result && /\.html?$/i.test(path));
  const isMarkdown = Boolean(snapshot && !result && /\.(?:md|mdx|markdown)$/i.test(path));
  const selectedKind = viewMode?.source === source
    ? viewMode.kind
    : html && local && !ranges?.length ? 'web' : isMarkdown && !ranges?.length ? 'markdown' : 'file';
  const web = html && !diff && selectedKind === 'web';
  const markdownPreview = isMarkdown && !diff && selectedKind === 'markdown';

  const legacyPath = snapshot && !read && !result && !/^[\\/]{2}|:/.test(snapshot.path.replace(/^[a-z]:[\\/]/i, ''))
    ? snapshot.path : undefined;
  const diskPath = !snapshot?.failed && !snapshot?.generatedSrc && !snapshot?.imageSrc
    ? local ? file && target.path : snapshot?.localPath ?? legacyPath : undefined;
  const diskTarget = diskPath ? diskPath === target.path ? target : { chatId: target.chatId, path: diskPath } : undefined;
  const showTextControls = Boolean(snapshot && !web && (!result || text.trim()));

  function selectMode(next: 'web' | 'markdown' | 'file' | 'diff') {
    if (next === 'diff') {
      if (!diff) onChangeDiff(true);
      return;
    }
    setViewMode({ source, kind: next });
    if (diff) onChangeDiff(false);
  }

  return <div className="pv-panel flex flex-col flex-1 min-h-0 min-w-0 bg-canvas text-ink overflow-hidden" data-stream-preview-pane="" aria-label={`文件预览 ${name}`}>
    <div className={PV_HEAD_CLASS}>
      <div className={PV_PATH_CLASS} data-language={language} title={path} aria-label={path}>
        {directory && <Directory directory={directory} chatId={chatId} />}
        {folder ? <Folder size={15} aria-hidden="true" /> : <FileMark language={language} />}<strong>{name}</strong>
      </div>
      <div className={PV_ACTIONS_CLASS}>
        {showTextControls && <>
          {!markdownPreview && <PreviewAction label="自动换行" action="wrap" pressed={wrap} onClick={() => setWrap(!wrap)}>
            <WrapText size={15} />
          </PreviewAction>}
          <CopyButton label={diff ? '复制差异' : result ? '复制读取结果' : '复制文件内容'}
            text={() => result ? text : previewText(snapshot!, diff)} className={PV_ICON_BTN_CLASS} kind="preview" />
        </>}
        {local && file && <CopyButton label="复制文件路径" text={() => path} className={PV_ICON_BTN_CLASS} kind="path" />}
        {snapshot?.generatedSrc && snapshot.image && <SaveImage reference={snapshot.image.ref} />}
      </div>
    </div>

    <div className={cn(PV_MODES_CLASS, Boolean(read || hint || ranges?.length) && PV_READ_MODES_CLASS)}>
      {change || html || isMarkdown ? <>
        <div className={PV_MODE_GROUP_CLASS} role="group" aria-label="预览内容">
          {html && <button type="button" className={PV_MODE_BTN_CLASS} data-mode="web" aria-pressed={web} onClick={() => selectMode('web')}>网页</button>}
          {isMarkdown && <button type="button" className={PV_MODE_BTN_CLASS} data-mode="markdown" aria-pressed={markdownPreview} onClick={() => selectMode('markdown')}>预览</button>}
          <button type="button" className={PV_MODE_BTN_CLASS} data-mode="file" aria-pressed={!diff && !web && !markdownPreview}
            onClick={() => selectMode('file')}>{html || isMarkdown ? '源码' : '文件'}</button>
          {change && <button type="button" className={PV_MODE_BTN_CLASS} data-mode="diff" aria-pressed={diff} onClick={() => selectMode('diff')}>差异</button>}
        </div>
        {change && <div className={PV_STATS_CLASS} aria-label={`新增 ${change.added} 行，删除 ${change.removed} 行`}>
          <span className={PV_ADD_CLASS}>+{change.added}</span><span className={PV_REMOVE_CLASS}>-{change.removed}</span>
        </div>}
      </> : <span>{local ? '本地文件' : snapshot?.failed ? '读取失败' : ranges?.length ? '读取范围'
        : read?.result === 'directory' ? '目录清单' : read?.result === 'answer' ? '问答结果'
        : snapshot?.image ? '图片快照' : result ? '读取结果' : '文件快照'}</span>}
      {hint && <span className={PV_RANGE_NOTE_CLASS}>{hint}</span>}
      {!web && !markdownPreview && !diff && !!ranges?.length && <div className={PV_JUMPS_CLASS} role="group" aria-label="定位到读取范围">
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

    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {html && snapshot && <WebPage html={snapshot.text} target={diskTarget} hidden={!web} />}
      {!web && (snapshot
        ? result
          ? <ReadResult snapshot={snapshot} text={text} name={name} wrap={wrap} />
          : markdownPreview
            ? <div className="flex-1 min-h-0 overflow-auto p-5 bg-canvas" data-markdown-preview="">
                <MarkdownBody text={snapshot.text} />
              </div>
            : <PreviewCode snapshot={snapshot} diff={diff} name={name} language={language} wrap={wrap}
                ranges={ranges} jump={jump?.source === source ? jump : undefined} />
        : <LocalContent file={file} name={name} />)}
    </div>
  </div>;
}
