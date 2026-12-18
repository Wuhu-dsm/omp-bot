/** VS Code 风格格式化文件预览器：代码语法高亮+行号槽、Markdown 预览/源码、SVG/HTML 预览、CSV 表格与媒体预览。 */
import { ChevronRight, File, FileWarning, PanelLeftClose, PanelLeftOpen, WrapText } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import type { WorkspaceText } from '../../shared/desktop';
import { MarkdownBody } from '../components/markdown';
import { CopyButton } from '../components/markdown/copy';
import { fileInfo } from '../components/markdown/syntax';
import { LoadingState, Tooltip } from '../components/ui';
import { FileMark } from '../stream/file-mark';
import { PreviewCode } from '../stream/preview-code';
import {
  FILE_BREADCRUMB_CLASS,
  FILE_EMPTY_STATE_CLASS,
  FILE_ICON_CLASS,
  FILE_IMAGE_FRAME_CLASS,
  FILE_MD_BODY_CLASS,
  FILE_MEDIA_STAGE_CLASS,
  FILE_META_PILL_CLASS,
  FILE_PREVIEW_BAR_CLASS,
  FILE_PREVIEW_PANE_CLASS,
  FILE_SEG_BTN_CLASS,
  FILE_SEG_GROUP_CLASS,
  FILE_TABLE_WRAP_CLASS,
} from './styles';

const LANGUAGE_LABELS: Readonly<Record<string, string>> = {
  ts: 'TypeScript', tsx: 'TSX', js: 'JavaScript', jsx: 'JSX', json: 'JSON',
  md: 'Markdown', mdx: 'MDX', markdown: 'Markdown', css: 'CSS', scss: 'SCSS',
  html: 'HTML', htm: 'HTML', xml: 'XML', svg: 'SVG', yaml: 'YAML', yml: 'YAML',
  toml: 'TOML', py: 'Python', rs: 'Rust', go: 'Go', java: 'Java', sql: 'SQL',
  bash: 'Shell', powershell: 'PowerShell', c: 'C', cpp: 'C++', csharp: 'C#',
  csv: 'CSV', tsv: 'TSV', dockerfile: 'Dockerfile', makefile: 'Makefile',
};

function formatBytes(bytes?: number): string {
  if (bytes === undefined) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function countLines(text: string): number {
  if (!text) return 0;
  const rows = text.split(/\r?\n/);
  return rows.at(-1) === '' ? rows.length - 1 : rows.length;
}

/** 轻量 CSV/TSV 解析器（支持引号字段，上限 500 行避免渲染过重）。 */
function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cell += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some(col => col !== '')) rows.push(row);
      row = [];
      cell = '';
      if (rows.length >= 500) break;
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    if (row.some(col => col !== '')) rows.push(row);
  }
  return rows;
}

interface FileViewerProps {
  /** 当前选中文件相对路径。 */ path?: string;
  /** 主进程返回的预览载荷。 */ data?: WorkspaceText;
  /** 是否正在读取中。 */ loading: boolean;
  /** 读取错误提示。 */ error?: string;
  /** 左侧目录树是否展开。 */ treeOpen: boolean;
  /** 切换目录树显隐。 */ onToggleTree(): void;
}

