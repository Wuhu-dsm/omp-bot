/** 年度回顾（Wrapped）子视图：对齐 omp /wrapped，基于本地 ~/.omp/stats.db 聚合。 */
import { ChevronLeft, Sparkles } from 'lucide-react';
import type { UsageWrappedSnapshot } from '@omp-bot/protocol';
import { formatCompact, formatCost, formatPercent } from './format';
import {
  US_BTN,
  US_CARD,
  US_CARD_HEAD,
  US_CARD_META,
  US_EMPTY,
  US_MONTH_BAR,
  US_MONTH_BARS,
  US_MONTH_COL,
  US_NOTE,
  US_STACK,
  US_WRAP_CARD,
  US_WRAP_GRID,
  US_WRAP_HERO,
  US_WRAP_TAG,
} from './styles';

interface WrappedViewProps {
  /** 年度回顾快照；加载中为空。 */ data: UsageWrappedSnapshot | null;
  /** 是否正在加载。 */ loading: boolean;
  /** 错误提示。 */ error: string | null;
  /** 返回用量总览。 */ onBack(): void;
  /** 重试加载。 */ onRetry(): void;
}

function formatClock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatNightDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

/** 渲染全年协作时长、主力模型、最常驻项目与 12 个月活跃分布。 */
export function WrappedView({ data, loading, error, onBack, onRetry }: WrappedViewProps) {
  if (error && !data) {
    return (
      <div className={US_EMPTY} role="status">
        <Sparkles size={32} />
        <h3>暂时无法生成年度回顾</h3>
        <p>{error}</p>
        <button type="button" className={US_BTN} onClick={onRetry}>重试</button>
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div className={US_EMPTY} role="status">
        <Sparkles size={32} />
        <h3>正在整理年度协作记录…</h3>
        <p>仅从本地 ~/.omp/stats.db 计算，不上传任何会话内容。</p>
      </div>
    );
  }

  if (!data || (data.requests === 0 && data.prompts === 0)) {
    return (
      <div className={US_EMPTY} role="status">
        <Sparkles size={32} />
        <h3>{data?.year ?? new Date().getFullYear()} 年暂无协作记录</h3>
        <p>完成几次对话后，这里会自动汇总你的年度协作时长、主力模型与项目足迹。</p>
        <button type="button" className={US_BTN} onClick={onBack}>
          <ChevronLeft size={14} />
          <span>返回用量总览</span>
        </button>
      </div>
    );
  }

  const maxHours = Math.max(1, ...data.hoursByMonth);
  const peakRange =
    data.peakHour === null
      ? '暂无规律'
      : `${String(data.peakHour).padStart(2, '0')}:00 – ${String((data.peakHour + 1) % 24).padStart(2, '0')}:00`;

  return (
    <div className={US_STACK}>
      <section className={US_WRAP_HERO}>
        <div>
          <span className={US_WRAP_TAG}>{data.year} 年度回顾 · 纯本地统计</span>
          <h3>这一年你与 omp-bot 协作了 {data.hours} 小时</h3>
          <p>
            累计活跃 {data.activeDays} 天 · 发出 {data.prompts.toLocaleString('zh-CN')} 条指令 · 发起{' '}
            {data.requests.toLocaleString('zh-CN')} 次调用（缓存命中 {formatPercent(data.cacheHitRate)}，估算节省{' '}
            {formatCost(data.cacheSaved)}）
          </p>
        </div>
        <button type="button" className={US_BTN} onClick={onBack}>
          <ChevronLeft size={14} />
          <span>返回用量总览</span>
        </button>
      </section>

      <div className={US_WRAP_GRID}>
        <div className={US_WRAP_CARD}>
          <small>主力模型</small>
          <strong>{data.topModel ? data.topModel.model : '—'}</strong>
          <span>
            {data.topModel
              ? `占比 ${formatPercent(data.topModel.share)} · ${data.topModel.prompts.toLocaleString('zh-CN')} 条指令`
              : '暂无主力模型记录'}
          </span>
        </div>

        <div className={US_WRAP_CARD}>
          <small>最常驻项目</small>
          <strong>{data.topProject ? data.topProject.name : '—'}</strong>
          <span>
            {data.topProject
              ? `陪伴 ${data.topProject.days} 天 · 占全年用量 ${formatPercent(data.topProject.share)}`
              : '暂无常驻项目记录'}
          </span>
        </div>

        <div className={US_WRAP_CARD}>
          <small>最长连续活跃</small>
          <strong>{data.longestStreak} 天</strong>
          <span>当前连续 {data.currentStreak} 天 · 高峰时段 {peakRange}</span>
        </div>

        <div className={US_WRAP_CARD}>
          <small>最晚一次深夜编码</small>
          <strong>{data.latestNight ? formatNightDate(data.latestNight.start) : '作息规律'}</strong>
          <span>
            {data.latestNight
              ? `${formatClock(data.latestNight.start)} → 次日 ${formatClock(data.latestNight.end)} · 当夜 ${data.latestNight.prompts} 条指令`
              : '今年尚未有跨零点连续深夜会话'}
          </span>
        </div>

        <div className={US_WRAP_CARD}>
          <small>手打输入量</small>
          <strong>{formatCompact(data.typedWords)} 词</strong>
          <span>长文与日志粘贴 {formatCompact(data.pastedChars)} 字符</span>
        </div>

        <div className={US_WRAP_CARD}>
          <small>工具与子代理协作</small>
          <strong>{formatCompact(data.toolCalls)} 次工具</strong>
          <span>累计派发 {data.subagents.toLocaleString('zh-CN')} 个子代理 · API 估值 {formatCost(data.apiCost)}</span>
        </div>
      </div>

      <section className={US_CARD}>
        <div className={US_CARD_HEAD}>
          <h3>月度协作时长分布</h3>
          <span className={US_CARD_META}>按主会话连续活动分段估算（空闲 15 分钟自动切分）</span>
        </div>
        <div className={US_MONTH_BARS}>
          {data.hoursByMonth.map((hours, idx) => {
            const pct = hours <= 0 ? 4 : Math.max(10, Math.round((hours / maxHours) * 100));
            return (
              <div className={US_MONTH_COL} key={idx} title={`${idx + 1} 月 · 协作 ${hours} 小时`}>
                <div className={US_MONTH_BAR} style={{ height: `${pct}%`, opacity: hours <= 0 ? 0.25 : 1 }} />
                <em>{idx + 1}月</em>
              </div>
            );
          })}
        </div>
      </section>

      <div className={US_NOTE}>
        <span>数据来源：~/.omp/stats.db 与本地会话标题记录，全程离线计算不上传任何内容</span>
      </div>
    </div>
  );
}
