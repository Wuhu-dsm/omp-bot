/** 全局底栏的原生额度，与单轮消耗、上下文窗口统计分开。 */
import type { ProviderScope, ProviderUsage } from '@omp-bot/protocol';
import { ArrowUpDown, BarChart3, Check, RefreshCw, SlidersHorizontal, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState, type RefObject } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { LoadingState } from '../components/ui';
import { ProviderAvatar } from '../panels/provider-avatar';
import { providerScope } from '../provider-scope';
import { useWorkbench } from '../store';
import { reading, tightest } from './amounts';
import { UsageList } from './list';
import { publishSharedQuota } from './shared-quota';
import {
  QUOTA_BUTTON,
  QUOTA_CHOICES_PANEL,
  QUOTA_CHOICE_BTN,
  QUOTA_ERROR_MSG,
  QUOTA_PANEL_BTN,
  QUOTA_PANEL_HEADER,
  QUOTA_PANEL_TITLE,
  QUOTA_REFRESH_PANEL,
  QUOTA_REFRESH_STRIP,
  QUOTA_SPIN_ICON,
  QUOTA_STATUS_MSG,
  QUOTA_STRIP,
  QUOTA_TABS,
  QUOTA_TAB_BTN,
  QUOTA_VALUES,
  QUOTA_VIEW_PANEL,
} from './styles';
import { useUsage } from './use-usage';

export { TodayTokenBar } from './today-token';

interface BarProps {
  /** 允许从底栏任意位置右键打开选择菜单。 */ choices: RefObject<HTMLDivElement | null>;
}

/** 常驻挂载底栏用量区；切换聊天或工作区由内部静默重查，避免卸载清空闪烁。 */
export function ProviderUsageBar({ choices }: BarProps) {
  const scope = useWorkbench(useShallow(providerScope));
  return <UsageWorkspace scope={scope} choices={choices} />;
}

const allVisible: string[] = [];

