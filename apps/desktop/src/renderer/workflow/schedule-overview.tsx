/** 右侧概览「定时任务」分组（零项自动隐藏，支持跨休眠查看、立即发送与取消）。 */
import { Clock } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ScheduledPromptItem } from '@omp-bot/protocol';
import type { Chat } from '../model';
import { useWorkbench } from '../store';
import './workflow.css';

function formatClock(dueAt: number): string {
  const target = new Date(dueAt);
  const now = new Date();
  const hh = String(target.getHours()).padStart(2, '0');
  const mm = String(target.getMinutes()).padStart(2, '0');
  if (target.toDateString() === now.toDateString()) return `${hh}:${mm}`;
  return `${target.getMonth() + 1}/${target.getDate()} ${hh}:${mm}`;
}

function formatCountdown(dueAt: number, nowMs: number): string {
  const diff = dueAt - nowMs;
  if (diff <= 0) return '即将派发';
  const mins = Math.ceil(diff / 60_000);
  if (mins < 60) return `${mins} 分钟后`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem ? `${hours} 小时 ${rem} 分钟后` : `${hours} 小时后`;
}

/** 挂载于 SessionOverview 内的跨休眠定时任务分组。 */
export function ScheduleOverviewSection({ chat }: { /** 当前前台会话。 */ chat: Chat }) {
  const items: readonly ScheduledPromptItem[] = chat.schedules ?? [];
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!items.length) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [items.length]);

  if (!items.length) return null;

  return <section className="ov-schedule-section" data-schedule-summary="" aria-label="定时任务">
    <div className="ov-schedule-head">
      <span>定时任务</span>
      <span className="overview-count" data-schedule-count="">{items.length}</span>
    </div>
    <ul className="ov-schedule-list">
      {items.map(item => <li key={item.id} className="ov-schedule-item" data-schedule-item={item.id}>
        <div className="ov-schedule-top">
          <span className="ov-schedule-time">
            <Clock size={12} aria-hidden="true" />
            <span>{formatClock(item.dueAt)}</span>
            <span className="ov-schedule-wake">跨休眠</span>
          </span>
          <div className="ov-schedule-actions">
            <button type="button" className="ov-schedule-btn" data-schedule-run={item.id}
              title="立即发送此定时提示"
              onClick={() => void useWorkbench.getState().scheduleRunNow(item.id)}>立即</button>
            <button type="button" className="ov-schedule-btn danger" data-schedule-cancel={item.id}
              title="取消此定时提示"
              onClick={() => void useWorkbench.getState().scheduleCancel(item.id)}>取消</button>
          </div>
        </div>
        <div className="ov-schedule-text" title={item.text}>{item.text}</div>
        <div className="ov-schedule-sub">{formatCountdown(item.dueAt, now)}</div>
      </li>)}
    </ul>
  </section>;
}
