/** 右侧概览「定时任务」分组（零项自动隐藏，支持跨休眠查看、立即发送与取消）。 */
import { Clock } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ScheduledPromptItem } from '@omp-bot/protocol';
import type { Chat } from '../model';
import { useWorkbench } from '../store';
import {
  OV_SCHEDULE_ACTIONS_CLASS,
  OV_SCHEDULE_BTN_CLASS,
  OV_SCHEDULE_BTN_DANGER_CLASS,
  OV_SCHEDULE_HEAD_CLASS,
  OV_SCHEDULE_ITEM_CLASS,
  OV_SCHEDULE_LIST_CLASS,
  OV_SCHEDULE_SECTION_CLASS,
  OV_SCHEDULE_SUB_CLASS,
  OV_SCHEDULE_TEXT_CLASS,
  OV_SCHEDULE_TIME_CLASS,
  OV_SCHEDULE_TOP_CLASS,
  OV_SCHEDULE_WAKE_CLASS,
} from './styles';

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

  return <section className={OV_SCHEDULE_SECTION_CLASS} data-schedule-summary="" aria-label="定时任务">
    <div className={OV_SCHEDULE_HEAD_CLASS}>
      <span>定时任务</span>
      <span className="overview-count" data-schedule-count="">{items.length}</span>
    </div>
    <ul className={OV_SCHEDULE_LIST_CLASS}>
      {items.map(item => <li key={item.id} className={OV_SCHEDULE_ITEM_CLASS} data-schedule-item={item.id}>
        <div className={OV_SCHEDULE_TOP_CLASS}>
          <span className={OV_SCHEDULE_TIME_CLASS}>
            <Clock size={12} aria-hidden="true" />
            <span>{formatClock(item.dueAt)}</span>
            <span className={OV_SCHEDULE_WAKE_CLASS}>跨休眠</span>
          </span>
          <div className={OV_SCHEDULE_ACTIONS_CLASS}>
            <button type="button" className={OV_SCHEDULE_BTN_CLASS} data-schedule-run={item.id}
              title="立即发送此定时提示"
              onClick={() => void useWorkbench.getState().scheduleRunNow(item.id)}>立即</button>
            <button type="button" className={OV_SCHEDULE_BTN_DANGER_CLASS} data-schedule-cancel={item.id}
              title="取消此定时提示"
              onClick={() => void useWorkbench.getState().scheduleCancel({ id: item.id })}>取消</button>
          </div>
        </div>
        <div className={OV_SCHEDULE_TEXT_CLASS} title={item.text}>{item.text}</div>
        <div className={OV_SCHEDULE_SUB_CLASS}>{formatCountdown(item.dueAt, now)}</div>
      </li>)}
    </ul>
  </section>;
}
