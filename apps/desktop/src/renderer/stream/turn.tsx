import { Fragment, memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, CircleAlert, GitFork, ListChecks, ThumbsDown, ThumbsUp } from 'lucide-react';
import { generationRate, type Answer, type Chat, type Tool, type Turn } from '../model';
import { useWorkbench } from '../store';
import { MarkdownBody } from '../components/markdown';
import { CopyButton } from '../components/markdown/copy';
import { DropdownMenu, Tooltip } from '../components/ui';
import { GLASS_POPOVER_CLASS } from '../lib/glass.styles';
import { cn } from '../lib/cn';
import { durationLabel } from './tool-data';
import { ToolGroup, type TurnViewState } from './tool-group';
import { resolveLiveProcess, segments, shortNames, type Segment } from './groups';
import { GeneratedImage } from './generated-image';
import { AdvisorNotes, AdvisorProgress } from './advisors';
import { UserMessage } from './user-message';
import { InputRecords, ShellRecord } from './input-record';
import { inputReceipts } from '../runtime/pending-inputs';
import { turnReview } from '../review/turn-diff-adapter';
import { PlanProposeCard } from '../plan';
import { TurnDiffCard } from './turn-diff-card';
import { AgentMessage, AgentReceipt, BatchCard } from '../subagents/timeline';
import { agentKey, turnCollaboration } from '../subagents/model';
import {
  STREAM_COMPACTION,
  STREAM_ERROR,
  STREAM_HEAD,
  STREAM_MIXED_FLOW,
  STREAM_TURN,
} from './stream.styles';

const number = new Intl.NumberFormat('zh-CN');
const noTools: never[] = [];
const perSecond = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false });
const dollars = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 8 });
const rateDescription = '生成速度（含首字等待，不含工具执行或审批等待）';

/** 展示问答或审批回执；回复级操作统一留在整轮底部结算栏。 */
function AnswerRows({ rows }: {
  /** 已经送达的答案及审批结果。 */ rows: Answer[];
}) {
  const [row] = rows;
  if (row.operation !== undefined) return <details className="dk-log dk-result">
    <summary>{row.title}　{row.text}<ChevronRight size={14} /></summary>
    <div className="dk-result-code"><code>{row.operation}</code></div>
  </details>;
  return <article className="dk-receipt stream-answers">
    <section><header><ListChecks size={15} />{rows.length} 个问题</header>
      <dl aria-label="提问与答复">{rows.map(({ title, text }, i) =>
        <div key={i}><dt>{title}</dt><dd className={text === '未作答' ? 'dk-unanswered' : undefined}>{text}</dd></div>)}</dl>
    </section>
  </article>;
}

/** 收起整轮执行记录时清空所有嵌套工具组、明细、滚动记忆与思考展开状态。 */
export function resetTurnHistoryExpansions(memory: TurnViewState) {
  memory.groups.clear();
  memory.disclosures.clear();
  memory.offsets.clear();
  memory.openThoughtKey = undefined;
}

interface AnswerBranch {
  /** 用原轮次块索引切分，不能用菜单里的序号代替。 */ through: number;
  /** 本轮顺序加题目，区分重名问答。 */ label: string;
}

/** 只列有成功工具结果且确有答复的主会话问答。 */
function answerForkPoints(blocks: Turn['blocks']) {
  let ask: Tool | undefined;
  let number = 0;
  let points: AnswerBranch[] | undefined;
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index];
    if (block.kind === 'tool' && block.tool.name === 'ask') ask = block.tool;
    if (block.kind !== 'answers' || block.origin || block.rows[0]?.operation !== undefined) continue;
    number++;
    if (ask?.status !== 'success' || (block.toolCallId && block.toolCallId !== ask.id)) continue;
    const answered = block.rows.find(row => row.text && row.text !== '未作答' && row.text !== '已跳过' && row.text !== '已取消');
    if (answered) (points ??= []).push({ through: index, label: `第 ${number} 次问答 · ${answered.title}` });
  }
  return points;
}

const ANSWER_FORK_MENU = cn(
  'z-[200] max-w-[min(360px,calc(100vw_-_24px))] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-auto rounded-[16px] p-1 text-[13px] text-ink',
  GLASS_POPOVER_CLASS,
);
const ANSWER_FORK_ITEM = 'cursor-pointer rounded-[9px] px-2 py-1.5 outline-none [overflow-wrap:anywhere] data-[highlighted]:bg-hover';

