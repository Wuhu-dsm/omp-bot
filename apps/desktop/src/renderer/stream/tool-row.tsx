/** 分组只管理显隐，每个工具保留独立的详情与预览入口，嵌套子工具直接复用同一组件。 */
import { memo, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  Braces, Check, ChevronRight, CircleAlert, FilePenLine, FilePlus2, FolderSearch, ImageIcon, MessageSquare, Search,
  Target, Terminal as TerminalIcon, Wrench,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { Chat, Tool } from '../model';
import { useWorkbench } from '../store';
import { isBlockingRequest } from '../runtime/attention';
import { CopyButton } from '../components/markdown/copy';
import { fileInfo, HighlightedText } from '../components/markdown/syntax';
import { Tooltip } from '../components/ui';
import { arg, elapsed, toolInfo, type ToolInfo, type ToolRowStatus } from './tool-data';
import { FileMark } from './file-mark';
import { ToolOutput } from './tool-output';
import { openFilePreview } from './preview-origin';
import { ReadRow } from './read-row';
import { ComputerRecord } from './computer-record';
import { isSpecialized, SpecializedRecord } from './specialized';
import { ChangeDiff, verifiedSnapshot } from './specialized/changes';
import { ToolTarget } from './tool-target';
import { NestedTools } from './nested-tools';
import { useTerminalStore } from '../terminal/state';
import { cn } from '../lib/cn';
import {
  BASH_ANSI_VARS,
  IMAGE_CAPTION_CLASS,
  TOOL_ACTIVITY_CLASS,
  TOOL_APPROVAL_PILL_CLASS,
  TOOL_CHEVRON_CLASS,
  TOOL_DETAIL_CLASS,
  TOOL_EXIT_CLASS,
  TOOL_FILE_MUTATION_CLASS,
  TOOL_FILE_RESULT_BTN_CLASS,
  TOOL_FILE_ROW_CLASS,
  TOOL_FILE_VERB_CLASS,
  TOOL_ICON_BTN_CLASS,
  TOOL_INPUT_CLASS,
  TOOL_LEAD_ICON_CLASS,
  TOOL_PROBLEM_CLASS,
  TOOL_PTY_BADGE_CLASS,
  TOOL_PTY_FOCUS_CLASS,
  TOOL_PTY_PILL_CLASS,
  TOOL_ROW_CLASS,
  TOOL_SLIDE_CLASS,
  TOOL_SUMMARY_CLASS,
  TOOL_SUMMARY_LINE_CLASS,
  TOOL_SUMMARY_VERB_CLASS,
  TOOL_TITLE_CLASS,
  TOOL_TOOLBAR_CLASS,
} from './tool.styles';
import { SPECIALIZED_FILE_STATE_CLASS } from './specialized/styles';

interface Props {
  /** 所属会话。 */ chatId: string;
  /** 实际执行的单个工具调用。 */ tool: Tool;
  /** 当前记录是否可见。 */ visible: boolean;
  /** 所属轮次是否仍在运行。 */ live: boolean;
  /** 工具详情的手动选择，保留在本轮。 */ disclosures: Map<string, boolean>;
  /** 与同一组内其他目标足以区分的短身份。 */ shortName?: string;
  /** 详情开合变更后通知所属工具组重新评估自动折叠。 */ onDisclosureChange?(toolId: string, open: boolean): void;
  /** 本轮短名映射表，供嵌套子工具沿用同一消歧结果。 */ names?: Map<string, string>;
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
    case 'goal': return Target;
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

function OperationRow({ chatId, tool, visible, live, disclosures, shortName, onDisclosureChange, info, status, badge }: Props & {
  /** 单次操作的安全摘要和原始详情。 */ info: ToolInfo;
  /** 当前记录的真实执行状况。 */ status: ToolRowStatus;
  /** 待审批联动徽标，位于首行末尾避免嵌套按钮。 */ badge?: ReactNode;
}) {
  const isFile = info.name === 'write' || info.name === 'edit';
  const shell = info.name === 'bash';
  const running = status === 'running';
  const failed = status === 'error';
  const unfinished = status === 'unfinished';
  const singleChange = isFile && tool.presentation?.kind === 'changes' && tool.presentation.files.length === 1
    ? tool.presentation.files[0] : undefined;
  const targetPath = info.path || singleChange?.path || '';
  const snap = tool.snapshot ?? (singleChange ? verifiedSnapshot(tool, singleChange) : undefined);
  const file = isFile && targetPath ? fileInfo(targetPath) : undefined;
  const name = file && (shortName || file.name || targetPath);
  const redacted = Boolean(singleChange?.redacted);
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

  const activity = <span className={TOOL_ACTIVITY_CLASS} aria-hidden="true" />;
  const hasDiff = visible && Boolean(snap && snap.before !== undefined && status === 'done');
  const fileResult = file && !running && (failed || (!snap && Boolean(tool.output)));
  const canDisclose = !file || fileResult;
  const showContent = visible && open && canDisclose;
  const input = info.input || (showContent && info.name !== 'eval' && !shell && Object.keys(tool.args).length ? JSON.stringify(tool.args, null, 2) : '');
  const language = shell ? 'bash' : info.name === 'eval' ? arg(tool, 'language', 'lang') : 'json';
  const context = shell ? arg(tool, 'cwd', 'workdir', 'workingDirectory') : info.name === 'eval' ? language : '';
  const Mark = operationIcon(info.name);
  const leadIcon = <Mark className={TOOL_LEAD_ICON_CLASS} size={15} aria-hidden="true" />;
  const toolbarIcon = <Mark size={15} aria-hidden="true" />;
  const statusText = failed ? '失败' : unfinished ? '未完成' : '成功';
  const exit = tool.exitCode === undefined ? undefined : `退出码 ${tool.exitCode}`;
  const verb = unfinished ? info.verb.slice('正在'.length) : info.verb;
  const summaryVerb = info.hasIntent ? '' : verb;

  return <div>
    {file && name ? <div className={TOOL_FILE_ROW_CLASS}>
      {leadIcon}
      <span className={TOOL_FILE_VERB_CLASS}>{verb}</span>
      <Tooltip text={targetPath}>
        <button type="button" className={TOOL_FILE_MUTATION_CLASS} data-language={file.language}
          aria-label={targetPath} aria-current={view === false || undefined} aria-disabled={!snap || status !== 'done' || undefined}
          onClick={event => { if (snap && status === 'done') openFilePreview({ chatId, snapshot: snap, diff: false }, event.currentTarget); }}>
          <FileMark language={file.language} /><ToolTarget name={name} />
        </button>
      </Tooltip>
      {hasDiff && snap && <ChangeDiff chatId={chatId} snapshot={snap} redacted={redacted} />}
      {activity}
      {failed && <span className={TOOL_PROBLEM_CLASS}><CircleAlert size={15} aria-hidden="true" /><span>失败</span></span>}
      {unfinished && <span className={TOOL_EXIT_CLASS}>未完成</span>}
      {!snap && !failed && (singleChange?.state === 'unverified' || singleChange?.state === 'proposed') &&
        <span className={SPECIALIZED_FILE_STATE_CLASS}>{singleChange.state === 'unverified' ? '未核验' : '待应用'}</span>}
      {redacted && !snap && <span className={SPECIALIZED_FILE_STATE_CLASS}>内容已脱敏</span>}
      {fileResult && <button type="button" className={TOOL_FILE_RESULT_BTN_CLASS}
        aria-expanded={open} aria-controls={detailId} onClick={toggle}>{open ? '收起结果' : '查看结果'}</button>}
      {badge}
    </div> : <div className={badge ? TOOL_SUMMARY_LINE_CLASS : undefined}>
      <button type="button" className={TOOL_SUMMARY_CLASS} aria-expanded={open} aria-controls={detailId}
        title={summaryVerb ? `${summaryVerb} ${info.detail}` : info.detail} onClick={toggle}>
        {leadIcon}{summaryVerb && <span className={TOOL_SUMMARY_VERB_CLASS}>{summaryVerb}</span>}<span className={TOOL_TITLE_CLASS}>{info.detail}</span>
        <ChevronRight className={TOOL_CHEVRON_CLASS} size={14} aria-hidden="true" />{activity}
        {!running && <span className={TOOL_EXIT_CLASS} aria-label={exit ? `${statusText}，${exit}` : statusText}>
          {failed ? <CircleAlert size={15} aria-hidden="true" /> : !unfinished && <Check size={15} aria-hidden="true" />}
          {exit && (failed || unfinished) ? `${statusText}，${exit}` : exit ?? statusText}
        </span>}
      </button>
      {badge}
    </div>}
    {canDisclose && <div className={TOOL_SLIDE_CLASS} id={detailId} inert={!open}>
      <div>{showContent && <div className={TOOL_DETAIL_CLASS}>
        <div className={TOOL_TOOLBAR_CLASS}>
          {toolbarIcon}<strong>{shell ? 'Bash' : info.name === 'eval' ? 'Eval' : tool.name}</strong>
          {context && <span title={context}>{context}</span>}
          {(tool.ended !== undefined || running) && <CommandTime tool={tool} running={running} />}
          {input && <CopyButton label={shell ? '复制命令' : '复制代码'} text={() => input} className={TOOL_ICON_BTN_CLASS} kind="input" />}
        </div>
        {input && <pre className={TOOL_INPUT_CLASS} tabIndex={0} aria-label={shell ? '执行命令' : '执行参数'}>
          <code><HighlightedText text={input} language={language} /></code>
        </pre>}
        <ToolOutput text={tool.output} shell={shell} running={running} />
      </div>}</div>
    </div>}
  </div>;
}

/** 只呈现画幅和调用状态，原始提示词和成图不复制到工具详情。 */
function ImageRow({ tool, status, badge }: {
  /** 生图调用。 */ tool: Tool;
  /** 实时或回看状态。 */ status: ToolRowStatus;
  /** 待审批联动徽标。 */ badge?: ReactNode;
}) {
  const size = arg(tool, 'aspect_ratio', 'image_size');
  const label = status === 'running' ? '画幅' : status === 'done' ? '图片生成完成' : status === 'error' ? '图片生成失败' : '图片生成未完成';
  return <div className={IMAGE_CAPTION_CLASS}><ImageIcon size={15} aria-hidden="true" />{label}
    {(size || status === 'running') && <span>{size || '默认'}</span>}
    {badge}
  </div>;
}

/** 计算指定工具调用当前在停驻区中的审批联动状态。 */
export function toolApprovalState(chat: Pick<Chat, 'requests' | 'activeRequestId'> | undefined, toolId: string): {
  /** 匹配到的阻塞请求 ID。 */ pendingRequestId?: string;
  /** 该请求是否正是停驻区当前聚焦卡片。 */ activeRequest: boolean;
} {
  const blocking = chat?.requests.filter(isBlockingRequest) ?? [];
  const matched = blocking.find(req => req.request.meta?.toolCallId === toolId);
  const currentId = (chat?.activeRequestId && blocking.some(req => req.requestId === chat.activeRequestId))
    ? chat.activeRequestId : blocking[0]?.requestId;
  return {
    pendingRequestId: matched?.requestId,
    activeRequest: Boolean(matched && currentId === matched.requestId),
  };
}

/** 单次调用保留原位置，丢失终态的记录不会显示为成功或继续计时。 */
export const ToolRow = memo(function ToolRow(props: Props) {
  const { chatId, tool, live, visible, shortName, names, disclosures } = props;
  const rowRef = useRef<HTMLDivElement>(null);
  const [highlighted, setHighlighted] = useState(false);
  const { pendingRequestId, activeRequest, locatedSeq } = useWorkbench(useShallow(state => {
    const chat = state.chats.find(item => item.id === chatId);
    return {
      ...toolApprovalState(chat, tool.id),
      locatedSeq: chat?.locatedCall?.id === tool.id ? chat.locatedCall.seq : 0,
    };
  }));

  useEffect(() => {
    if (!locatedSeq) return;
    setHighlighted(true);
    rowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const timer = window.setTimeout(() => setHighlighted(false), 1800);
    return () => window.clearTimeout(timer);
  }, [locatedSeq]);

  const info = toolInfo(tool);
  const ptyTab = useTerminalStore(s => info.name === 'bash'
    ? s.sessions[chatId]?.tabs.find(t => t.kind === 'pty' && t.toolCallId === tool.id)
    : undefined);
  const status: ToolRowStatus = info.state === 'running' ? live ? 'running' : 'unfinished' : info.state === 'error' ? 'error' : 'done';
  const approvalBadge = pendingRequestId ? (
    <button type="button" className={TOOL_APPROVAL_PILL_CLASS} data-active={activeRequest ? '' : undefined}
      data-approval-badge={tool.id} aria-label={activeRequest ? '当前正在审批此调用' : '切换到此调用的审批卡片'}
      onClick={event => {
        event.stopPropagation();
        useWorkbench.getState().selectRequest(chatId, pendingRequestId);
        requestAnimationFrame(() => document.querySelector<HTMLElement>('#dockRequest form')?.focus({ preventScroll: true }));
      }}>
      {activeRequest ? '审批中' : '待审批'}
    </button>
  ) : undefined;
  const ptyBadge = ptyTab && ptyTab.kind === 'pty' ? (
    <span className={TOOL_PTY_BADGE_CLASS} data-tool-pty-badge={tool.id}>
      <span className={TOOL_PTY_PILL_CLASS}>
        {ptyTab.status === 'running' ? '交互终端运行中' : ptyTab.status === 'aborted' ? '已中止命令' : '交互已完成'}
      </span>
      <button type="button" className={TOOL_PTY_FOCUS_CLASS} data-tool-pty-focus={tool.id}
        onClick={event => {
          event.stopPropagation();
          useTerminalStore.getState().focusPtyByToolCall(chatId, tool.id);
        }}>聚焦终端</button>
    </span>
  ) : undefined;
  const badge = approvalBadge || ptyBadge ? <>{approvalBadge}{ptyBadge}</> : undefined;

  return <div ref={rowRef} className={cn(TOOL_ROW_CLASS, info.name === 'bash' && BASH_ANSI_VARS)} data-call={tool.id} data-tool={info.name}
    data-state={status} data-awaiting={pendingRequestId ? (activeRequest ? 'active' : 'pending') : undefined}
    data-located={highlighted ? 'true' : undefined} aria-busy={status === 'running'} inert={!visible}>
    {info.name === 'generate_image' ? <ImageRow tool={tool} status={status} badge={badge} />
      : info.name === 'read' ? <ReadRow chatId={chatId} tool={tool} status={status} shortName={shortName} badge={badge} />
      : isSpecialized(tool) ? <SpecializedRecord {...props} status={status} badge={badge} />
      : <OperationRow {...props} info={info} status={status} badge={badge} />}
    {tool.nested?.length ? <NestedTools chatId={chatId} parentId={tool.id} nested={tool.nested}
      live={live} visible={visible} disclosures={disclosures}
      renderChild={child => <ToolRow key={child.id} chatId={chatId} tool={child} visible={visible}
        live={live} disclosures={disclosures} shortName={names?.get(child.id)} names={names} />} /> : null}
    {info.name === 'eval' && (tool.computer?.length || tool.evalImages?.length) ? <ComputerRecord {...props} /> : null}
  </div>;
});