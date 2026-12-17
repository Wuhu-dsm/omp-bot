/** 底栏常驻「今日 Token」轻入口：后台静默同步今日累计用量，点击直达「设置 → 用量统计」。 */
import { useEffect, useRef } from 'react';
import { formatCompact, formatCost, publishTodaySummary, useTodaySummary } from '../panels/usage-stats/format';
import { useWorkbench } from '../store';
import { TODAY_TOKEN_BTN, TODAY_TOKEN_DOT, TODAY_TOKEN_STRIP } from './styles';

const MIN_REFRESH_GAP_MS = 15_000;

/** 挂载在底栏左侧，在内存与供应商剩余额度后展示今日 Token 汇总。 */
export function TodayTokenBar({ onOpen }: { /** 点击直达设置页用量统计。 */ onOpen(): void }) {
  const client = useWorkbench(s => s.client);
  const hidden = useWorkbench(s => Boolean(s.prefs.hideTodayToken));
  const foreground = useWorkbench(s => s.foreground);
  const runningCount = useWorkbench(s => s.chats.filter(chat => chat.running || chat.tab?.isStreaming).length);
  const summary = useTodaySummary();
  const prevRunning = useRef(runningCount);
  const lastFetched = useRef(0);
  const inFlight = useRef(false);

  useEffect(() => {
    if (hidden) return;
    let active = true;
    const load = (sync: boolean, force = false) => {
      const now = Date.now();
      if (inFlight.current || (!force && now - lastFetched.current < MIN_REFRESH_GAP_MS)) return;
      inFlight.current = true;
      void client.usageStats
        .today(sync)
        .then(data => {
          if (!active) return;
          lastFetched.current = Date.now();
          publishTodaySummary(data);
        })
        .catch(() => {})
        .finally(() => {
          inFlight.current = false;
        });
    };
    // 首次先不写盘快读，随后后台增量同步一次。
    load(false, true);
    const timer = window.setTimeout(() => load(true, true), 400);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [client, hidden]);

  useEffect(() => {
    const finishedTurn = prevRunning.current > runningCount;
    prevRunning.current = runningCount;
    if (hidden || (!foreground && !finishedTurn)) return;
    const now = Date.now();
    if (inFlight.current || now - lastFetched.current < MIN_REFRESH_GAP_MS) return;
    inFlight.current = true;
    void client.usageStats
      .today(true)
      .then(data => {
        lastFetched.current = Date.now();
        publishTodaySummary(data);
      })
      .catch(() => {})
      .finally(() => {
        inFlight.current = false;
      });
  }, [client, foreground, hidden, runningCount]);

  if (hidden) return null;

  const tokenText = summary ? formatCompact(summary.totalTokens) : '—';
  const title = summary
    ? `今日总对话 Token ${tokenText} · ${summary.requests} 次请求 · 估算 ${formatCost(summary.cost)}，点击查看用量统计`
    : '点击查看用量统计与活跃热力图';

  return (
    <div className={TODAY_TOKEN_STRIP}>
      <button
        type="button"
        id="todayTokenBtn"
        className={TODAY_TOKEN_BTN}
        title={title}
        aria-label={title}
        onClick={onOpen}
      >
        <i className={TODAY_TOKEN_DOT} aria-hidden="true" />
        <span>今日</span>
        <b>{tokenText}</b>
      </button>
    </div>
  );
}
