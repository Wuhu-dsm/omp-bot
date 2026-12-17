import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, Pause } from 'lucide-react';
import { cn } from '../lib/cn';
import {
  JOB_CARD, JOB_LINE_NUMBER, JOB_OUTPUT_EMPTY, JOB_OUTPUT_HEAD, JOB_OUTPUT_NOTE, JOB_OUTPUT_TEXT, JOB_TEXT_BUTTON,
} from './styles';

interface OutputProps {
  /** 仅 Worker 授权提供的脱敏尾部。 */ tail?: string;
  /** SDK 能证明的首行原始行号。 */ firstLine?: number;
  /** 有部分内容未能纳入此尾部。 */ truncated?: boolean;
  /** 还可能收到新的输出。 */ running: boolean;
}

/** 暂停时保留正在阅读的尾部快照，即使 Worker 的滚动缓冲区丢弃早期行。 */
export function JobOutput({ tail, firstLine, truncated, running }: OutputProps) {
  const scroll = useRef<HTMLPreElement>(null);
  const [reading, setReading] = useState<Pick<OutputProps, 'tail' | 'firstLine' | 'truncated'>>();
  const displayedTail = reading ? reading.tail : tail;
  const displayedFirst = reading ? reading.firstLine : firstLine;
  const clipped = reading ? reading.truncated : truncated;
  const following = !reading;
  const lines = useMemo(() => displayedTail ? displayedTail.split(/\r\n|\n/) : [], [displayedTail]);
  const digits = displayedFirst === undefined ? 1 : String(displayedFirst + Math.max(0, lines.length - 1)).length;

  useLayoutEffect(() => {
    if (following && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [following, displayedTail, displayedFirst]);

  function pause() {
    setReading({ tail, firstLine, truncated });
  }

  return <section className={cn('job-output-card', JOB_CARD)} aria-label="命令输出">
    <div className={JOB_OUTPUT_HEAD}>
      <h3>命令输出</h3>
      {following ? <button type="button" className={JOB_TEXT_BUTTON} disabled={!displayedTail || !running}
        onClick={pause}><Pause size={13} />暂停跟随</button>
        : <button type="button" className={JOB_TEXT_BUTTON} data-job-follow onClick={() => setReading(undefined)}>
          <ArrowDownToLine size={14} />回到最新</button>}
    </div>
    {clipped && <p className={JOB_OUTPUT_NOTE} data-job-truncated>较早的输出已截断{displayedFirst === undefined && '，原始行号不可用'}。</p>}
    {!clipped && displayedTail && displayedFirst === undefined && <p className={JOB_OUTPUT_NOTE}>原始行号不可用。</p>}
    {!following && <p className={JOB_OUTPUT_NOTE}>已暂停跟随，保留当前阅读位置。</p>}
    <pre ref={scroll} tabIndex={0} className={JOB_OUTPUT_TEXT} aria-label="可滚动的命令输出"
      data-job-output data-following={following ? 'true' : 'false'} onScroll={event => {
        const el = event.currentTarget;
        if (running && following && el.scrollHeight - el.scrollTop - el.clientHeight > 12) pause();
      }}>
      {lines.length ? lines.map((line, index) => {
        const number = displayedFirst === undefined ? undefined : displayedFirst + index;
        return <span key={number ?? index} data-job-line={number}>{index !== 0 && '\n'}<span className={JOB_LINE_NUMBER}
          aria-hidden="true" style={{ minWidth: `${digits}ch` }}>{number ?? '·'}</span><span data-job-line-text>{line}</span></span>;
      }) : <span className={JOB_OUTPUT_EMPTY}>{displayedTail === undefined
        ? '暂无可用输出。' : running ? '等待命令输出…' : '没有输出。'}</span>}
    </pre>
  </section>;
}
