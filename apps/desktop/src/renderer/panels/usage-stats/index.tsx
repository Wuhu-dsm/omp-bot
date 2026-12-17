/** 设置面板「用量统计」主视图：整合本地 Token 统计、53 周热力图、趋势图、共享账号配额与年度回顾。 */
import { BarChart3, ChevronLeft, RefreshCw, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { UsageOverviewSnapshot, UsageStatsRange, UsageWrappedSnapshot } from '@omp-bot/protocol';
import { useWorkbench } from '../../store';
import { UsageBreakdown, type BreakdownTab } from './breakdown';
import { ActivityHeatmap, Sparkline, UsageTrendChart, type UsageChartMetric } from './charts';
import { formatCompact, formatCost, formatPercent, formatSyncAge, localIsoDay, publishTodaySummary } from './format';
import { WrappedView } from './wrapped';
import {
  US_BTN,
  US_CARD,
  US_CARD_HEAD,
  US_CARD_META,
  US_CONTROLS,
  US_EMPTY,
  US_HEAD,
  US_KPI,
  US_KPI_GRID,
  US_KPI_SUB,
  US_KPI_TOP,
  US_KPI_VAL,
  US_KPI_VAL_ROW,
  US_LEGEND,
  US_LEGEND_DOT,
  US_LEGEND_ITEM,
  US_MIX_BAR,
  US_NOTE,
  US_ROOT,
  US_SCROLL,
  US_SEG,
  US_SEG_BTN,
  US_SPIN,
  US_STACK,
  US_SUB,
  US_SYNC_DOT,
  US_SYNC_PILL,
  US_TITLE_WRAP,
} from './styles';

const RANGES: readonly [UsageStatsRange, string][] = [
  ['24h', '今日'],
  ['7d', '近 7 天'],
  ['30d', '近 30 天'],
  ['90d', '近 90 天'],
  ['all', '全部'],
];

const METRICS: readonly [UsageChartMetric, string][] = [
  ['tokens', 'Token'],
  ['cost', '估算费用'],
  ['requests', '请求数'],
];

const TABS: readonly [BreakdownTab, string][] = [
  ['models', '按模型'],
  ['projects', '按项目'],
  ['quotas', '账号配额'],
];

/** 设置页「用量统计」容器，首开先快读再后台增量同步。 */
export function UsageStatsPanel() {
  const client = useWorkbench(s => s.client);
  const [subview, setSubview] = useState<'overview' | 'wrapped'>('overview');
  const [range, setRange] = useState<UsageStatsRange>('30d');
  const [heatMetric, setHeatMetric] = useState<UsageChartMetric>('tokens');
  const [trendMetric, setTrendMetric] = useState<UsageChartMetric>('tokens');
  const [tab, setTab] = useState<BreakdownTab>('models');
  const [selectedDay, setSelectedDay] = useState(() => localIsoDay());
  const [overview, setOverview] = useState<UsageOverviewSnapshot | null>(null);
  const [wrapped, setWrapped] = useState<UsageWrappedSnapshot | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wrappedError, setWrappedError] = useState<string | null>(null);
  const reqId = useRef(0);
  const wrappedReqId = useRef(0);

  const loadOverview = useCallback(
    (targetRange: UsageStatsRange, sync: boolean) => {
      const id = ++reqId.current;
      if (sync) setSyncing(true);
      setError(null);
      void client.usageStats
        .overview(targetRange, sync)
        .then(data => {
          if (id !== reqId.current) return;
          setOverview(data);
          publishTodaySummary({
            day: localIsoDay(),
            totalTokens: data.todayTokens,
            requests: data.todayRequests,
            cost: data.daily.find(d => d.day === localIsoDay())?.cost ?? 0,
            syncedAt: data.syncedAt,
          });
        })
        .catch(err => {
          if (id !== reqId.current) return;
          setError(err instanceof Error ? err.message : '暂时无法读取本地用量统计。');
        })
        .finally(() => {
          if (id === reqId.current) setSyncing(false);
        });
    },
    [client],
  );

  const loadWrapped = useCallback(
    (sync: boolean) => {
      const id = ++wrappedReqId.current;
      if (sync) setSyncing(true);
      setWrappedError(null);
      void client.usageStats
        .wrapped(new Date().getFullYear(), sync)
        .then(data => {
          if (id !== wrappedReqId.current) return;
          setWrapped(data);
        })
        .catch(err => {
          if (id !== wrappedReqId.current) return;
          setWrappedError(err instanceof Error ? err.message : '暂时无法生成年度回顾。');
        })
        .finally(() => {
          if (id === wrappedReqId.current) setSyncing(false);
        });
    },
    [client],
  );

  // 切换时间范围：首次挂载时触发一次增量同步，后续切范围直接毫秒级读 Rollup。
  const syncedOnce = useRef(false);
  useEffect(() => {
    const needSync = !syncedOnce.current;
    syncedOnce.current = true;
    loadOverview(range, needSync);
  }, [loadOverview, range]);

  useEffect(() => {
    if (subview === 'wrapped' && !wrapped) loadWrapped(false);
  }, [subview, wrapped, loadWrapped]);

  const isWrapped = subview === 'wrapped';
  const syncedAt = isWrapped ? wrapped?.syncedAt ?? overview?.syncedAt : overview?.syncedAt;
  const syncLabel = syncing ? '正在后台同步会话日志…' : syncedAt ? `已同步 · ${formatSyncAge(syncedAt)}` : '准备同步';
  const totals = overview?.totals;
  const hasAnyData = Boolean(overview && (overview.totals.requests > 0 || overview.daily.some(d => d.requests > 0)));
  const bucketDesc = range === '24h' ? '按小时统计' : '按天统计';

  const mixItems: readonly [string, number, string][] = totals
    ? [
        ['非缓存输入', totals.inputTokens, 'var(--chart-input)'],
        ['缓存读取', totals.cacheReadTokens, 'var(--chart-cache-read)'],
        ['缓存写入', totals.cacheWriteTokens, 'var(--chart-cache-write)'],
        ['模型输出', totals.outputTokens, 'var(--chart-output)'],
      ]
    : [];
  const mixTotal = Math.max(1, totals?.totalTokens ?? 0);

  return (
    <div className={US_ROOT} data-usage-stats-panel="">
      <header className={US_HEAD}>
        <div className={US_TITLE_WRAP}>
          <h2>{isWrapped ? `${wrapped?.year ?? new Date().getFullYear()} 年度回顾` : '用量统计'}</h2>
          <p className={US_SUB}>
            <span>{isWrapped ? '对应 omp /wrapped 全年协作统计' : '查看近期 Token 消耗、每日热力图与供应商配额'}</span>
            <span className={US_SYNC_PILL}>
              <i className={US_SYNC_DOT} data-state={syncing ? 'syncing' : error ? 'error' : 'ready'} />
              {syncLabel}
            </span>
          </p>
        </div>
        <div className={US_CONTROLS}>
          {!isWrapped && (
            <div className={US_SEG} role="group" aria-label="时间范围">
              {RANGES.map(([id, label]) => (
                <button key={id} type="button" className={US_SEG_BTN} aria-pressed={range === id} onClick={() => setRange(id)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          <button type="button" className={US_BTN} onClick={() => setSubview(isWrapped ? 'overview' : 'wrapped')}>
            {isWrapped ? <ChevronLeft size={14} /> : <Sparkles size={14} />}
            <span>{isWrapped ? '用量总览' : '年度回顾'}</span>
          </button>
          <button type="button" className={US_BTN} disabled={syncing} onClick={() => (isWrapped ? loadWrapped(true) : loadOverview(range, true))}>
            <RefreshCw size={14} className={syncing ? US_SPIN : undefined} />
            <span>刷新</span>
          </button>
        </div>
      </header>

      <div className={US_SCROLL}>
        {isWrapped ? (
          <WrappedView
            data={wrapped}
            loading={syncing}
            error={wrappedError}
            onBack={() => setSubview('overview')}
            onRetry={() => loadWrapped(true)}
          />
        ) : error && !overview ? (
          <div className={US_EMPTY} role="status">
            <BarChart3 size={34} />
            <h3>无法读取用量统计</h3>
            <p>{error}</p>
            <button type="button" className={US_BTN} onClick={() => loadOverview(range, true)}>重试</button>
          </div>
        ) : !overview ? (
          <div className={US_EMPTY} role="status">
            <BarChart3 size={34} />
            <h3>正在读取本地用量统计…</h3>
            <p>正在从 ~/.omp/stats.db 聚合历史会话记录。</p>
          </div>
        ) : !hasAnyData ? (
          <div className={US_EMPTY} role="status">
            <BarChart3 size={34} />
            <h3>暂无用量统计记录</h3>
            <p>开始一次对话后，omp-bot 会自动从本地会话日志（~/.omp/stats.db）增量汇总每日 Token、缓存命中率与估算费用，并与 omp 终端数据互通。</p>
          </div>
        ) : (
          <div className={US_STACK}>
            <div className={US_KPI_GRID}>
              <div className={US_KPI}>
                <div className={US_KPI_TOP}><span>总对话 Token</span></div>
                <div className={US_KPI_VAL_ROW}>
                  <span className={US_KPI_VAL}>{formatCompact(totals!.totalTokens)}</span>
                  <Sparkline values={overview.series.map(p => p.tokens)} color="var(--chart-cache-read)" />
                </div>
                <div className={US_KPI_SUB}>
                  输入 {formatCompact(totals!.inputTokens)} · 输出 {formatCompact(totals!.outputTokens)}
                </div>
              </div>

              <div className={US_KPI}>
                <div className={US_KPI_TOP}><span>API 等价估算</span></div>
                <div className={US_KPI_VAL_ROW}>
                  <span className={US_KPI_VAL}>{formatCost(totals!.totalCost, totals!.unpricedRequests)}</span>
                  <Sparkline values={overview.series.map(p => p.cost)} color="var(--chart-cost)" />
                </div>
                <div className={US_KPI_SUB}>按公开费率折算，非订阅实付账单</div>
              </div>

              <div className={US_KPI}>
                <div className={US_KPI_TOP}><span>缓存命中率</span></div>
                <div className={US_KPI_VAL_ROW}>
                  <span className={US_KPI_VAL}>{formatPercent(totals!.cacheRate)}</span>
                </div>
                <div className={US_KPI_SUB}>预计节省提示词成本 {formatPercent(totals!.cacheSavings)}</div>
              </div>

              <div className={US_KPI}>
                <div className={US_KPI_TOP}><span>请求与速度</span></div>
                <div className={US_KPI_VAL_ROW}>
                  <span className={US_KPI_VAL}>{totals!.requests.toLocaleString('zh-CN')}</span>
                  <Sparkline values={overview.series.map(p => p.requests)} color="var(--chart-output)" />
                </div>
                <div className={US_KPI_SUB}>
                  {totals!.avgTokensPerSecond !== null ? `均速 ${totals!.avgTokensPerSecond.toFixed(1)} t/s` : '均速 —'}
                  {' · '}
                  {totals!.avgTtftMs !== null ? `首字 ${(totals!.avgTtftMs / 1000).toFixed(1)}s` : '首字 —'}
                  {' · '}失败 {totals!.failedRequests}
                </div>
              </div>
            </div>

            <section className={US_CARD}>
              <div className={US_CARD_HEAD}>
                <h3>Token 构成</h3>
                <span className={US_CARD_META}>包含主会话与子代理累计消耗</span>
              </div>
              <div className={US_MIX_BAR}>
                {mixItems.map(([label, val, color]) =>
                  val > 0 ? <i key={label} style={{ flexGrow: Math.max(val, mixTotal * 0.008), background: color }} /> : null,
                )}
              </div>
              <div className={US_LEGEND}>
                {mixItems.map(([label, val, color]) => (
                  <span className={US_LEGEND_ITEM} key={label}>
                    <i className={US_LEGEND_DOT} style={{ background: color }} />
                    {label} <strong>{formatCompact(val)}</strong>
                  </span>
                ))}
              </div>
            </section>

            <section className={US_CARD}>
              <div className={US_CARD_HEAD}>
                <div>
                  <h3>每日活跃热力图</h3>
                  <span className={US_CARD_META}>过去 53 周 · 点击任意日期查看当日明细</span>
                </div>
                <div className={US_SEG} role="group" aria-label="热力图指标">
                  {METRICS.map(([id, label]) => (
                    <button key={id} type="button" className={US_SEG_BTN} aria-pressed={heatMetric === id} onClick={() => setHeatMetric(id)}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <ActivityHeatmap daily={overview.daily} metric={heatMetric} selectedDay={selectedDay} onSelect={setSelectedDay} />
            </section>

            <section className={US_CARD}>
              <div className={US_CARD_HEAD}>
                <div>
                  <h3>用量动态趋势</h3>
                  <span className={US_CARD_META}>{bucketDesc} · 悬停柱条查看明细</span>
                </div>
                <div className={US_SEG} role="group" aria-label="趋势图指标">
                  {METRICS.map(([id, label]) => (
                    <button key={id} type="button" className={US_SEG_BTN} aria-pressed={trendMetric === id} onClick={() => setTrendMetric(id)}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <UsageTrendChart series={overview.series} bucketMs={overview.bucketMs} metric={trendMetric} />
            </section>

            <section className={US_CARD}>
              <div className={US_CARD_HEAD}>
                <h3>分布明细</h3>
                <div className={US_SEG} role="tablist" aria-label="分布维度">
                  {TABS.map(([id, label]) => (
                    <button key={id} type="button" role="tab" className={US_SEG_BTN} aria-pressed={tab === id} onClick={() => setTab(id)}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <UsageBreakdown tab={tab} byModel={overview.byModel} byProject={overview.byProject} />
            </section>

            <div className={US_NOTE}>
              <span>数据源：~/.omp/stats.db（与 omp 终端共享统计，纯本地计算）</span>
              <span>点击底栏「今日 Token」或按 Ctrl+, 进入设置查看</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
