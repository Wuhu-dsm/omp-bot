/** 用量统计可视化组件：迷你折线、53 周活跃热力图与每日/每小时动态趋势图。 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { UsageDailyPoint, UsageSeriesPoint } from '@omp-bot/protocol';
import { formatBucketTick, formatBucketTitle, formatCnDay, formatCompact, formatCost, formatShortDay, localIsoDay } from './format';
import {
  US_CELL,
  US_CHART_BAR,
  US_CHART_BOX,
  US_CHART_EMPTY,
  US_CHART_SVG,
  US_DAY_DETAIL,
  US_DAY_METRICS,
  US_HEAT_BODY,
  US_HEAT_FOOT,
  US_HEAT_GRID,
  US_HEAT_INNER,
  US_HEAT_MONTHS,
  US_HEAT_SCALE,
  US_HEAT_WEEKDAYS,
  US_HEAT_WRAP,
  US_SPARK,
  US_TOOLTIP,
  US_TOOLTIP_DATE,
  US_TOOLTIP_ROW,
} from './styles';

/** 图表支持的统计指标。 */
export type UsageChartMetric = 'tokens' | 'cost' | 'requests';

interface TooltipState {
  /** 气泡横坐标。 */ x: number;
  /** 气泡纵坐标。 */ y: number;
  /** 标题（日期或时间段）。 */ title: string;
  /** 指标键值对。 */ rows: readonly [string, string][];
}

const MONTHS = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];

