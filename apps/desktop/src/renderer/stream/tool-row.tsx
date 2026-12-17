/** 分组只管理显隐，每个工具保留独立的详情与预览入口。 */
import { memo, useEffect, useId, useState } from 'react';
import {
  Braces, Check, ChevronRight, CircleAlert, FilePenLine, FilePlus2, FolderSearch, ImageIcon, MessageSquare, Search,
  Terminal as TerminalIcon, Wrench,
} from 'lucide-react';
import type { Tool } from '../model';
import { useWorkbench } from '../store';
import { CopyButton } from '../components/markdown/copy';
import { fileInfo, HighlightedText } from '../components/markdown/syntax';
import { Tooltip } from '../components/ui';
import { arg, elapsed, snapshotDiff, toolInfo, type ToolInfo, type ToolRowStatus } from './tool-data';
import { FileMark } from './file-mark';
import { ToolOutput } from './tool-output';
import { openFilePreview } from './preview-origin';
import { ReadRow } from './read-row';
import { ComputerRecord } from './computer-record';
import { isSpecialized, SpecializedRecord } from './specialized';
import { ToolTarget } from './tool-target';
import './tool-row.css';

interface Props {
  /** 所属会话。 */ chatId: string;
  /** 实际执行的单个工具调用。 */ tool: Tool;
  /** 当前记录是否可见。 */ visible: boolean;
  /** 所属轮次是否仍在运行。 */ live: boolean;
  /** 工具详情的手动选择，保留在本轮。 */ disclosures: Map<string, boolean>;
  /** 与同一组内其他目标足以区分的短身份。 */ shortName?: string;
  /** 详情开合变更后通知所属工具组重新评估自动折叠。 */ onDisclosureChange?(toolId: string, open: boolean): void;
}

/** 根据工具名返回最左侧固定栏位使用的语义图标。 */
function operationIcon(name: string) {
  switch (name) {
    case 'bash': return TerminalIcon;
    case 'grep': case 'find': return Search;
    case 'ls': return FolderSearch;
    case 'eval': return Braces;
    case 'write': return FilePlus2;
    case 'edit': return FilePenLine;
    case 'ask': return MessageSquare;
    default: return Wrench;
  }
}

function CommandTime({ tool, running }: {
  /** 执行时间戳。 */ tool: Tool;
  /** 仅实际执行中的记录更新时间。 */ running: boolean;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, [running]);
  return <time>{elapsed(tool.started, tool.ended ?? now)}</time>;
}

