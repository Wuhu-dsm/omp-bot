import { memo, useEffect, useId, useState } from 'react';
import { Braces, Check, ChevronRight, CircleAlert, Info, Terminal as TerminalIcon } from 'lucide-react';
import type { Tool } from '../model';
import { useWorkbench } from '../store';
import { CopyButton } from '../components/markdown/copy';
import { fileInfo, HighlightedText } from '../components/markdown/syntax';
import { Tooltip } from '../components/ui';
import { arg, elapsed, readRangeHint, snapshotDiff, toolInfo } from './tool-data';
import { FileMark } from './file-mark';
import { ToolOutput } from './tool-output';
import { openToolPreview } from './preview-origin';

interface Props {
  /** 所属会话。 */ chatId: string;
  /** 实际执行的单个工具调用。 */ tool: Tool;
  /** 当前记录是否可见。 */ visible: boolean;
  /** 所属轮次是否仍在运行。 */ live: boolean;
  /** 工具详情的手动选择，保留在本轮。 */ disclosures: Map<string, boolean>;
}

function CommandTime({ tool }: { /** 执行时间戳。 */ tool: Tool }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (tool.status !== 'running') return;
    const timer = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, [tool.status]);
  return <time>{elapsed(tool.started, tool.ended ?? (tool.status === 'running' ? now : tool.started))}</time>;
}

/** 文件名打开对应调用的快照或读取结果，不在工具行重复展开。 */
export const ToolRow = memo(function ToolRow({ chatId, tool, visible, live, disclosures }: Props) {
  const state = toolInfo(tool);
  const isFile = state.name === 'read' || state.name === 'write' || state.name === 'edit';
  const shell = state.name === 'bash';
  const running = state.state === 'running';
  const failed = state.state === 'error';
  const snap = tool.snapshot;
  const file = state.path ? fileInfo(state.path) : undefined;
  const view = useWorkbench(s => snap && s.preview?.snapshot === snap && s.preview.chatId === chatId ? s.preview.diff : undefined);
  const [manual, setManual] = useState(() => disclosures.get(tool.id));
  const [revealedError, setRevealedError] = useState(() => live && failed);
  const [runningShell, setRunningShell] = useState(shell && running);
  const detailId = useId();
  const open = manual ?? (revealedError || (live && shell && (running || runningShell)));
  useEffect(() => {
    if (failed && live) setRevealedError(true);
    if (shell && running) setRunningShell(true);
  }, [failed, live, shell, running]);

  function toggle() {
    disclosures.set(tool.id, !open);
    setManual(!open);
  }

  const activity = <span className="tool-activity" aria-hidden="true" />;
  const range = state.name === 'read' && snap?.start !== undefined ? `#L${snap.start}${snap.end != null && snap.end !== snap.start ? `-${snap.end}` : ''}` : '';
  const change = visible && snap?.before !== undefined && !running && !failed ? snapshotDiff(snap) : undefined;
  const fileResult = isFile && state.name !== 'read' && file && !snap && !running && Boolean(tool.output);
  const showContent = visible && open && (!isFile || !file || fileResult);
  const input = state.input || (showContent && state.name !== 'eval' && !shell && Object.keys(tool.args).length ? JSON.stringify(tool.args, null, 2) : '');
  const language = shell ? 'bash' : state.name === 'eval' ? arg(tool, 'language', 'lang') : 'json';
  const context = shell ? arg(tool, 'cwd', 'workdir', 'workingDirectory') : state.name === 'eval' ? language : '';
  const icon = shell ? <TerminalIcon size={15} /> : <Braces size={15} />;
  const statusText = failed ? '失败' : '成功';
  const exit = tool.exitCode === undefined ? undefined : `Exit ${tool.exitCode}`;
  const hint = readRangeHint(snap?.rangeIssue);
  const label = hint ? `${state.path} · ${hint.detail}` : state.path + range;
  const fileButton = (snapshot: NonNullable<Tool['snapshot']>, diff: boolean, target: HTMLButtonElement) =>
    openToolPreview({ chatId, snapshot, diff }, target);

  return <div className="tool-row stream-fold" data-call={tool.id} data-tool={state.name}
    data-state={running ? 'running' : failed ? 'error' : 'done'} aria-busy={running} inert={!visible}>
    <div>
      {isFile && file ? <div className="tool-file-row">
        <span className="tool-verb">{state.verb}</span>
        {snap ? <Tooltip text={label}>
          <button type="button" className="tool-file" data-language={file.language} aria-label={`预览 ${label}`}
            aria-current={view === false || undefined} disabled={running || (failed && !snap.result)}
            onClick={event => fileButton(snap, false, event.currentTarget)}>
            <FileMark language={file.language} /><span className="tool-name">{file.name}</span>
            {range && <span className="tool-range">{range}</span>}
            {hint && <span className="tool-range-note"><Info size={13} aria-hidden="true" />{hint.label}</span>}
          </button>
        </Tooltip> : <span className="tool-file desktop-tool-path" title={state.path} data-language={file.language}>
          <FileMark language={file.language} /><span className="tool-name">{file.name}</span>
        </span>}
        {snap && change && <Tooltip text="查看本次差异">
          <button type="button" className="tool-changes" aria-current={view === true || undefined}
            aria-label={`查看 ${file.name} 的差异，新增 ${change.added} 行，删除 ${change.removed} 行`}
            onClick={event => fileButton(snap, true, event.currentTarget)}>
            <span className="tool-add">+{change.added}</span><span className="tool-remove">-{change.removed}</span>
          </button>
        </Tooltip>}
        {activity}
        {failed && <span className="tool-problem"><CircleAlert size={15} />{!snap?.result && <span>{tool.output}</span>}</span>}
        {fileResult && <button type="button" className="desktop-file-result"
          aria-expanded={open} aria-controls={detailId} onClick={toggle}>{open ? '收起结果' : '查看结果'}</button>}
      </div> : <button type="button" className="tool-summary" aria-expanded={open} aria-controls={detailId}
        title={`${tool.name} · ${state.detail}`} onClick={toggle}>
        <span className="tool-verb">{state.verb}</span>{icon}<span className="tool-title">{state.detail}</span>
        <ChevronRight size={14} />{activity}
        {!running && <span className="tool-exit" aria-label={exit ? `${statusText}，${exit}` : statusText}>
          {failed ? <CircleAlert size={15} /> : <Check size={15} />}{exit ?? statusText}
        </span>}
      </button>}
      {(!isFile || !file || fileResult) && <div className="tool-slide" id={detailId} inert={!open}>
        <div>{showContent && <div className="tool-detail tool-syntax">
          <div className="tool-toolbar">
            {icon}<strong>{shell ? 'Bash' : state.name === 'eval' ? 'Eval' : tool.name}</strong>
            {context && <span title={context}>{context}</span>}
            {(tool.ended !== undefined || running) && <CommandTime tool={tool} />}
            {input && <CopyButton label={shell ? '复制命令' : '复制代码'} text={() => input} className="tool-icon" kind="input" />}
          </div>
          {input && <pre className="tool-input" tabIndex={0} aria-label={shell ? '执行命令' : '执行参数'}>
            <code><HighlightedText text={input} language={language} /></code>
          </pre>}
          <ToolOutput text={tool.output} shell={shell} running={running} />
        </div>}</div>
      </div>}
    </div>
  </div>;
});