/** KPI 卡片右下角迷你趋势折线。 */
export function Sparkline({ values, color }: { /** 序列数值。 */ values: readonly number[]; /** 折线色值。 */ color: string }) {
  if (!values.length) return null;
  const max = Math.max(1, ...values);
  const w = 64;
  const h = 22;
  const points = values
    .map((v, i) => {
      const x = values.length === 1 ? w : (i / (values.length - 1)) * w;
      const y = h - 2 - (Math.max(0, v) / max) * (h - 5);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg className={US_SPARK} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" points={points} />
    </svg>
  );
}

/** 固定定位悬停明细浮层，自动贴边避让窗口边缘。 */
function ChartTooltip({ tip }: { /** 悬停气泡状态。 */ tip: TooltipState | null }) {
  if (!tip) return null;
  const x = Math.max(8, Math.min(window.innerWidth - 210, tip.x + 14));
  const y = Math.max(8, Math.min(window.innerHeight - 130, tip.y + 14));
  return (
    <div className={US_TOOLTIP} style={{ left: x, top: y }} role="tooltip">
      <div className={US_TOOLTIP_DATE}>{tip.title}</div>
      {tip.rows.map(([label, val]) => (
        <div className={US_TOOLTIP_ROW} key={label}>
          <span>{label}</span>
          <strong>{val}</strong>
        </div>
      ))}
    </div>
  );
}

interface HeatmapProps {
  /** 近 53 周每日记录。 */ daily: readonly UsageDailyPoint[];
  /** 当前着色维度。 */ metric: UsageChartMetric;
  /** 当前选中的日期键。 */ selectedDay: string;
  /** 点击锁定某一天。 */ onSelect(day: string): void;
}

/** 53 周周一对齐日历热力图，支持按维度着色、悬停明细与点选锁定。 */
export function ActivityHeatmap({ daily, metric, selectedDay, onSelect }: HeatmapProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<TooltipState | null>(null);

  const calendar = useMemo(() => {
    const byDay = new Map(daily.map(item => [item.day, item]));
    const today = new Date();
    const end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 364);
    const leadPad = (start.getDay() + 6) % 7;

    const days: UsageDailyPoint[] = [];
    for (let cursor = new Date(start); cursor <= end; cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1)) {
      const key = localIsoDay(cursor);
      const hit = byDay.get(key);
      days.push(
        hit ?? {
          day: key, requests: 0, errors: 0, inputTokens: 0, outputTokens: 0,
          cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0, cost: 0,
        },
      );
    }

    const metricOf = (d: UsageDailyPoint) => (metric === 'tokens' ? d.totalTokens : metric === 'cost' ? d.cost : d.requests);
    const maxVal = Math.max(1, ...days.map(metricOf));
    const levelOf = (v: number) => (v <= 0 ? 0 : Math.min(4, Math.max(1, Math.ceil(Math.sqrt(v / maxVal) * 4))));

    const cells: (UsageDailyPoint | null)[] = [...Array<null>(leadPad).fill(null), ...days];
    const weeks = Math.ceil(cells.length / 7);
    const months: string[] = [];
    let prevMonth = -1;
    for (let w = 0; w < weeks; w++) {
      const first = cells[w * 7] ?? cells.slice(w * 7, w * 7 + 7).find(Boolean);
      const m = first ? Number(first.day.slice(5, 7)) - 1 : prevMonth;
      months.push(first && (w === 0 || m !== prevMonth) ? MONTHS[m] ?? '' : '');
      prevMonth = m;
    }

    let activeDays = 0;
    let streak = 0;
    let maxStreak = 0;
    let busiest: UsageDailyPoint | null = null;
    for (const d of days) {
      if (d.requests > 0) {
        activeDays++;
        streak++;
        if (streak > maxStreak) maxStreak = streak;
        if (!busiest || metricOf(d) > metricOf(busiest)) busiest = d;
      } else {
        streak = 0;
      }
    }

    return { cells, days, weeks, months, levelOf, metricOf, activeDays, maxStreak, busiest };
  }, [daily, metric]);

  useEffect(() => {
    const node = wrapRef.current;
    if (node) node.scrollLeft = node.scrollWidth;
  }, [calendar.weeks]);

  const chosen = useMemo(
    () => calendar.days.find(d => d.day === selectedDay) ?? calendar.days[calendar.days.length - 1],
    [calendar.days, selectedDay],
  );

  function moveTip(event: ReactPointerEvent, d: UsageDailyPoint) {
    setTip({
      x: event.clientX,
      y: event.clientY,
      title: formatCnDay(d.day),
      rows:
        d.requests === 0
          ? [['状态', '当日无对话记录']]
          : [
              ['总对话 Token', formatCompact(d.totalTokens)],
              ['输入 / 输出', `${formatCompact(d.inputTokens)} / ${formatCompact(d.outputTokens)}`],
              ['API 等价估算', formatCost(d.cost)],
              ['请求次数', `${d.requests} 次${d.errors ? `（失败 ${d.errors}）` : ''}`],
            ],
    });
  }

  return (
    <>
      <div className={US_HEAT_WRAP} ref={wrapRef} onPointerLeave={() => setTip(null)}>
        <div className={US_HEAT_INNER} style={{ '--weeks': calendar.weeks } as React.CSSProperties}>
          <div className={US_HEAT_MONTHS}>
            {calendar.months.map((label, idx) => (
              <span key={idx}>{label}</span>
            ))}
          </div>
          <div className={US_HEAT_BODY}>
            <div className={US_HEAT_WEEKDAYS}>
              <span>一</span><span /><span>三</span><span /><span>五</span><span /><span />
            </div>
            <div className={US_HEAT_GRID}>
              {calendar.cells.map((d, idx) =>
                d ? (
                  <button
                    key={d.day}
                    type="button"
                    className={US_CELL}
                    data-level={calendar.levelOf(calendar.metricOf(d))}
                    aria-selected={d.day === chosen?.day}
                    aria-label={`${formatCnDay(d.day)}，${formatCompact(d.totalTokens)} tokens`}
                    onPointerMove={event => moveTip(event, d)}
                    onClick={() => onSelect(d.day)}
                  />
                ) : (
                  <span key={`pad-${idx}`} className={US_CELL} data-empty="true" />
                ),
              )}
            </div>
          </div>
        </div>
      </div>

      <div className={US_HEAT_FOOT}>
        <span>
          近一年活跃 <strong>{calendar.activeDays}</strong> 天 · 最长连续 <strong>{calendar.maxStreak}</strong> 天
          {calendar.busiest ? (
            <> · 最忙 <strong>{formatShortDay(calendar.busiest.day)}</strong>（{formatCompact(calendar.busiest.totalTokens)} tokens）</>
          ) : null}
        </span>
        <span className={US_HEAT_SCALE}>
          少 <i style={{ background: 'var(--heat-0)' }} /><i style={{ background: 'var(--heat-1)' }} />
          <i style={{ background: 'var(--heat-2)' }} /><i style={{ background: 'var(--heat-3)' }} />
          <i style={{ background: 'var(--heat-4)' }} /> 多
        </span>
      </div>

      {chosen && (
        <div className={US_DAY_DETAIL}>
          <strong>{formatCnDay(chosen.day)}</strong>
          <div className={US_DAY_METRICS}>
            <span>总 Token <strong>{formatCompact(chosen.totalTokens)}</strong></span>
            <span>输入 / 输出 <strong>{formatCompact(chosen.inputTokens)} / {formatCompact(chosen.outputTokens)}</strong></span>
            <span>缓存读取 <strong>{formatCompact(chosen.cacheReadTokens)}</strong></span>
            <span>估算费用 <strong>{formatCost(chosen.cost)}</strong></span>
            <span>请求 <strong>{chosen.requests} 次</strong></span>
            {chosen.topModel && <span>主力模型 <strong>{chosen.topModel}</strong></span>}
          </div>
        </div>
      )}

      <ChartTooltip tip={tip} />
    </>
  );
}

