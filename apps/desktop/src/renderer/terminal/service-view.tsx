/** 后台项目服务极简只读输出视图（命令条 + 复制 + 行号 ANSI 日志 + 二次确认停止服务）。 */
import { AlertTriangle, Square } from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import type { ServiceItem } from '@omp-bot/protocol';
import { CopyButton } from '../components/markdown/copy';
import { HighlightedText } from '../components/markdown/syntax';
import { Dialog, LoadingState, message } from '../components/ui';
import { ServiceImpact } from '../jobs/job-details';
import { useWorkbench } from '../store';
import { TerminalBuffer, type TerminalLine } from '../stream/terminal-buffer';

interface ServiceViewProps {
  /** 归属会话标识。 */ chatId: string;
  /** Worker 纪元号。 */ runtimeEpoch: number;
  /** 当前展示的后台服务快照。 */ service: ServiceItem;
  /** 停止成功后回调刷新目录。 */ onStopped?(): void;
}

const POLL_INTERVAL_MS = 600;

/** 极简只读后台服务输出页：无输入、无重启、无模式切换，仅支持查看实时输出与确认停止。 */
export function ServiceOutputView({ chatId, runtimeEpoch, service, onStopped }: ServiceViewProps) {
  const client = useWorkbench(s => s.client);
  const [liveService, setLiveService] = useState<ServiceItem>(service);
  const [command, setCommand] = useState<string | undefined>(service.command);
  const [rawText, setRawText] = useState('');
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [stopping, setStopping] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const [lines, setLines] = useState<readonly TerminalLine[]>([]);
  const parserRef = useRef<TerminalBuffer | null>(null);
  const running = liveService.status === 'running' || liveService.status === 'starting';
  const runningRef = useRef(running);
  runningRef.current = running;

  useEffect(() => {
    setLiveService(prev => prev.id === service.id && prev.generation === service.generation ? { ...prev, ...service } : service);
    if (service.command) setCommand(service.command);
  }, [service]);

  useEffect(() => {
    let frame = 0;
    const buffer = new TerminalBuffer(() => {
      if (!frame) {
        frame = window.requestAnimationFrame(() => {
          frame = 0;
          setLines(buffer.read(runningRef.current).lines);
        });
      }
    });
    parserRef.current = buffer;
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      buffer.dispose();
      parserRef.current = null;
    };
  }, [service.id, service.generation]);

  useEffect(() => {
    if (!rawText) {
      setLines([]);
      return;
    }
    parserRef.current?.update(rawText);
  }, [rawText]);

  useEffect(() => {
    let active = true;
    let cursor: number | undefined;
    let accumulated = '';
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async (initial: boolean) => {
      try {
        const res = await client.host.readProjectServiceLogs(chatId, runtimeEpoch, {
          serviceId: service.id,
          generation: service.generation,
          ...(initial ? { lines: 400 } : {}),
          ...(cursor !== undefined ? { cursor } : {}),
        });
        if (!active) return;
        setLoading(false);
        if (res.status === 'ready') {
          setNote(undefined);
          if (res.service) setLiveService(res.service);
          if (res.command) setCommand(res.command);
          if (typeof res.cursor === 'number') cursor = res.cursor;
          if (res.text) {
            accumulated = initial ? res.text : accumulated + res.text;
            setRawText(accumulated);
          } else if (initial) {
            setRawText('');
          }
          const stillActive = res.service
            ? res.service.status === 'running' || res.service.status === 'starting'
            : service.status === 'running' || service.status === 'starting';
          if (stillActive) timer = setTimeout(() => void poll(false), POLL_INTERVAL_MS);
        } else if (res.status === 'inactive') {
          setNote('会话已离线，无法继续读取实时输出。');
        } else if (res.status === 'not_found' || res.status === 'changed') {
          setLiveService(prev => ({ ...prev, status: 'stopped', canStop: undefined }));
          setNote('该服务已结束或实例已变更。');
        } else {
          setNote('暂时无法读取服务日志，稍后自动重试。');
          timer = setTimeout(() => void poll(initial), 1800);
        }
      } catch {
        if (!active) return;
        setLoading(false);
        setNote('读取服务输出失败。');
      }
    };

    void poll(true);
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [chatId, client.host, runtimeEpoch, service.generation, service.id, service.status]);

  useEffect(() => {
    const area = scrollRef.current;
    if (area && followRef.current) area.scrollTop = area.scrollHeight;
  }, [lines]);

  async function confirmStop() {
    setStopping(true);
    try {
      const result = await client.host.stopProjectService(chatId, runtimeEpoch, liveService);
      setConfirming(false);
      if (result.outcome === 'stopped') {
        setLiveService(prev => ({ ...prev, status: 'stopped', canStop: undefined }));
        message.success(`已停止后台服务「${liveService.name}」`);
        onStopped?.();
      } else if (result.outcome === 'changed') {
        message.warning('服务状态或租约已变化，请重新核对');
      } else {
        message.error('未能停止该后台服务');
      }
    } catch {
      message.error('停止后台服务失败');
    } finally {
      setStopping(false);
    }
  }

  return <div className="term-service-pane" data-service-output-pane={liveService.id}>
    <div className="term-subbar">
      <div className="term-sub-left">
        <span className="term-sub-title">后台服务输出</span>
        <span className="term-pill" data-state={running ? 'running' : 'stopped'}>
          {running ? '只读 · 退出应用时自动停止' : liveService.exitCode !== undefined ? `已停止 · 退出码 ${liveService.exitCode}` : '已停止'}
        </span>
      </div>
      {running && liveService.canStop && <button type="button" className="term-danger-btn" data-service-output-stop
        disabled={stopping} onClick={() => setConfirming(true)}>
        <Square size={11} aria-hidden="true" /><span>停止服务</span>
      </button>}
    </div>
    {command && <div className="term-cmdbar" data-service-output-command>
      <code title={command}><HighlightedText text={command} language="bash" /></code>
      <CopyButton className="term-copy-btn" kind="service-command" text={() => command} label="复制命令" showLabel />
    </div>}
    <div className="term-service-log" ref={scrollRef} tabIndex={0} aria-label="后台服务只读日志" onScroll={() => {
      const area = scrollRef.current;
      if (area) followRef.current = area.scrollHeight - area.scrollTop - area.clientHeight <= 16;
    }}>
      {loading && <LoadingState variant="inline" className="term-log-note" label="正在读取后台服务输出…" />}
      {!loading && !lines.length && !note && <p className="term-log-note">暂无输出内容，正在监听后台日志…</p>}
      {lines.map((line, idx) => <div className="term-log-row" key={line.id}>
        <span className="term-log-ln" aria-hidden="true">{idx + 1}</span>
        <span className="term-log-text">{line.runs.length ? line.runs.map((run, rIdx) => (
          run.cursor ? null : run.style ? <span key={rIdx} style={run.style}>{run.text}</span> : <Fragment key={rIdx}>{run.text}</Fragment>
        )) : '\u00a0'}</span>
      </div>)}
      {note && <p className="term-log-note" role="status">{note}</p>}
    </div>
    <div className="term-footbar">
      <span>只读模式：关闭此标签仅关闭查看，不停止后台服务；退出桌面端时自动清理。</span>
    </div>
    <Dialog.Root open={confirming} onOpenChange={open => { if (!open) setConfirming(false); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="sa-confirm-overlay" />
        <Dialog.Content className="sa-confirm" onOpenAutoFocus={e => { e.preventDefault(); cancelBtnRef.current?.focus(); }}>
          <Dialog.Title className="term-confirm-title"><AlertTriangle size={16} aria-hidden="true" />停止后台服务？</Dialog.Title>
          <Dialog.Description>停止「{liveService.name}」会立即结束对应后台进程，不再响应当前项目的后台请求。</Dialog.Description>
          <ServiceImpact item={liveService} />
          <div className="sa-confirm-actions">
            <button ref={cancelBtnRef} type="button" onClick={() => setConfirming(false)}>取消</button>
            <button type="button" className="sa-confirm-danger" data-service-output-confirm disabled={stopping}
              onClick={() => void confirmStop()}>确认停止</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </div>;
}
