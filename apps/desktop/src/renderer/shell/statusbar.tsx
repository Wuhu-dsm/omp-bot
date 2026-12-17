/** 桌面壳层底部状态栏，展示资源占用、供应商额度、今日用量与保活提示。 */
import { useRef } from 'react';
import { Resources } from '../panels';
import { ProviderUsageBar, TodayTokenBar } from '../usage';
import { useWorkbench } from '../store';

interface StatusbarProps {
  /** 打开用量统计面板。 */
  onOpenUsage(): void;
}

/** 全局底部状态栏。 */
export function Statusbar({ onOpenUsage }: StatusbarProps) {
  const warming = useWorkbench(s => Boolean(s.active && s.chats.find(c => c.id === s.active)?.warming));
  const choices = useRef<HTMLDivElement>(null);
  return <footer className="m2-statusbar" id="statusBar" aria-label="全局状态栏" onContextMenu={event => {
    if (!choices.current || (event.target as Element).closest('[popover]')) return;
    event.preventDefault();
    choices.current.showPopover();
  }}>
    <div className="m2-sb-left"><Resources /><ProviderUsageBar choices={choices} /><TodayTokenBar onOpen={onOpenUsage} />
      {warming && <span className="m2-sb-warming" data-sb-warming="" role="status">保活上下文缓存</span>}
    </div>
  </footer>;
}