function UsageWorkspace({ choices, scope }: BarProps & { /** 宿主将二次核验的范围。 */ scope: ProviderScope }) {
  const { rows, busy, refreshing, failed, refresh } = useUsage(scope);
  const providersApi = useWorkbench(s => s.client.providers);
  const hidden = useWorkbench(s => s.prefs.hiddenUsageProviders ?? allVisible);
  const hideTodayToken = useWorkbench(s => Boolean(s.prefs.hideTodayToken));
  const prefer = useWorkbench(s => s.prefer);
  useEffect(() => {
    publishSharedQuota({ rows, busy, refreshing, failed, refresh });
  }, [rows, busy, refreshing, failed, refresh]);
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState(false);
  const [detailed, setDetailed] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string>();
  const summaries = useMemo(() => rows.flatMap(provider => {
    if (hidden.includes(provider.id)) return [];
    const limit = tightest(provider);
    return limit ? [{ provider, limit }] : [];
  }), [rows, hidden]);
  const retry = failed ? '用量刷新失败，点击重试' : '刷新使用量';
  const renderRefreshButton = (className: string) => (
    <button
      type="button"
      className={className}
      disabled={refreshing}
      data-refreshing={refreshing ? 'true' : undefined}
      title={retry}
      aria-label={retry}
      onClick={refresh}
    >
      {refreshing ? <RefreshCw size={14} className={QUOTA_SPIN_ICON} /> : failed ? <TriangleAlert size={15} /> : <RefreshCw size={14} />}
    </button>
  );

  function toggle(provider: ProviderUsage) {
    prefer({ hiddenUsageProviders: hidden.includes(provider.id)
      ? hidden.filter(id => id !== provider.id) : [...hidden, provider.id] });
  }

  async function switchAccount(providerId: string, credentialId: number | null) {
    if (switching) return;
    setSwitching(true);
    setSwitchError(undefined);
    try {
      await providersApi.prefer(scope, providerId, credentialId);
    } catch {
      setSwitchError('切换默认优先账号失败，请重试');
    } finally {
      setSwitching(false);
    }
  }

  return <>
    {(!!rows.length || failed) && <div className={QUOTA_STRIP}>
      <button type="button" className={QUOTA_BUTTON} popoverTarget="quota-view" aria-expanded={open}
        aria-label="供应商使用量" title="查看使用量，右键选择底栏展示项">
        {summaries.length ? <>剩余<span className={QUOTA_VALUES}>
          {summaries.map(({ provider, limit }) => <span key={provider.id} data-quota={provider.id}
            title={`${provider.name} · ${limit.label} · 剩余 ${reading(limit, false)}`}>
            <ProviderAvatar icon={provider.icon} name={provider.name} />{reading(limit, false)}
          </span>)}
        </span></> : '使用量'}
      </button>
      {renderRefreshButton(QUOTA_REFRESH_STRIP)}
    </div>}
    <section id="quota-view" className={QUOTA_VIEW_PANEL} popover="auto" aria-label="供应商使用量" onToggle={event => {
      if (event.target === event.currentTarget) setOpen(event.newState === 'open');
    }}>
      <header className={QUOTA_PANEL_HEADER}><h2 className={QUOTA_PANEL_TITLE}>使用量</h2>{renderRefreshButton(QUOTA_REFRESH_PANEL)}
        <button type="button" className={QUOTA_PANEL_BTN} onClick={() => setUsed(!used)} aria-label={used ? '切换为剩余' : '切换为已用'}>
          {used ? '已用' : '剩余'}<ArrowUpDown size={13} />
        </button>
        <button type="button" className={QUOTA_PANEL_BTN} popoverTarget="quota-choices" title="选择底栏展示项" aria-label="选择底栏展示项"><SlidersHorizontal size={15} /></button>
      </header>
      <div className={QUOTA_TABS}>
        <button type="button" className={QUOTA_TAB_BTN} aria-pressed={detailed} onClick={() => setDetailed(true)}>详细</button>
        <button type="button" className={QUOTA_TAB_BTN} aria-pressed={!detailed} onClick={() => setDetailed(false)}>精简</button>
      </div>
      {failed && <p className={QUOTA_STATUS_MSG} role="status">{rows.length ? '刷新失败，显示上次结果' : '未能读取使用量，请重试'}</p>}
      {switchError && <p role="status" className={QUOTA_ERROR_MSG}>{switchError}</p>}
      {!rows.length && !failed && (busy
        ? <LoadingState variant="inline" label="正在查询…" />
        : <p className={QUOTA_STATUS_MSG} role="status">暂无可查询的使用量</p>)}
      {open && <UsageList rows={rows} used={used} detailed={detailed} switching={switching} onPrefer={switchAccount} />}
    </section>
    <div id="quota-choices" className={QUOTA_CHOICES_PANEL} popover="auto" ref={choices} role="group" aria-label="底栏用量展示项">
      {rows.map(provider => <button type="button" className={QUOTA_CHOICE_BTN} role="checkbox" key={provider.id} aria-checked={!hidden.includes(provider.id)}
        onClick={() => toggle(provider)}>
        <Check size={15} /><ProviderAvatar icon={provider.icon} name={provider.name} />
        <span title={provider.name}>{provider.name}</span>使用量
      </button>)}
      {!rows.length && <button type="button" className={QUOTA_CHOICE_BTN} disabled={busy || refreshing} onClick={refresh}>
        {busy || refreshing
          ? <LoadingState variant="compact" label="正在查询…" />
          : <><RefreshCw size={14} />{failed ? '重试查询使用量' : '查询供应商使用量'}</>}
      </button>}
      <button type="button" className={QUOTA_CHOICE_BTN} role="checkbox" aria-checked={!hideTodayToken}
        onClick={() => prefer({ hideTodayToken: !hideTodayToken })}>
        <Check size={15} /><BarChart3 size={14} />
        <span>今日 Token 用量</span>
      </button>
    </div>
  </>;
}
