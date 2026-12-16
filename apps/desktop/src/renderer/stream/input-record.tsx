/** 用户手动发出的命令与附件不属于模型工具调用。 */
import { useLayoutEffect, useRef } from 'react';
import { Check, ChevronRight, CircleAlert, File, Film, Folder, Image, LockKeyhole, MessageSquare, Music, Square, Terminal, Text } from 'lucide-react';
import type { LocalShellFact, TurnSettlement, UserEntryTarget } from '@omp-bot/protocol';
import { CopyButton } from '../components/markdown/copy';
import { elapsed } from './tool-data';
import './input-record.css';

const outcomes = { running: '运行中', succeeded: '已完成', failed: '执行失败', stopped: '已停止' };
const kinds = { image: Image, video: Film, audio: Music, file: File, folder: Folder, paste: Text };
const modes = { original: '原生媒体', preview: '媒体预览', reference: '仅发送引用', inline: '随正文发送' };

/** 按实际用户条目显示投递形式，热态与历史使用同一份结算。 */
export function InputRecords({ inputs, target }: {
  /** 本轮已核实附件。 */ inputs?: TurnSettlement['inputs'];
  /** 当前消息的实际锚点。 */ target?: UserEntryTarget;
}) {
  const items = inputs?.find(input => input.entryId === target)?.items;
  if (!items?.length) return null;
  return <div className="sent-assets" aria-label="已发送的附件">{items.map(({ kind, name, delivery, ref }, i) => {
    const Icon = kinds[kind];
    return <div key={i} data-input-asset={kind} title={ref ? `${name} · ${ref}` : name}>
      <Icon aria-hidden="true" size={15} /><span>{name}</span><small>{modes[delivery]}</small>
    </div>;
  })}</div>;
}

/** 仅在跟随输出尾部时自动滚动，用户可随时停留查看上文。 */
export function ShellRecord({ fact, error }: {
  /** 属于原命令的执行快照。 */ fact: LocalShellFact;
  /** 落盘或启动阶段的失败。 */ error?: string;
}) {
  const output = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    const node = output.current;
    if (node && follow.current && node.scrollHeight > node.clientHeight) node.scrollTop = node.scrollHeight;
  }, [fact.output]);
  const privateRun = fact.mode === 'private';
  const Mark = privateRun ? LockKeyhole : MessageSquare;
  const Status = fact.status === 'succeeded' ? Check : fact.status === 'failed' ? CircleAlert : fact.status === 'stopped' ? Square : Terminal;
  return <article className="local-run" data-status={fact.status} data-local-shell={fact.mode}>
    <header><Terminal size={16} aria-hidden="true" /><strong>本地运行</strong>
      <span title={fact.cwd} dir="auto">{fact.cwd}</span>
      <small><Mark size={13} aria-hidden="true" />{privateRun ? '仅自己可见' : '结果会发给模型'}</small>
    </header>
    <div className="local-command"><ChevronRight size={16} aria-hidden="true" /><code>{fact.command}</code>
      <CopyButton label="复制命令" kind="command" text={() => fact.command} /></div>
    {!!fact.output && <pre ref={output} tabIndex={0} aria-label="命令输出" onScroll={({ currentTarget: node }) => {
      follow.current = node.scrollHeight - node.clientHeight - node.scrollTop <= 4;
    }}>{fact.output}</pre>}
    {error && error !== '已停止' && <p role="alert">{error}</p>}
    <footer><span role="status"><Status size={14} aria-hidden="true" />{outcomes[fact.status]}</span>
      {fact.exitCode !== undefined && <span>退出码 {fact.exitCode}</span>}
      {fact.ended !== undefined && <time>{elapsed(fact.started, fact.ended)}</time>}
      {fact.truncated && <span>部分输出已截断</span>}
      {fact.output && <CopyButton label="复制输出" kind="output" text={() => fact.output} />}
    </footer>
  </article>;
}