function Receipt({ turn, hasText, hasReply, answerBranches }: {
  /** 完整轮次与真用量。 */ turn: Turn;
  /** 存在可复制的助手原文。 */ hasText: boolean;
  /** 存在最终正文或生成图片。 */ hasReply: boolean;
  /** 当轮可继承的问答位置。 */ answerBranches?: AnswerBranch[];
}) {
  const fork = useWorkbench(s => s.fork);
  const vote = useWorkbench(s => s.vote);
  const rate = generationRate(turn);
  const formattedRate = rate === undefined ? undefined : perSecond.format(rate);
  return <footer className="stream-footer">
    {(hasReply || answerBranches) && <div className="stream-actions" role="group" aria-label="回复操作">
      {hasText && <CopyButton label="复制回复" kind="reply" text={() => turn.blocks.flatMap(block => block.kind === 'text' ? [block.text] : []).join('\n\n')} />}
      {hasReply && <>
        <Tooltip text="点赞"><button type="button" data-action="like" aria-label="点赞" aria-pressed={turn.vote === 'up'}
          onClick={() => vote(turn.id, 'up')}><ThumbsUp size={16} /></button></Tooltip>
        <Tooltip text="点踩"><button type="button" data-action="dislike" aria-label="点踩" aria-pressed={turn.vote === 'down'}
          onClick={() => vote(turn.id, 'down')}><ThumbsDown size={16} /></button></Tooltip>
        <Tooltip text="从此处分支"><button type="button" data-action="fork" aria-label="从此处分支"
          onClick={() => fork(turn.id)}><GitFork size={16} /></button></Tooltip>
      </>}
      {answerBranches && <DropdownMenu.Root modal={false}>
        <Tooltip text="从问答处分支"><DropdownMenu.Trigger asChild>
          <button type="button" aria-label="从问答处分支"><ChevronDown size={16} aria-hidden="true" /></button>
        </DropdownMenu.Trigger></Tooltip>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className={ANSWER_FORK_MENU} side="top" align="start" sideOffset={6} collisionPadding={8}>
            {answerBranches.map(({ label, through }) => <DropdownMenu.Item key={through} className={ANSWER_FORK_ITEM}
              onSelect={() => fork(turn.id, through)}>{label}</DropdownMenu.Item>)}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>}
    </div>}
    {turn.usage && <div className="stream-metrics">
      <span>输入 {number.format(turn.usage.input)} 词元</span><span>输出 {number.format(turn.usage.output)} 词元</span>
      {formattedRate !== undefined && <span data-rate={formattedRate} role="group"
        aria-label={rateDescription} title={rateDescription}>{formattedRate} 词元/秒</span>}
      {turn.usage.cost !== undefined && <span>预估 {dollars.format(turn.usage.cost)}</span>}
    </div>}
  </footer>;
}

interface Props {
  /** 所属会话。 */ chatId: string;
  /** 会话工作目录，用于规范化相对文件路径。 */ cwd?: string;
  /** 数据层提供的整轮投影。 */ turn: Turn;
  /** 实时投影中有等待交互。 */ pending: boolean;
  /** 实时缓存保活进行中（仅尾轮活跃态呈现，不写入历史）。 */ warming?: boolean;
  /** 当前会话的实时顾问状态，只传给尾轮。 */ advisors?: Chat['advisors'];
  /** 是否为时间线最新的一轮。 */ latest: boolean;
  /** 虚拟行卸载不重置本轮手动操作。 */ memory: TurnViewState;
  /** 是否能打开新的历史编辑。 */ editable: boolean;
  /** 仅属于本轮的历史编辑稿。 */ editing?: Chat['editing'];
  /** 当前编辑能否提交。 */ editReady: boolean;
  /** 当前编辑正在等待写入回执。 */ editSubmitting: boolean;
  /** 展开整轮执行记录或工具组时通知外层对话流在贴底态同步滚至底部。 */ onExpand?(): void;
}

