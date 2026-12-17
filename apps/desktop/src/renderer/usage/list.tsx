/** 展示所有原生窗口和重置权益，按供应商及脱敏账号分组。 */
import type { ProviderUsage, ProviderUsageLimit } from '@omp-bot/protocol';
import { ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ProviderAvatar } from '../panels/provider-avatar';
import { amount, percent, reading, resetTime, tightest } from './amounts';
import {
  QUOTA_ACCOUNT,
  QUOTA_ACCOUNT_META,
  QUOTA_ACCOUNT_NAME,
  QUOTA_ACCOUNT_TITLE,
  QUOTA_BADGE,
  QUOTA_LIMIT,
  QUOTA_LIMIT_HEAD,
  QUOTA_LIST,
  QUOTA_METER_FILL,
  QUOTA_METER_LIMIT,
  QUOTA_METER_SUMMARY,
  QUOTA_PROVIDER,
  QUOTA_PROVIDER_TITLE,
  QUOTA_SUMMARY_BTN,
  QUOTA_SWITCH_PRIMARY,
  QUOTA_SWITCH_SUBTLE,
} from './styles';

interface LimitProps {
  /** 原生用量窗口。 */ limit: ProviderUsageLimit;
  /** 显示已用而非剩余。 */ used: boolean;
}

function Meter({ limit, used, variant }: LimitProps & { /** 进度条所在位置变体。 */ variant: 'summary' | 'limit' }) {
  const ratio = used ? limit.usedPercent : limit.remainingPercent;
  return ratio === undefined ? null : <span className={variant === 'summary' ? QUOTA_METER_SUMMARY : QUOTA_METER_LIMIT} aria-hidden="true">
    <i className={QUOTA_METER_FILL} style={{ width: `${Math.min(100, Math.max(0, ratio))}%` }} />
  </span>;
}

function LimitRow({ limit, used, now }: LimitProps & { /** 用于计算相对时间的当前时刻。 */ now: number }) {
  const reset = limit.restoresAt ?? limit.resetsAt ?? limit.expiresAt;
  const amounts = [];
  if (limit.used !== undefined) amounts.push(`已用 ${amount(limit.used, limit.unit)}`);
  if (limit.remaining !== undefined) amounts.push(`剩余 ${amount(limit.remaining, limit.unit)}`);
  if (limit.limit !== undefined) amounts.push(`上限 ${amount(limit.limit, limit.unit)}`);
  return <div className={QUOTA_LIMIT}>
    <div className={QUOTA_LIMIT_HEAD}><strong>{limit.label}{limit.shared && ' · 共享'}</strong>
      {reset !== undefined && <time title={new Date(reset).toLocaleString('zh-CN')}>{resetTime(limit, now)}</time>}
      <b>{reading(limit, used)}</b>
    </div>
    <Meter limit={limit} used={used} variant="limit" />
    {!!amounts.length && <small>{amounts.join(' · ')}</small>}
    {!!limit.shares?.length && <small>消耗占比：{limit.shares.map(share => `${share.modelId} ${percent(share.usedPercent)}`).join(' · ')}</small>}
  </div>;
}

interface ListProps {
  /** 已过滤不支持目标的报告。 */ rows: ProviderUsage[];
  /** 切换已用和剩余。 */ used: boolean;
  /** 直接展开全部账号。 */ detailed: boolean;
  /** 正在提交全局优先账号切换。 */ switching?: boolean;
  /** 在底栏浮层直接设置或取消全局默认优先账号。 */ onPrefer?: (providerId: string, credentialId: number | null) => void;
}

/** 弹出时才启动倒计时；折叠行仍能逐家展开。 */
export function UsageList({ rows, used, detailed, switching, onPrefer }: ListProps) {
  const [now, setNow] = useState(Date.now);
  const [expanded, setExpanded] = useState<string>();
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(tick);
  }, []);
  return <div className={QUOTA_LIST}>
    {rows.map(provider => {
      const limit = tightest(provider) ?? provider.accounts[0]?.limits[0];
      const open = detailed || expanded === provider.id;
      const brand = <><ProviderAvatar icon={provider.icon} name={provider.name} /><strong title={provider.name}>{provider.name}</strong></>;
      return <section key={provider.id} className={QUOTA_PROVIDER}>
        {detailed ? <h3 className={QUOTA_PROVIDER_TITLE}>{brand}</h3> : <button className={QUOTA_SUMMARY_BTN} type="button" aria-expanded={open}
          onClick={() => setExpanded(open ? undefined : provider.id)}>
          {brand}
          {limit && <><time>{resetTime(limit, now)}</time><Meter limit={limit} used={used} variant="summary" /><b>{reading(limit, used)}</b></>}
          <ChevronRight size={14} />
        </button>}
        {open && provider.accounts.map(({ credentialId, label, preferred, switchable, updatedAt, limits, resets }, index) => (
          <div key={credentialId ?? index} className={QUOTA_ACCOUNT} data-preferred={preferred ? 'true' : undefined}>
            <div className={QUOTA_ACCOUNT_NAME}>
              <div className={QUOTA_ACCOUNT_TITLE}>
                <strong>{label}</strong>
                {preferred && <span className={QUOTA_BADGE} data-quota-preferred>当前优先</span>}
              </div>
              <div className={QUOTA_ACCOUNT_META}>
                <time title={new Date(updatedAt).toLocaleString('zh-CN')}>{updatedAt > now - 60_000 ? '刚刚更新' : `${Math.floor((now - updatedAt) / 60_000)} 分钟前更新`}</time>
                {switchable && credentialId !== undefined && onPrefer && (preferred
                  ? <button type="button" className={QUOTA_SWITCH_SUBTLE} disabled={switching}
                    data-quota-prefer="auto" onClick={() => onPrefer(provider.id, null)}>恢复自动</button>
                  : <button type="button" className={QUOTA_SWITCH_PRIMARY} disabled={switching}
                    data-quota-prefer={credentialId} aria-label={`将 ${label} 设为默认优先账号`}
                    onClick={() => onPrefer(provider.id, credentialId)}>设为优先</button>)}
              </div>
            </div>
            {limits.map((entry, i) => <LimitRow key={i} limit={entry} used={used} now={now} />)}
            {resets && <small>重置次数 {resets.available}
              {resets.redeemable !== undefined && ` · 当前可用 ${resets.redeemable}`}
              {resets.expiresAt !== undefined && ` · ${new Date(resets.expiresAt).toLocaleString('zh-CN')} 到期`}
              {resets.restoresAt !== undefined && ` · ${new Date(resets.restoresAt).toLocaleString('zh-CN')} 恢复`}
            </small>}
          </div>
        ))}
      </section>;
    })}
  </div>;
}
