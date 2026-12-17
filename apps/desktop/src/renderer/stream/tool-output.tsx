import { Fragment, memo, useEffect, useLayoutEffect, useRef, useState, type UIEventHandler } from 'react';
import { ArrowDown } from 'lucide-react';
import { CopyButton } from '../components/markdown/copy';
import { Tooltip } from '../components/ui';
import { cn } from '../lib/cn';
import { useDemandScrollbar } from './scrollbar';
import { TerminalBuffer, terminalText, type TerminalLine } from './terminal-buffer';
import {
  TERM_CARET_CLASS,
  TOOL_OUTPUT_BASE_CLASS,
  TOOL_OUTPUT_COPY_CLASS,
  TOOL_OUTPUT_DOWN_CLASS,
  TOOL_OUTPUT_EMPTY_CLASS,
  TOOL_OUTPUT_SHELL_CLASS,
  TOOL_OUTPUT_SHELL_EMPTY_DONE_CLASS,
  TOOL_OUTPUT_SHELL_EMPTY_RUNNING_CLASS,
  TOOL_OUTPUT_SHELL_RUNNING_CLASS,
  TOOL_OUTPUT_WRAP_CLASS,
} from './tool.styles';

const noLines: TerminalLine[] = [];

const OutputLine = memo(function OutputLine({ line, isFirst }: {
  /** 终端解析的物理行。 */ line: TerminalLine;
  /** 历史首行不带前导换行。 */ isFirst: boolean;
}) {
  return <Fragment>
    {!isFirst && !line.wrapped && '\n'}
    <span>{line.runs.map((run, index) => run.cursor ? <i className={TERM_CARET_CLASS} aria-hidden="true" key={index} />
      : run.style ? <span style={run.style} key={index}>{run.text}</span> : <Fragment key={index}>{run.text}</Fragment>)}</span>
  </Fragment>;
});

interface OutputProps {
  /** 来自真实工具事件的累计输出。 */ text: string;
  /** Bash 需要解析控制序列，Eval 等其余工具按纯文本展示。 */ shell: boolean;
  /** 尚未收到结束事件。 */ running: boolean;
}

/** 只读输出独立滚动；读者上滚时不随追加跳动。 */
export function ToolOutput({ text, shell, running }: OutputProps) {
  const [{ lines, nextLine }, setTerminal] = useState({ lines: noLines, nextLine: false });
  const [following, setFollowing] = useState(true);
  const follow = useRef(true);
  const output = useRef<HTMLPreElement>(null);
  const scrollbar = useDemandScrollbar<HTMLPreElement>(14);
  const parser = useRef<TerminalBuffer>(null);
  const render = useRef<() => void>(null);
  const live = useRef(running);

  useLayoutEffect(() => { live.current = running; }, [running]);
  useEffect(() => {
    if (!shell) return;
    let frame = 0;
    const buffer = new TerminalBuffer(() => {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        setTerminal(buffer.read(live.current));
      });
    });
    parser.current = buffer;
    render.current = () => setTerminal(buffer.read(live.current));
    return () => {
      cancelAnimationFrame(frame);
      buffer.dispose();
      parser.current = null;
      render.current = null;
    };
  }, [shell]);
  useEffect(() => { parser.current?.update(text); }, [text]);
  useEffect(() => { if (!running) render.current?.(); }, [running]);

  useLayoutEffect(() => {
    const element = output.current;
    if (follow.current && element) element.scrollTop = element.scrollHeight;
  });

  const empty = shell ? !lines.length : !text;
  const copy = () => shell ? terminalText(lines) : text;
  const onScroll: UIEventHandler<HTMLPreElement> = event => {
    scrollbar.onScroll(event);
    const element = output.current;
    if (!element) return;
    const atEnd = element.scrollHeight - element.clientHeight - element.scrollTop <= 3;
    follow.current = atEnd;
    setFollowing(atEnd);
  };
  const toEnd = () => {
    const element = output.current;
    follow.current = true;
    setFollowing(true);
    if (element) element.scrollTop = element.scrollHeight;
  };

  const outputClass = cn(
    TOOL_OUTPUT_BASE_CLASS,
    shell && TOOL_OUTPUT_SHELL_CLASS,
    shell && running && TOOL_OUTPUT_SHELL_RUNNING_CLASS,
    empty && (shell ? (running ? TOOL_OUTPUT_SHELL_EMPTY_RUNNING_CLASS : TOOL_OUTPUT_SHELL_EMPTY_DONE_CLASS) : TOOL_OUTPUT_EMPTY_CLASS),
  );

  return <div className={TOOL_OUTPUT_WRAP_CLASS} data-more={!following ? '' : undefined}>
    <pre ref={output} tabIndex={0} className={outputClass} aria-label="执行输出"
      data-next-line={nextLine ? '' : undefined}
      onWheel={scrollbar.onWheel} onTouchMove={scrollbar.onTouchMove} onKeyDown={scrollbar.onKeyDown}
      onPointerMove={scrollbar.onPointerMove} onPointerDown={scrollbar.onPointerDown} onPointerLeave={scrollbar.onPointerLeave}
      onScroll={onScroll} style={{ overflowAnchor: following ? 'none' : 'auto' }}>
      {shell ? lines.map((line, index) => <OutputLine key={line.id} line={line} isFirst={index === 0} />)
        : text || (running ? '等待输出…' : '无输出')}
    </pre>
    {!empty && <CopyButton text={copy} label="复制输出" className={TOOL_OUTPUT_COPY_CLASS} kind="output" />}
    {!following && <Tooltip text="回到输出底部"><button type="button" className={TOOL_OUTPUT_DOWN_CLASS}
      aria-label="回到输出底部" onClick={toEnd}><ArrowDown size={15} /></button></Tooltip>}
  </div>;
}