/** 同一轮的正文、工具和结算共用原位时间线。 */
export const TurnView = memo(function TurnView({
  chatId, cwd = '', turn, pending, warming, advisors, latest, memory, editable, editing, editReady, editSubmitting, onExpand,
}: Props) {
  const [historyChoice, setHistory] = useState(memory.historyOpen);
  const flowId = useId();
  const ended = turn.ended;
  const finished = ended !== undefined;
  const locatedInTurn = useWorkbench(s => {
    const target = s.chats.find(c => c.id === chatId)?.locatedCall;
    if (!target || !finished) return 0;
    const hit = turn.blocks.some(b => b.kind === 'tool' && (
      b.tool.id === target.id ||
      (target.parentId && b.tool.id === target.parentId) ||
      b.tool.nested?.some(child => child.id === target.id)
    ));
    return hit ? target.seq : 0;
  });
  const prevLocated = useRef(locatedInTurn);
  useEffect(() => {
    if (locatedInTurn <= prevLocated.current) {
      prevLocated.current = locatedInTurn;
      return;
    }
    prevLocated.current = locatedInTurn;
    memory.historyOpen = true;
    setHistory(true);
  }, [locatedInTurn, memory]);
  const parts = useMemo(() => segments(turn.blocks), [turn.blocks]);
  const names = useMemo(() => shortNames(turn.blocks), [turn.blocks]);
  // 整轮结束后默认收起全部过程内容，仅在用户主动展开时显示。
  const history = historyChoice === true;
  const agents = turnCollaboration(turn);
  let finalTextIndex = -1;
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (part.kind === 'reply' && part.block.kind === 'text') {
      finalTextIndex = part.index;
      break;
    }
  }
  const isCollapsiblePart = (part: (typeof parts)[number]) => {
    if (part.kind === 'group') return true;
    const { block, index } = part;
    switch (block.kind) {
      case 'text': return index !== finalTextIndex;
      case 'subagent-batch': return agents.batches.has(block.batchId);
      case 'subagent-event': return agents.agents.has(agentKey(block.event.turnId, block.event.agentId));
      case 'answers': return Boolean(block.origin) || (block.rows.length > 0 && block.rows.every(row => row.operation !== undefined));
      case 'advisor': case 'user': return false;
    }
  };
  const hasProcess = parts.some(isCollapsiblePart);
  const hasText = finalTextIndex !== -1;
  const hasGeneration = parts.some(part => part.kind === 'group' && part.image?.generatedImages?.length);
  const stage = finished ? 'done' : hasText || hasGeneration ? 'answer' : 'work';
  const duration = finished && turn.started > 0 && ended > turn.started ? `用时 ${durationLabel(ended - turn.started)}` : undefined;
  const answerBranches = useMemo(() => finished && turn.anchorId ? answerForkPoints(turn.blocks) : undefined, [finished, turn.anchorId, turn.blocks]);
  const { activeGroup, pendingSlotKey } = resolveLiveProcess(parts, {
    finished,
    hasError: Boolean(turn.error),
    pending,
    progress: turn.progress,
  });
  const flowItems: Array<Segment | { /** 空过程槽位。 */ kind: 'pending-group'; /** 与下组共享的稳定槽位键。 */ slotKey: string }> =
    pendingSlotKey ? [...parts, { kind: 'pending-group', slotKey: pendingSlotKey }] : parts;
  // 活跃轮需确认最终正文且无运行中前台工具才展示；已结算及冷读轮次直接展示真实改动。
  const hasRunningTool = !finished && turn.blocks.some(block => block.kind === 'tool' && block.tool.status === 'running');
  const diffEligible = !turn.localShell && (finished || (Boolean(turn.diffReady) && !hasRunningTool));
  const turnDiff = useMemo(() => (diffEligible ? turnReview(turn, cwd) : undefined), [diffEligible, turn, cwd]);
  const proposeTool = useMemo(() => {
    for (let i = turn.blocks.length - 1; i >= 0; i--) {
      const b = turn.blocks[i];
      if (b.kind === 'tool' && b.tool.name.toLowerCase() === 'propose' && b.tool.status === 'success') return b.tool;
    }
  }, [turn.blocks]);
  const chatPlan = useWorkbench(s => proposeTool ? s.chats.find(c => c.id === chatId)?.plan : undefined);

  const headInputs = inputReceipts(turn.inputs, turn.userEntry) ?? turn.pendingInputs;
  if (turn.localShell) return <section className={STREAM_TURN} data-turn={turn.id} data-stage={stage} data-latest={latest ? '' : undefined}>
    <ShellRecord fact={turn.localShell} error={turn.error} />
    {turn.blocks.map(block => block.kind === 'advisor' && <AdvisorNotes key={block.card.id} card={block.card} memory={memory} onExpand={onExpand} />)}
    <AdvisorProgress summary={advisors} />
  </section>;
  return <section className={STREAM_TURN} data-turn={turn.id} data-stage={stage} data-latest={latest ? '' : undefined}>
    {(turn.inputs || turn.pendingInputs?.length) && <InputRecords chatId={chatId} inputs={turn.inputs} target={turn.userEntry}
      pending={turn.pendingInputs} thumbnails={turn.inputThumbnails} />}
    {(turn.user || headInputs?.some(item => item.offset !== undefined)) ? <UserMessage turnId={turn.id} text={turn.user} inputs={headInputs}
      editable={editable && Boolean(turn.userEntry)} draft={editing?.blockIndex === undefined ? editing : undefined}
      ready={editReady} submitting={editSubmitting} /> : null}
    {finished && <div className={STREAM_HEAD}>
      {hasProcess ? <Tooltip text={history ? '收起执行记录' : '查看执行记录'}>
        <button type="button" className="stream-duration" aria-controls={flowId} aria-expanded={history}
          onClick={() => {
            const next = !history;
            memory.historyOpen = next;
            if (!next) resetTurnHistoryExpansions(memory);
            else onExpand?.();
            setHistory(next);
          }}>
          {duration ? <time>{duration}</time> : <span>执行记录</span>}<ChevronRight size={14} />
        </button>
      </Tooltip> : duration && <time>{duration}</time>}
    </div>}
    <div id={flowId} className={STREAM_MIXED_FLOW} tabIndex={-1}>
      {flowItems.map(part => {
        if (part.kind === 'pending-group') {
          return <Fragment key={part.slotKey}>
            <ToolGroup chatId={chatId} tools={noTools} names={names} memory={memory} live
              active onExpand={onExpand} progress={turn.progress} pending={pending} warming={warming} />
          </Fragment>;
        }
        if (part.kind === 'group') {
          const active = !finished && part === activeGroup;
          return <Fragment key={part.slotKey}>
            {(!finished || history) && <ToolGroup chatId={chatId} tools={part.tools} names={names}
              memory={memory} live={!finished} active={active} onExpand={onExpand}
              progress={active ? turn.progress : undefined} pending={active && pending} warming={active && warming} />}
            {part.image && <GeneratedImage key={part.image.id} chatId={chatId} tool={part.image}
              finished={finished} stopped={turn.error === '已停止'} />}
          </Fragment>;
        }
        if (finished && !history && isCollapsiblePart(part)) return null;
        const { block, index } = part;
        switch (block.kind) {
          case 'text': return <MarkdownBody key={index} text={block.text} live={memory.live}
            streaming={!finished && !pending && !turn.progress && !turn.error && index === turn.messageBlock} />;
          case 'advisor': return <AdvisorNotes key={`advisor:${block.card.id}`} card={block.card} memory={memory} onExpand={onExpand} />;
          case 'answers': return block.origin
            ? <AgentReceipt key={index} origin={block.origin} rows={block.rows} showOrigin />
            : <AnswerRows key={index} rows={block.rows} />;
          case 'subagent-batch': {
            const batch = agents.batches.get(block.batchId);
            return batch && <BatchCard key={`subagent:${batch.id}`} batch={batch} memory={memory} />;
          }
          case 'subagent-event': {
            const { event } = block;
            const agent = agents.agents.get(agentKey(event.turnId, event.agentId));
            return agent && <AgentMessage key={`subagent-message:${event.id}`} event={event} agent={agent} side="main" memory={memory} />;
          }
          case 'user': return <Fragment key={index}>
            {(turn.inputs || block.pendingInputs?.length) && <InputRecords chatId={chatId} inputs={turn.inputs} target={block.userEntry}
              pending={block.pendingInputs} thumbnails={turn.inputThumbnails} />}
            <UserMessage turnId={turn.id} blockIndex={index} text={block.text}
              inputs={inputReceipts(turn.inputs, block.userEntry) ?? block.pendingInputs}
              editable={editable && Boolean(block.userEntry)} draft={editing?.blockIndex === index ? editing : undefined}
              ready={editReady} submitting={editSubmitting} /></Fragment>;
          case 'compaction': {
            const label = block.tokensBefore !== undefined
              ? `已自动压缩上下文（压缩前 ${number.format(block.tokensBefore)} 词元）`
              : '已自动压缩上下文';
            return <div key={index} className={STREAM_COMPACTION} data-compaction="" role="separator" aria-label={label}>
              <span>{label}</span>
            </div>;
          }
        }
      })}
    </div>
    <AdvisorProgress summary={advisors} />
    {turn.error && <p className={STREAM_ERROR} role={latest ? 'status' : undefined}><CircleAlert size={16} /><span>{turn.error}</span></p>}
    {turnDiff && turnDiff.files.some(f => !f.path.startsWith('local://')) && <TurnDiffCard turnId={turn.id} review={turnDiff} memory={memory} />}
    {proposeTool && <PlanProposeCard
      title={(latest ? chatPlan?.review?.title ?? chatPlan?.title : undefined)
        || (typeof proposeTool.args.title === 'string' && proposeTool.args.title.trim()) || '计划草案'}
      filePath={(typeof proposeTool.args.path === 'string' && proposeTool.args.path)
        || (latest ? chatPlan?.review?.planFilePath ?? chatPlan?.planFilePath ?? chatPlan?.approvedPlanFilePath : undefined)}
      pending={Boolean(latest && chatPlan?.status === 'reviewing')} />}
    {finished && (hasText || hasGeneration || turn.usage || answerBranches) &&
      <Receipt turn={turn} hasText={hasText} hasReply={hasText || hasGeneration} answerBranches={answerBranches} />}
  </section>;
});