/** 按文件类型渲染 VS Code 风格格式化预览。 */
export function FileViewer({ path, data, loading, error, treeOpen, onToggleTree }: FileViewerProps) {
  const [wrap, setWrap] = useState(false);
  const [viewOverride, setViewOverride] = useState<{ path: string; mode: 'preview' | 'source' | 'formatted' }>();

  const info = useMemo(() => (path ? fileInfo(path) : undefined), [path]);
  const lowerPath = path?.toLowerCase() ?? '';
  const isMarkdown = /\.(?:md|mdx|markdown)$/.test(lowerPath);
  const isSvg = /\.svg$/.test(lowerPath);
  const isHtml = /\.(?:html|htm)$/.test(lowerPath);
  const isJson = /\.json$/.test(lowerPath);
  const isCsv = /\.(?:csv|tsv)$/.test(lowerPath);

  const defaultMode: 'preview' | 'source' | 'formatted' = isMarkdown || isSvg || isCsv ? 'preview' : 'source';
  const mode = path && viewOverride?.path === path ? viewOverride.mode : defaultMode;
  const setMode = (next: 'preview' | 'source' | 'formatted') => {
    if (path) setViewOverride({ path, mode: next });
  };

  const rawText = data?.text;
  const formattedJson = useMemo(() => {
    if (!isJson || rawText === undefined) return undefined;
    try {
      const pretty = JSON.stringify(JSON.parse(rawText), null, 2);
      return pretty !== rawText ? pretty : undefined;
    } catch {
      return undefined;
    }
  }, [isJson, rawText]);

  const csvRows = useMemo(() => {
    if (!isCsv || rawText === undefined) return undefined;
    return parseDelimited(rawText, lowerPath.endsWith('.tsv') ? '\t' : ',');
  }, [isCsv, lowerPath, rawText]);

  const effectiveKind = data?.kind ?? (data?.binary ? 'binary' : rawText !== undefined ? 'text' : undefined);
  const codeText = mode === 'formatted' && formattedJson ? formattedJson : rawText ?? '';
  const codeSnapshot = useMemo(
    () => (path && rawText !== undefined ? { path, text: codeText } : undefined),
    [path, rawText, codeText],
  );
  const langLabel = info ? (LANGUAGE_LABELS[info.language] ?? (info.language ? info.language.toUpperCase() : '纯文本')) : '';
  const segments = path ? path.split('/').filter(Boolean) : [];
  const lineCount = rawText !== undefined ? countLines(codeText) : undefined;

  return <div className={FILE_PREVIEW_PANE_CLASS} data-file-viewer="" data-file-viewer-mode={mode}>
    <div className={FILE_PREVIEW_BAR_CLASS}>
      <Tooltip text={treeOpen ? '收起目录树' : '展开目录树'}>
        <button type="button" className={FILE_ICON_CLASS} aria-label={treeOpen ? '收起目录树' : '展开目录树'} onClick={onToggleTree}>
          {treeOpen ? <PanelLeftClose size={14} aria-hidden="true" /> : <PanelLeftOpen size={14} aria-hidden="true" />}
        </button>
      </Tooltip>

      <div className={FILE_BREADCRUMB_CLASS} title={path}>
        {path ? (
          <>
            <FileMark language={info?.language ?? ''} />
            <div className="flex items-center gap-0.5 truncate min-w-0">
              {segments.map((seg, i) => (
                <Fragment key={i}>
                  {i > 0 && <ChevronRight size={11} className="flex-none opacity-60" aria-hidden="true" />}
                  <span className={i === segments.length - 1 ? 'text-ink font-medium truncate' : 'truncate'}>{seg}</span>
                </Fragment>
              ))}
            </div>
          </>
        ) : <span className="text-ink-muted">从左侧文件树选择文件预览</span>}
      </div>

      {path && !loading && !error && (
        <div className="flex items-center gap-1.5 flex-none">
          {langLabel && <span className={FILE_META_PILL_CLASS} data-file-language={info?.language || 'text'}>{langLabel}</span>}
          {lineCount !== undefined && <span className={FILE_META_PILL_CLASS}>{lineCount} 行</span>}
          {data?.size !== undefined && <span className={FILE_META_PILL_CLASS}>{formatBytes(data.size)}</span>}

          {rawText !== undefined && (isMarkdown || isHtml || (isSvg && data?.src) || isCsv) && (
            <div className={FILE_SEG_GROUP_CLASS} role="group" aria-label="预览模式">
              <button type="button" className={FILE_SEG_BTN_CLASS} data-viewer-mode="preview"
                aria-pressed={mode === 'preview'} onClick={() => setMode('preview')}>
                {isCsv ? '表格' : isHtml ? '网页' : '预览'}
              </button>
              <button type="button" className={FILE_SEG_BTN_CLASS} data-viewer-mode="source"
                aria-pressed={mode === 'source'} onClick={() => setMode('source')}>源码</button>
            </div>
          )}

          {formattedJson && (
            <div className={FILE_SEG_GROUP_CLASS} role="group" aria-label="JSON 格式">
              <button type="button" className={FILE_SEG_BTN_CLASS} data-viewer-mode="source"
                aria-pressed={mode === 'source'} onClick={() => setMode('source')}>原文</button>
              <button type="button" className={FILE_SEG_BTN_CLASS} data-viewer-mode="formatted"
                aria-pressed={mode === 'formatted'} onClick={() => setMode('formatted')}>格式化</button>
            </div>
          )}

          {rawText !== undefined && mode !== 'preview' && (
            <Tooltip text={wrap ? '关闭自动换行' : '开启自动换行'}>
              <button type="button" className={FILE_ICON_CLASS} aria-label="自动换行" aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
                <WrapText size={14} aria-hidden="true" />
              </button>
            </Tooltip>
          )}
          {rawText !== undefined && (
            <CopyButton label="复制文件内容" text={() => codeText} className={FILE_ICON_CLASS} kind="file-preview" />
          )}
        </div>
      )}
    </div>

    {!path ? (
      <div className={FILE_EMPTY_STATE_CLASS}>
        <File size={26} className="opacity-50" aria-hidden="true" />
        <strong>选择文件以预览</strong>
        <span className="text-[12px] text-ink-muted">支持代码语法高亮、Markdown 富文本、图片与表格预览</span>
      </div>
    ) : loading ? (
      <div className={FILE_EMPTY_STATE_CLASS}>
        <LoadingState variant="panel" label="正在读取文件…" />
      </div>
    ) : error ? (
      <div className={FILE_EMPTY_STATE_CLASS} role="status">
        <FileWarning size={26} className="text-status-error" aria-hidden="true" />
        <strong>{info?.name}</strong>
        <span>{error}</span>
      </div>
    ) : (effectiveKind === 'image' && data?.src && !(isSvg && mode === 'source')) ? (
      <div className={FILE_MEDIA_STAGE_CLASS} data-file-media="image">
        <div className={FILE_IMAGE_FRAME_CLASS}>
          <img src={data.src} alt={info?.name ?? path} draggable={false} />
        </div>
        <span className="text-[12px] text-ink-muted">{info?.name} · {formatBytes(data.size)}</span>
      </div>
    ) : (effectiveKind === 'audio' || effectiveKind === 'video') && data?.src ? (
      <div className={FILE_MEDIA_STAGE_CLASS} data-file-media={effectiveKind}>
        {effectiveKind === 'audio'
          ? <audio controls preload="metadata" src={data.src} className="max-w-full" />
          : <video controls preload="metadata" src={data.src} className="max-w-full max-h-[65vh] rounded-[8px]" />}
        <span className="text-[12px] text-ink-muted">{info?.name} · {formatBytes(data.size)}</span>
      </div>
    ) : rawText !== undefined && isMarkdown && mode === 'preview' ? (
      <div className={FILE_MD_BODY_CLASS} data-file-markdown-preview="">
        <MarkdownBody text={rawText} />
      </div>
    ) : rawText !== undefined && isHtml && mode === 'preview' ? (
      <iframe
        title={`${info?.name ?? '网页'} 预览`}
        className="flex-1 w-full h-full border-0 bg-white"
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        srcDoc={rawText}
      />
    ) : rawText !== undefined && isCsv && mode === 'preview' && csvRows?.length ? (
      <div className={FILE_TABLE_WRAP_CLASS} data-file-table-preview="">
        <table>
          <thead>
            <tr>
              <th className="w-10 text-right text-ink-muted">#</th>
              {csvRows[0]!.map((col, idx) => <th key={idx}>{col || `列 ${idx + 1}`}</th>)}
            </tr>
          </thead>
          <tbody>
            {csvRows.slice(1).map((cells, rIdx) => (
              <tr key={rIdx}>
                <td className="text-right text-ink-muted">{rIdx + 1}</td>
                {csvRows[0]!.map((_, cIdx) => <td key={cIdx}>{cells[cIdx] ?? ''}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ) : codeSnapshot ? (
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden" data-file-code-preview="">
        <PreviewCode
          snapshot={codeSnapshot}
          diff={false}
          name={info?.name ?? path}
          language={info?.language ?? ''}
          wrap={wrap}
        />
      </div>
    ) : (
      <div className={FILE_EMPTY_STATE_CLASS} role="status">
        <File size={26} className="opacity-60" aria-hidden="true" />
        <strong>{info?.name}</strong>
        {data?.size !== undefined && <span className="text-[12px] text-ink-muted">{formatBytes(data.size)}</span>}
        <span>{effectiveKind === 'large' ? '文件体积或行数超过预览上限，暂不支持完整预览' : '二进制文件暂不支持文本预览'}</span>
      </div>
    )}
  </div>;
}
