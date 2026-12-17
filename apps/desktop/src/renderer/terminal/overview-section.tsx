/** 概览内常驻「终端」新建入口与极简「后台服务」快捷只读/停止行。 */
import { AlertTriangle, SquareTerminal } from 'lucide-react';
import { useRef, useState } from 'react';
import type { ServiceDirectory, ServiceItem } from '@omp-bot/protocol';
import { Dialog, message, Tooltip } from '../components/ui';
import { ServiceImpact } from '../jobs/job-details';
import type { Chat } from '../model';
import { useWorkbench } from '../store';
import { useTerminalStore } from './state';
import {
  OVERVIEW_COUNT_CLASS, OVERVIEW_ROSTER_BTN_CLASS, OVERVIEW_SERVICES_HEAD_CLASS,
  OVERVIEW_SERVICES_LIST_CLASS, OVERVIEW_SERVICE_GLYPH_CLASS, OVERVIEW_SERVICE_OPEN_CLASS,
  OVERVIEW_SERVICE_ROW_CLASS, OVERVIEW_SERVICE_STOP_CLASS, TERM_CONFIRM_ACTIONS_CLASS,
  TERM_CONFIRM_CANCEL_CLASS, TERM_CONFIRM_CONTENT_CLASS, TERM_CONFIRM_DANGER_CLASS,
  TERM_CONFIRM_OVERLAY_CLASS, TERM_CONFIRM_TITLE_CLASS,
} from './styles';

interface TerminalOverviewProps {
  /** 当前会话对象。 */ chat: Chat;
  /** 后台服务目录（若已就绪）。 */ services?: ServiceDirectory;
  /** 触发打开右侧终端抽屉。 */ onOpenTerminal(source: HTMLElement): void;
  /** 停止服务后回调刷新。 */ onServiceStopped?(): void;
}

/** 概览顶部常驻「终端」项（每次点击即新建独立本机终端标签）与轻量后台服务行。 */
export function TerminalOverviewSection({ chat, services, onOpenTerminal, onServiceStopped }: TerminalOverviewProps) {
  const client = useWorkbench(s => s.client);
  const localCount = useTerminalStore(s => (s.sessions[chat.id]?.tabs.filter(t => t.kind === 'local').length ?? 0));
  const openNewLocal = useTerminalStore(s => s.openNewLocal);
  const openServiceTab = useTerminalStore(s => s.openServiceTab);
  const [pendingStop, setPendingStop] = useState<ServiceItem>();
  const [stopping, setStopping] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const runningServices = services?.status === 'ready'
    ? services.items.filter(item => item.status === 'running' || item.status === 'starting')
    : [];

  async function confirmStop() {
    if (!pendingStop || chat.tab?.runtimeEpoch === undefined) return;
    setStopping(true);
    try {
      const res = await client.host.stopProjectService(chat.id, chat.tab.runtimeEpoch, pendingStop);
      if (res.outcome === 'stopped') {
        message.success(`已停止后台服务「${pendingStop.name}」`);
        setPendingStop(undefined);
        onServiceStopped?.();
      } else if (res.outcome === 'changed') {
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

  return <>
    <section className="overview-terminal" data-overview-terminal>
      <button type="button" className={OVERVIEW_ROSTER_BTN_CLASS} data-overview-terminal-btn
        aria-label={localCount ? `新建终端（已有 ${localCount} 个本机终端）` : '新建终端'}
        title="点击新建一个本机终端标签"
        onClick={event => {
          const target = event.currentTarget;
          void openNewLocal(client, chat.id, chat.cwd).then(tab => {
            if (tab) onOpenTerminal(target);
          });
        }}>
        <SquareTerminal size={15} aria-hidden="true" />
        <span>终端</span>
        {localCount > 0 && <span className={OVERVIEW_COUNT_CLASS} data-overview-terminal-count>{localCount}</span>}
      </button>
    </section>

    {runningServices.length > 0 && <section className="overview-services" data-overview-services aria-label="后台服务">
      <div className={OVERVIEW_SERVICES_HEAD_CLASS}>
        <span>后台服务</span>
        <span className={OVERVIEW_COUNT_CLASS}>{runningServices.length}</span>
      </div>
      <ul className={OVERVIEW_SERVICES_LIST_CLASS}>
        {runningServices.map(service => <li key={`${service.project}:${service.id}:${service.generation}`} className={OVERVIEW_SERVICE_ROW_CLASS}>
          <button type="button" className={OVERVIEW_SERVICE_OPEN_CLASS} data-overview-service-open={service.id}
            title={`查看「${service.name}」只读实时输出`}
            onClick={event => {
              if (chat.tab?.runtimeEpoch === undefined) return;
              openServiceTab(chat.id, chat.tab.runtimeEpoch, service);
              onOpenTerminal(event.currentTarget);
            }}>
            <span className={OVERVIEW_SERVICE_GLYPH_CLASS} aria-hidden="true">&gt;_</span>
            <span>{service.name}</span>
          </button>
          {service.canStop && <Tooltip text="停止此后台服务">
            <button type="button" className={OVERVIEW_SERVICE_STOP_CLASS} data-overview-service-stop={service.id}
              aria-label={`停止后台服务 ${service.name}`} onClick={() => setPendingStop(service)}>
              <svg viewBox="0 0 18 18" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.45" aria-hidden="true">
                <circle cx="9" cy="9" r="6.5" />
                <rect x="6.6" y="6.6" width="4.8" height="4.8" rx="0.8" fill="currentColor" stroke="none" />
              </svg>
            </button>
          </Tooltip>}
        </li>)}
      </ul>
    </section>}

    <Dialog.Root open={Boolean(pendingStop)} onOpenChange={open => { if (!open) setPendingStop(undefined); }}>
      <Dialog.Portal>
        <Dialog.Overlay className={TERM_CONFIRM_OVERLAY_CLASS} />
        <Dialog.Content className={TERM_CONFIRM_CONTENT_CLASS} onOpenAutoFocus={e => { e.preventDefault(); cancelRef.current?.focus(); }}>
          <Dialog.Title className={TERM_CONFIRM_TITLE_CLASS}><AlertTriangle size={16} aria-hidden="true" />停止后台服务？</Dialog.Title>
          <Dialog.Description>停止「{pendingStop?.name}」会立即结束对应后台进程；退出桌面端时也会自动清理全部托管服务。</Dialog.Description>
          {pendingStop && <ServiceImpact item={pendingStop} />}
          <div className={TERM_CONFIRM_ACTIONS_CLASS}>
            <button ref={cancelRef} type="button" className={TERM_CONFIRM_CANCEL_CLASS} onClick={() => setPendingStop(undefined)}>取消</button>
            <button type="button" className={TERM_CONFIRM_DANGER_CLASS} data-overview-service-confirm disabled={stopping}
              onClick={() => void confirmStop()}>确认停止</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
}
