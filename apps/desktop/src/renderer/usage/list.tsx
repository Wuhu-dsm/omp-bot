/** 展示所有原生窗口和重置权益，按供应商及脱敏账号分组。 */
import type { ProviderUsage, ProviderUsageLimit } from '@omp-bot/protocol';
import { ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ProviderAvatar } from '../panels/provider-avatar';
import { amount, percent, reading, resetTime, tightest } from './amounts';

interface LimitProps {
  /** 原生用量窗口。 */ limit: ProviderUsageLimit;
  /** 显示已用而非剩余。 */ used: boolean;
}

function Meter({ limit, used }: LimitProps) {
  const ratio = used ? limit.usedPercent : limit.remainingPercent;
  return ratio === undefined ? null : <span className="quota-meter" aria-hidden="true">
    <i style={{ width: `${Math.min(100, Math.max(0, ratio))}%` }} />
  </span>;
}

function LimitRow({ limit, used, now }: LimitProps & { /** 用于计算相对时间的当前时刻。 */ now: number }) {
  const reset = limit.restoresAt ?? limit.resetsAt ?? limit.expiresAt;
  const amounts = [];
  if (limit.used !== undefined) amounts.push(`已用 ${amount(limit.used, limit.unit)}`);
  if (limit.remaining !== undefined) amounts.push(`剩余 ${amount(limit.remaining, limit.unit)}`);
  if (limit.limit !== undefined) amounts.push(`上限 ${amount(limit.limit, limit.unit)}`);
  return <div className="quota-limit">
    <div><strong>{limit.label}{limit.shared && ' · 共享'}</strong>
      {reset !== undefined && <time title={new Date(reset).toLocaleString('zh-CN')}>{resetTime(limit, now)}</time>}
      <b>{reading(limit, used)}</b>
    </div>
    <Meter limit={limit} used={used} />
    {!!amounts.length && <small>{amounts.join(' · ')}</small>}
    {!!limit.shares?.length && <small>消耗占比：{limit.shares.map(share => `${share.modelId} ${percent(share.usedPercent)}`).join(' · ')}</small>}
  </div>;
}

interface ListProps {
  /** 已过滤不支持目标的报告。 */ rows: ProviderUsage[];
  /** 切换已用和剩余。 */ used: boolean;
  /** 直接展开全部账号。 */ detailed: boolean;
}

/** 弹出时才启动倒计时；折叠行仍能逐家展开。 */
export function UsageList({ rows, used, detailed }: ListProps) {
  const [now, setNow] = useState(Date.now);
  const [expanded, setExpanded] = useState<string>();
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(tick);
  }, []);
  return <div className="quota-list">
    {rows.map(provider => {
      const limit = tightest(provider) ?? provider.accounts[0]?.limits[0];
      const open = detailed || expanded === provider.id;
      const brand = <><ProviderAvatar icon={provider.icon} name={provider.name} /><strong title={provider.name}>{provider.name}</strong></>;
      return <section key={provider.id} className="quota-provider">
        {detailed ? <h3>{brand}</h3> : <button className="quota-summary" type="button" aria-expanded={open}
          onClick={() => setExpanded(open ? undefined : provider.id)}>
          {brand}
          {limit && <><time>{resetTime(limit, now)}</time><Meter limit={limit} used={used} /><b>{reading(limit, used)}</b></>}
          <ChevronRight size={14} />
        </button>}
        {open && provider.accounts.map(({ label, updatedAt, limits, resets }, index) => <div key={index} className="quota-account">
          <div className="quota-account-name"><strong>{label}</strong>
            <time title={new Date(updatedAt).toLocaleString('zh-CN')}>{updatedAt > now - 60_000 ? '刚刚更新' : `${Math.floor((now - updatedAt) / 60_000)} 分钟前更新`}</time>
          </div>
          {limits.map((entry, i) => <LimitRow key={i} limit={entry} used={used} now={now} />)}
          {resets && <small>重置次数 {resets.available}
            {resets.redeemable !== undefined && ` · 当前可用 ${resets.redeemable}`}
            {resets.expiresAt !== undefined && ` · ${new Date(resets.expiresAt).toLocaleString('zh-CN')} 到期`}
            {resets.restoresAt !== undefined && ` · ${new Date(resets.restoresAt).toLocaleString('zh-CN')} 恢复`}
          </small>}
        </div>)}
      </section>;
    })}
  </div>;
}
