import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, CircleAlert, GitFork, ListChecks, ThumbsDown, ThumbsUp } from 'lucide-react';
import type { Answer, Block, Turn } from '../model';
import { useWorkbench } from '../store';
import { MarkdownBody } from '../components/markdown';
import { CopyButton } from '../components/markdown/copy';
import { fileInfo } from '../components/markdown/syntax';
import { Tooltip } from '../components/ui';
import { elapsed, toolInfo } from './tool-data';
import { ToolRow } from './tool-row';
import { GeneratedImage } from './generated-image';

export interface TurnViewState {
  /** 完成后的执行记录是否展开。 */ historyOpen: boolean;
  /** 正文前的执行区是否展开。 */ workOpen: boolean;
  /** 显式修改的工具详情展开状态。 */ disclosures: Map<string, boolean>;
  /** 本窗口内曾经实时渲染，保留 Markdown 的增量节点结构。 */ live: boolean;
}

type Activity = Extract<Block, { kind: 'tool' }>;
const number = new Intl.NumberFormat('zh-CN');
const dollars = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 8 });

function ProgressHeader({ turn, visible, pending, onToggle, listId, current }: {
  /** 当前轮的起始、思考时间。 */ turn: Turn;
  /** 列表是否展开。 */ visible: boolean;
  /** 是否有实际等待处理的交互。 */ pending: boolean;
  /** 手动切换执行区。 */ onToggle(): void;
  /** 被控制的列表标识。 */ listId: string;
  /** 最新活动摘要。 */ current?: Activity;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, []);
  const work = current?.tool.status === 'running' ? toolInfo(current.tool) : undefined;
  const stage = pending ? '等待你的答复' : work ? work.verb : turn.thinking !== undefined ? '正在处理' : '等待回复';
  const duration = elapsed(turn.started, now);
  return <>
    <div className="stream-head">
      <button type="button" className="stream-toggle" aria-controls={listId} aria-expanded={visible} onClick={onToggle}>
        <span>{stage}</span><time>{duration}</time><ChevronDown size={15} />
      </button>
    </div>
    {turn.thinking !== undefined && <div className="stream-thinking"><span>思考中</span><time>{elapsed(turn.thinking, now)}</time></div>}
  </>;
}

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
}

/** 同一轮的正文、工具和结算共用原位时间线。 */
export const TurnView = memo(function TurnView({ chatId, turn, pending, latest, memory }: Props) {
  const [history, setHistory] = useState(memory.historyOpen);
  const [work, setWork] = useState(memory.workOpen);
  const wrapper = useRef<HTMLElement>(null);
  const toolArea = useRef<HTMLDivElement>(null);
  const workId = useId();
  const flowId = useId();
  const ended = turn.ended;
  const finished = ended !== undefined;
  const lastText = turn.blocks.findLastIndex(block => block.kind === 'text' && block.text.length > 0);
  const hasText = lastText >= 0;
  // 图片是回复的一部分，不放入可折叠的执行区。
  const hasGeneration = turn.blocks.some(block => block.kind === 'tool' && block.tool.name === 'generate_image');
  const tools = turn.blocks.filter((block): block is Activity => block.kind === 'tool' && block.tool.name !== 'generate_image');
  const current = tools.findLast(block => block.tool.status === 'running') ?? tools.at(-1);
  const stage = finished ? 'done' : hasText || hasGeneration ? 'answer' : 'work';
  const progress = stage === 'work';
  const duration = finished && turn.started > 0 && ended > turn.started ? `用时 ${elapsed(turn.started, ended)}` : undefined;
  const receipt = hasText || hasGeneration || turn.usage;

  function toggle(key: 'workOpen' | 'historyOpen') {
    memory[key] = !memory[key];
    if (key === 'workOpen') setWork(memory[key]);
    else setHistory(memory[key]);
  }

  useLayoutEffect(() => {
    const focus = document.activeElement;
    const section = wrapper.current;
    if (section?.contains(focus) && focus?.closest('[inert]')) {
      (section.querySelector<HTMLElement>('.stream-duration, .stream-toggle') ?? toolArea.current)
        ?.focus({ preventScroll: true });
    }
  }, [lastText, finished, history, work]);

  return <section ref={wrapper} className="stream-turn" data-turn={turn.id} data-stage={stage} data-latest={latest ? '' : undefined}>
    {turn.user && <div className="stream-user">{turn.user}</div>}
    {progress ? <ProgressHeader turn={turn} pending={pending} visible={work} listId={workId} current={current} onToggle={() => toggle('workOpen')} />
      : <div className="stream-head desktop-stream-receipt">
        {finished && (tools.length ? <Tooltip text={history ? '收起执行记录' : '查看执行记录'}>
          <button type="button" className="stream-duration" aria-controls={flowId} aria-expanded={history}
            onClick={() => toggle('historyOpen')}>{duration ? <time>{duration}</time> : <span>执行记录</span>}<ChevronRight size={14} /></button>
        </Tooltip> : duration && !hasGeneration && <time>{duration}</time>)}
      </div>}
    <div id={workId} className="stream-fold stream-plan" inert={!progress || !work}>
      <div>{progress && work && tools.length > 0 && <ol aria-label="任务进度">{tools.map(({ tool }) => {
        const info = toolInfo(tool);
        const task = info.path ? fileInfo(info.path).name : info.detail;
        return <li key={tool.id} data-state={info.state === 'success' ? 'done' : info.state}
          aria-current={info.state === 'running' ? 'step' : undefined}>
          <i aria-hidden="true">{info.state === 'error' ? <CircleAlert size={14} /> : <Check size={14} />}</i>
          <span>{info.verb} {task}</span>
        </li>;
      })}</ol>}</div>
    </div>
    <div ref={toolArea} id={flowId} className="mixed-flow" tabIndex={-1}>
      {turn.blocks.map((block, index) => {
        switch (block.kind) {
          case 'tool':
            if (block.tool.name === 'generate_image') {
              return <GeneratedImage key={block.tool.id} chatId={chatId} tool={block.tool}
                finished={finished} stopped={turn.error === '已停止'} />;
            }
            return <ToolRow key={block.tool.id} chatId={chatId} tool={block.tool} live={!finished}
              disclosures={memory.disclosures} visible={finished ? history : progress ? work : index > lastText} />;
          case 'text':
            return block.text && <MarkdownBody key={index} text={block.text} live={memory.live}
              streaming={!finished && index === turn.blocks.length - 1} />;
          case 'answers': return <AnswerRows key={index} rows={block.rows} turn={turn} index={index} />;
          case 'user': return <div className="stream-user stream-steer" key={index}>{block.text}</div>;
        }
      })}
    </div>
    {turn.error && <p className="stream-error" role={latest ? 'status' : undefined}><CircleAlert size={16} /><span>{turn.error}</span></p>}
    {finished && receipt && <Receipt turn={turn} hasText={hasText} />}
  </section>;
});