function OperationRow({ chatId, tool, visible, live, disclosures, shortName, onDisclosureChange, info, status }: Props & {
  /** 单次操作的安全摘要和原始详情。 */ info: ToolInfo;
  /** 当前记录的真实执行状况。 */ status: ToolRowStatus;
}) {
  const isFile = info.name === 'write' || info.name === 'edit';
  const shell = info.name === 'bash';
  const running = status === 'running';
  const failed = status === 'error';
  const unfinished = status === 'unfinished';
  const snap = tool.snapshot;
  const file = isFile && info.path ? fileInfo(info.path) : undefined;
  const name = file && (shortName || file.name || info.path);
  const view = useWorkbench(s => snap && s.preview?.snapshot === snap && s.preview.chatId === chatId ? s.preview.diff : undefined);
  const [manual, setManual] = useState(() => disclosures.get(tool.id));
  const [revealedError, setRevealedError] = useState(() => !shell && live && failed);
  const detailId = useId();
  const open = manual ?? revealedError;
  useEffect(() => {
    if (!shell && failed && live) setRevealedError(true);
  }, [failed, live, shell]);

  function toggle() {
    const next = !open;
    disclosures.set(tool.id, next);
    setManual(next);
    onDisclosureChange?.(tool.id, next);
  }

  const activity = <span className="tool-activity" aria-hidden="true" />;
  const change = visible && snap?.before !== undefined && status === 'done' ? snapshotDiff(snap) : undefined;
  const fileResult = file && !running && (failed || (!snap && Boolean(tool.output)));
  const canDisclose = !file || fileResult;
  const showContent = visible && open && canDisclose;
  const input = info.input || (showContent && info.name !== 'eval' && !shell && Object.keys(tool.args).length ? JSON.stringify(tool.args, null, 2) : '');
  const language = shell ? 'bash' : info.name === 'eval' ? arg(tool, 'language', 'lang') : 'json';
  const context = shell ? arg(tool, 'cwd', 'workdir', 'workingDirectory') : info.name === 'eval' ? language : '';
  const Mark = operationIcon(info.name);
  const leadIcon = <Mark className="tool-lead-icon" size={15} aria-hidden="true" />;
  const toolbarIcon = <Mark size={15} aria-hidden="true" />;
  const statusText = failed ? '失败' : unfinished ? '未完成' : '成功';
  const exit = tool.exitCode === undefined ? undefined : `退出码 ${tool.exitCode}`;
  const verb = unfinished ? info.verb.slice('正在'.length) : info.verb;
  const summaryVerb = info.hasIntent ? '' : verb;

  return <div>
    {file && name ? <div className="tool-file-row">
      {leadIcon}
      <span className="tool-verb">{verb}</span>
      <Tooltip text={info.path}>
        <button type="button" className="tool-file tool-mutation" data-language={file.language}
          aria-label={info.path} aria-current={view === false || undefined} aria-disabled={!snap || status !== 'done' || undefined}
          onClick={event => { if (snap && status === 'done') openFilePreview({ chatId, snapshot: snap, diff: false }, event.currentTarget); }}>
          <FileMark language={file.language} /><ToolTarget name={name} />
        </button>
      </Tooltip>
      {snap && change && <Tooltip text="查看本次差异">
        <button type="button" className="tool-changes" aria-current={view === true || undefined}
          aria-label={`查看 ${name} 的差异，新增 ${change.added} 行，删除 ${change.removed} 行`}
          onClick={event => openFilePreview({ chatId, snapshot: snap, diff: true }, event.currentTarget)}>
          <span className="tool-add">+{change.added}</span><span className="tool-remove">-{change.removed}</span>
        </button>
      </Tooltip>}
      {activity}
      {failed && <span className="tool-problem"><CircleAlert size={15} aria-hidden="true" /><span>失败</span></span>}
      {unfinished && <span className="tool-exit">未完成</span>}
      {fileResult && <button type="button" className="desktop-file-result"
        aria-expanded={open} aria-controls={detailId} onClick={toggle}>{open ? '收起结果' : '查看结果'}</button>}
    </div> : <button type="button" className="tool-summary" aria-expanded={open} aria-controls={detailId}
      title={summaryVerb ? `${summaryVerb} ${info.detail}` : info.detail} onClick={toggle}>
      {leadIcon}{summaryVerb && <span className="tool-verb">{summaryVerb}</span>}<span className="tool-title">{info.detail}</span>
      <ChevronRight className="tool-chevron" size={14} aria-hidden="true" />{activity}
      {!running && <span className="tool-exit" aria-label={exit ? `${statusText}，${exit}` : statusText}>
        {failed ? <CircleAlert size={15} aria-hidden="true" /> : !unfinished && <Check size={15} aria-hidden="true" />}
        {exit && (failed || unfinished) ? `${statusText}，${exit}` : exit ?? statusText}
      </span>}
    </button>}
    {canDisclose && <div className="tool-slide" id={detailId} inert={!open}>
      <div>{showContent && <div className="tool-detail tool-syntax">
        <div className="tool-toolbar">
          {toolbarIcon}<strong>{shell ? 'Bash' : info.name === 'eval' ? 'Eval' : tool.name}</strong>
          {context && <span title={context}>{context}</span>}
          {(tool.ended !== undefined || running) && <CommandTime tool={tool} running={running} />}
          {input && <CopyButton label={shell ? '复制命令' : '复制代码'} text={() => input} className="tool-icon" kind="input" />}
        </div>
        {input && <pre className="tool-input" tabIndex={0} aria-label={shell ? '执行命令' : '执行参数'}>
          <code><HighlightedText text={input} language={language} /></code>
        </pre>}
        <ToolOutput text={tool.output} shell={shell} running={running} />
      </div>}</div>
    </div>}
  </div>;
}

/** 只呈现画幅和调用状态，原始提示词和成图不复制到工具详情。 */
function ImageRow({ tool, status }: {
  /** 生图调用。 */ tool: Tool;
  /** 实时或回看状态。 */ status: ToolRowStatus;
}) {
  const size = arg(tool, 'aspect_ratio', 'image_size');
  const label = status === 'running' ? '画幅' : status === 'done' ? '图片生成完成' : status === 'error' ? '图片生成失败' : '图片生成未完成';
  return <div className="image-caption"><ImageIcon size={15} aria-hidden="true" />{label}
    {(size || status === 'running') && <span>{size || '默认'}</span>}
  </div>;
}

/** 单次调用保留原位置，丢失终态的记录不会显示为成功或继续计时。 */
export const ToolRow = memo(function ToolRow(props: Props) {
  const { chatId, tool, live, visible, shortName } = props;
  const info = toolInfo(tool);
  const status: ToolRowStatus = info.state === 'running' ? live ? 'running' : 'unfinished' : info.state === 'error' ? 'error' : 'done';
  return <div className="tool-row stream-fold" data-call={tool.id} data-tool={info.name}
    data-state={status} aria-busy={status === 'running'} inert={!visible}>
    {info.name === 'generate_image' ? <ImageRow tool={tool} status={status} />
      : info.name === 'read' ? <ReadRow chatId={chatId} tool={tool} status={status} shortName={shortName} />
      : isSpecialized(tool) ? <SpecializedRecord {...props} status={status} />
      : <OperationRow {...props} info={info} status={status} />}
    {info.name === 'eval' && (tool.computer?.length || tool.evalImages?.length) ? <ComputerRecord {...props} /> : null}
  </div>;
});