interface TrendChartProps {
  /** 时间序列桶。 */ series: readonly UsageSeriesPoint[];
  /** 桶宽（毫秒）。 */ bucketMs: number;
  /** 当前展示指标。 */ metric: UsageChartMetric;
}

/** 每日 / 每小时动态柱状图，自动抽稀横轴刻度防止重叠。 */
export function UsageTrendChart({ series, bucketMs, metric }: TrendChartProps) {
  const [tip, setTip] = useState<TooltipState | null>(null);

  const valOf = (p: UsageSeriesPoint) => (metric === 'tokens' ? p.tokens : metric === 'cost' ? p.cost : p.requests);
  const fmt = (v: number) => (metric === 'tokens' ? formatCompact(v) : metric === 'cost' ? formatCost(v) : String(Math.round(v)));
  const color = metric === 'tokens' ? 'var(--chart-cache-read)' : metric === 'cost' ? 'var(--chart-cost)' : 'var(--chart-output)';

  if (!series.length) {
    return <div className={US_CHART_EMPTY}>当前时间范围内暂无调用记录</div>;
  }

  const max = Math.max(1, ...series.map(valOf));
  const W = 760;
  const H = 176;
  const padL = 48;
  const padR = 12;
  const padT = 12;
  const padB = 24;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const step = plotW / Math.max(1, series.length);
  const barW = Math.max(3, Math.min(24, step * 0.66));
  const labelStep = Math.max(1, Math.ceil(series.length / 8));

  return (
    <>
      <div className={US_CHART_BOX} onPointerLeave={() => setTip(null)}>
        <svg className={US_CHART_SVG} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          {[0, 0.5, 1].map(t => {
            const y = padT + plotH * (1 - t);
            return (
              <g key={t}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--chart-grid)" />
                <text x={padL - 8} y={y + 3.5} textAnchor="end" fill="var(--ink-muted)" fontSize="10.5">
                  {fmt(max * t)}
                </text>
              </g>
            );
          })}
          {series.map((p, i) => {
            const v = valOf(p);
            const bh = v <= 0 ? 1.5 : Math.max(3, (v / max) * plotH);
            const x = padL + i * step + (step - barW) / 2;
            const y = padT + plotH - bh;
            const showTick = i === series.length - 1 || (i % labelStep === 0 && series.length - 1 - i >= Math.ceil(labelStep * 0.6));
            return (
              <g key={p.timestamp}>
                <rect
                  className={US_CHART_BAR}
                  x={x}
                  y={y}
                  width={barW}
                  height={bh}
                  rx="3"
                  fill={color}
                  onPointerMove={event =>
                    setTip({
                      x: event.clientX,
                      y: event.clientY,
                      title: formatBucketTitle(p.timestamp, bucketMs),
                      rows: [
                        ['总对话 Token', formatCompact(p.tokens)],
                        ['API 等价估算', formatCost(p.cost)],
                        ['请求次数', `${p.requests} 次${p.errors ? `（失败 ${p.errors}）` : ''}`],
                      ],
                    })
                  }
                />
                {showTick && (
                  <text x={x + barW / 2} y={H - 6} textAnchor="middle" fill="var(--ink-muted)" fontSize="10.5">
                    {formatBucketTick(p.timestamp, bucketMs)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <ChartTooltip tip={tip} />
    </>
  );
}
