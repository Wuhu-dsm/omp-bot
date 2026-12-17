/** 用量分布明细组件：按模型、按项目，以及复用底栏 ProviderUsageBar 的账号配额。 */
import { RefreshCw } from 'lucide-react';
import type { UsageModelRow, UsageProjectRow } from '@omp-bot/protocol';
import { reading, resetTime } from '../../usage/amounts';
import { useSharedProviderQuota } from '../../usage/shared-quota';
import { ProviderAvatar } from '../provider-avatar';
import { formatCompact, formatCost, formatPercent } from './format';

/** 分布明细标签页标识。 */
export type BreakdownTab = 'models' | 'projects' | 'quotas';

function QuotaBreakdown() {
  const { rows, busy, refreshing, failed, refresh } = useSharedProviderQuota();
  const now = Date.now();
  if (!rows.length) {
    return (
      <div className="us-quota-empty">
        <span>
          {busy || refreshing
            ? '正在读取底栏供应商配额…'
            : failed
              ? '未能读取供应商配额，可点击刷新重试。'
              : '当前工作区暂无上报周期配额的供应商账号。'}
        </span>
        <button type="button" className="us-btn" disabled={busy || refreshing} onClick={refresh}>
          <RefreshCw size={13} />
          <span>刷新配额</span>
        </button>
      </div>
    );
  }
  return (
    <>
      <div className="us-quota-grid">
        {rows.map(provider => {
          const limits = provider.accounts.flatMap(acc => acc.limits.map(limit => ({ acc: acc.label, limit })));
          return (
            <div className="us-quota-card" key={provider.id}>
              <div className="us-quota-head">
                <span className="us-quota-name">
                  <ProviderAvatar icon={provider.icon} name={provider.name} />
                  {provider.name}
                </span>
                <span className="us-card-meta">{provider.accounts.length} 个账号 · 与底栏共享</span>
              </div>
              {limits.length ? (
                limits.slice(0, 4).map(({ acc, limit }, idx) => {
                  const usedPct =
                    limit.usedPercent ?? (limit.remainingPercent !== undefined ? 100 - limit.remainingPercent : undefined);
                  const tone = usedPct !== undefined && usedPct >= 99 ? 'error' : usedPct !== undefined && usedPct >= 80 ? 'warning' : 'ok';
                  const reset = resetTime(limit, now);
                  const title = provider.accounts.length > 1 ? `${limit.label} · ${acc}` : limit.label;
                  return (
                    <div className="us-quota-row" key={`${limit.label}-${idx}`}>
                      <div className="us-quota-meta">
                        <span className="us-quota-label" title={title}>{title}</span>
                        <span>
                          剩余 <strong>{reading(limit, false)}</strong>
                          {reset ? ` · ${reset}` : ''}
                        </span>
                      </div>
                      {usedPct !== undefined && (
                        <div className="us-meter">
                          <i data-tone={tone} style={{ width: `${Math.max(0, Math.min(100, Math.round(usedPct)))}%` }} />
                        </div>
                      )}
                    </div>
                  );
                })
              ) : (
                <span className="us-card-meta">该供应商未上报限额窗口</span>
              )}
            </div>
          );
        })}
      </div>
      <p className="us-card-meta us-quota-note">
        直接复用底栏供应商配额实时状态，不重复发起外部查询；可在底栏右键自定义显示项。
      </p>
    </>
  );
}

interface UsageBreakdownProps {
  /** 当前激活的分页。 */ tab: BreakdownTab;
  /** 按模型明细。 */ byModel: readonly UsageModelRow[];
  /** 按项目明细。 */ byProject: readonly UsageProjectRow[];
}

/** 渲染按模型、按项目或共享账号配额明细。 */
export function UsageBreakdown({ tab, byModel, byProject }: UsageBreakdownProps) {
  if (tab === 'quotas') return <QuotaBreakdown />;

  if (tab === 'models') {
    if (!byModel.length) return <div className="us-chart-empty">当前时间范围内暂无模型调用</div>;
    return (
      <table className="us-table">
        <thead>
          <tr>
            <th>模型</th>
            <th className="num">请求数</th>
            <th className="num">总 Token 与占比</th>
            <th className="num">缓存命中</th>
            <th className="num">均速</th>
            <th className="num">API 估值</th>
          </tr>
        </thead>
        <tbody>
          {byModel.map(m => (
            <tr key={`${m.provider}/${m.model}`}>
              <td>
                <span className="us-model-name">{m.model}</span>
                <span className="us-model-sub">{m.provider}</span>
              </td>
              <td className="num">{m.requests.toLocaleString('zh-CN')}</td>
              <td className="num">
                <span className="us-share-track">
                  <i className="us-share-fill" style={{ width: `${Math.round(m.share * 100)}%` }} />
                </span>
                {formatCompact(m.totalTokens)}
              </td>
              <td className="num">{formatPercent(m.cacheRate)}</td>
              <td className="num">{m.avgTokensPerSecond !== null ? `${m.avgTokensPerSecond.toFixed(1)} t/s` : '—'}</td>
              <td className="num">{formatCost(m.cost, m.unpricedRequests)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  if (!byProject.length) return <div className="us-chart-empty">当前时间范围内暂无项目记录</div>;
  return (
    <table className="us-table">
      <thead>
        <tr>
          <th>项目工作区</th>
          <th className="num">请求数</th>
          <th className="num">总 Token 与占比</th>
          <th className="num">API 估值</th>
        </tr>
      </thead>
      <tbody>
        {byProject.map(p => (
          <tr key={p.folder}>
            <td>
              <span className="us-model-name">{p.name}</span>
              <span className="us-model-sub">{p.folder}</span>
            </td>
            <td className="num">{p.requests.toLocaleString('zh-CN')}</td>
            <td className="num">
              <span className="us-share-track">
                <i className="us-share-fill" style={{ width: `${Math.round(p.share * 100)}%` }} />
              </span>
              {formatCompact(p.totalTokens)}
            </td>
            <td className="num">{formatCost(p.cost, p.unpricedRequests)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
