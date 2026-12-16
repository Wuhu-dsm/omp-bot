import { Fragment, memo, useId, useMemo, useState } from 'react';
import { ChevronRight, CircleAlert, GitFork, ListChecks, ThumbsDown, ThumbsUp } from 'lucide-react';
import { generationRate, type Answer, type Chat, type Turn } from '../model';
import { useWorkbench } from '../store';
import { MarkdownBody } from '../components/markdown';
import { CopyButton } from '../components/markdown/copy';
import { Tooltip } from '../components/ui';
import { elapsed } from './tool-data';
import { ToolGroup, type TurnViewState } from './tool-group';
import { segments, shortNames } from './groups';
import { GeneratedImage } from './generated-image';
import { UserMessage } from './user-message';

const number = new Intl.NumberFormat('zh-CN');
const perSecond = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false });
const dollars = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 8 });
const rateDescription = '生成速度（含首字等待，不含工具执行或审批等待）';

/** 问答操作以此处为截止点，不把后续工具或正文混进问答副本。 */
function AnswerRows({ rows, turn, index }: {
  /** 已经送达的答案及审批结果。 */ rows: Answer[];
  /** 本次对话。 */ turn: Turn;
  /** 在本轮中的位置。 */ index: number;
}) {
  const fork = useWorkbench(s => s.fork);
  const vote = useWorkbench(s => s.vote);
  const [row] = rows;
  const reaction = turn.answerVotes?.[index];
  if (row.operation !== undefined) return <details className="dk-log dk-result">
    <summary>{row.title}　{row.text}<ChevronRight size={14} /></summary>
    <div className="dk-result-code"><code>{row.operation}</code></div>
  </details>;
  return <article className="dk-receipt stream-answers">
    <section><header><ListChecks size={15} />{rows.length} 个问题</header>
      <dl aria-label="提问与答复">{rows.map(({ title, text }, i) =>
        <div key={i}><dt>{title}</dt><dd className={text === '未作答' ? 'dk-unanswered' : undefined}>{text}</dd></div>)}</dl>
    </section>
    {turn.ended !== undefined && <footer className="dk-receipt-actions">
      <CopyButton label="复制问答" kind="answers" className="dk-icon" text={() => rows.map(r => `${r.title}\n${r.text}`).join('\n\n')} />
      <Tooltip text="从此处分支"><button className="dk-icon" aria-label="从问答处分支" onClick={() => fork(turn.id, index)}><GitFork size={15} /></button></Tooltip>
      <Tooltip text="点赞"><button className="dk-icon" aria-label="点赞" aria-pressed={reaction === 'up'} onClick={() => vote(turn.id, 'up', index)}><ThumbsUp size={15} /></button></Tooltip>
      <Tooltip text="点踩"><button className="dk-icon" aria-label="点踩" aria-pressed={reaction === 'down'} onClick={() => vote(turn.id, 'down', index)}><ThumbsDown size={15} /></button></Tooltip>
      <time>{new Date(turn.ended).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</time>
    </footer>}
  </article>;
}

function Receipt({ turn, hasText }: { /** 完整轮次与真用量。 */ turn: Turn; /** 存在可复制的助手原文。 */ hasText: boolean }) {
  const fork = useWorkbench(s => s.fork);
  const vote = useWorkbench(s => s.vote);
  const rate = generationRate(turn);
  const formattedRate = rate === undefined ? undefined : perSecond.format(rate);
  return <footer className="stream-footer">
    {(hasText || turn.blocks.some(b => b.kind === 'tool' && b.tool.generatedImages?.length)) && <div className="stream-actions" role="group" aria-label="回复操作">
      {hasText && <CopyButton label="复制回复" kind="reply" text={() => turn.blocks.flatMap(block => block.kind === 'text' ? [block.text] : []).join('\n\n')} />}
      <Tooltip text="点赞"><button type="button" data-action="like" aria-label="点赞" aria-pressed={turn.vote === 'up'}
        onClick={() => vote(turn.id, 'up')}><ThumbsUp size={16} /></button></Tooltip>
      <Tooltip text="点踩"><button type="button" data-action="dislike" aria-label="点踩" aria-pressed={turn.vote === 'down'}
        onClick={() => vote(turn.id, 'down')}><ThumbsDown size={16} /></button></Tooltip>
      <Tooltip text="从此处分支"><button type="button" data-action="fork" aria-label="从此处分支"
        onClick={() => fork(turn.id)}><GitFork size={16} /></button></Tooltip>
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
  /** 数据层提供的整轮投影。 */ turn: Turn;
  /** 实时投影中有等待交互。 */ pending: boolean;
  /** 是否为时间线最新的一轮。 */ latest: boolean;
  /** 虚拟行卸载不重置本轮手动操作。 */ memory: TurnViewState;
  /** 是否能打开新的历史编辑。 */ editable: boolean;
  /** 仅属于本轮的历史编辑稿。 */ editing?: Chat['editing'];
  /** 当前编辑能否提交。 */ editReady: boolean;
  /** 当前编辑正在等待写入回执。 */ editSubmitting: boolean;
}

/** 同一轮的正文、工具和结算共用原位时间线。 */
export const TurnView = memo(function TurnView({ chatId, turn, pending, latest, memory, editable, editing, editReady, editSubmitting }: Props) {
  const [history, setHistory] = useState(memory.historyOpen);
  const flowId = useId();
  const ended = turn.ended;
  const finished = ended !== undefined;
  const parts = useMemo(() => segments(turn.blocks), [turn.blocks]);
  const names = useMemo(() => shortNames(turn.blocks), [turn.blocks]);
  const last = parts.at(-1);
  const hasTools = parts.some(part => part.kind === 'group');
  const hasText = parts.some(part => part.kind === 'reply' && part.block.kind === 'text');
  const hasGeneration = parts.some(part => part.kind === 'group' && part.image?.generatedImages?.length);
  const stage = finished ? 'done' : hasText || hasGeneration ? 'answer' : 'work';
  const duration = finished && turn.started > 0 && ended > turn.started ? `用时 ${elapsed(turn.started, ended)}` : undefined;
  const receipt = hasText || hasGeneration || turn.usage;
  // 审批回执可能排在调用后方，获准后生成中的组仍持有整轮计时。
  const tail = last?.kind === 'reply' && last.block.kind === 'answers' ? parts.at(-2) : last;
  const activeGroup = tail?.kind === 'group' && (tail.image ? tail.image.status === 'running' : tail === last) ? tail : undefined;
  const prompt = !finished && !turn.error && !activeGroup &&
    (pending || !last || turn.progress && (last.kind === 'reply' || turn.progress.kind !== 'waiting'));

  return <section className="stream-turn" data-turn={turn.id} data-stage={stage} data-latest={latest ? '' : undefined}>
    {turn.user && <UserMessage turnId={turn.id} text={turn.user} editable={editable && Boolean(turn.userEntry)}
      draft={editing?.blockIndex === undefined ? editing?.text : undefined} ready={editReady} submitting={editSubmitting} />}
    {finished && <div className="stream-head desktop-stream-receipt">
      {hasTools ? <Tooltip text={history ? '收起执行记录' : '查看执行记录'}>
        <button type="button" className="stream-duration" aria-controls={flowId} aria-expanded={history}
          onClick={() => { memory.historyOpen = !history; setHistory(!history); }}>
          {duration ? <time>{duration}</time> : <span>执行记录</span>}<ChevronRight size={14} />
        </button>
      </Tooltip> : duration && <time>{duration}</time>}
    </div>}
    <div id={flowId} className="mixed-flow" tabIndex={-1}>
      {parts.map(part => {
        if (part.kind === 'group') {
          const active = !finished && part === activeGroup;
          return <Fragment key={`group:${part.id}`}>
            {(!finished || history) && <ToolGroup chatId={chatId} tools={part.tools} names={names}
              memory={memory} live={!finished} started={active ? turn.started : undefined}
              progress={active ? turn.progress : undefined} pending={active && pending} />}
            {part.image && <GeneratedImage key={part.image.id} chatId={chatId} tool={part.image}
              finished={finished} stopped={turn.error === '已停止'} />}
          </Fragment>;
        }
        const { block, index } = part;
        switch (block.kind) {
          case 'text': return <MarkdownBody key={index} text={block.text} live={memory.live}
            streaming={!finished && !pending && !turn.progress && !turn.error && part === last} />;
          case 'answers': return <AnswerRows key={index} rows={block.rows} turn={turn} index={index} />;
          case 'user': return <UserMessage key={index} turnId={turn.id} blockIndex={index} text={block.text}
            editable={editable && Boolean(block.userEntry)} draft={editing?.blockIndex === index ? editing.text : undefined}
            ready={editReady} submitting={editSubmitting} />;
        }
      })}
      {prompt && <ToolGroup chatId={chatId} tools={[]} names={names} memory={memory} live
        started={turn.started} progress={turn.progress} pending={pending} />}
    </div>
    {turn.error && <p className="stream-error" role={latest ? 'status' : undefined}><CircleAlert size={16} /><span>{turn.error}</span></p>}
    {finished && receipt && <Receipt turn={turn} hasText={hasText} />}
  </section>;
});
