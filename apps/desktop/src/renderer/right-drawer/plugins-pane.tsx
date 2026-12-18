/** 右侧抽屉「扩展插件」内嵌视图：直接在当前工作区查看并授权/撤销候选插件，不再跳出设置弹窗。 */
import { RefreshCw, Shield } from 'lucide-react';
import { useMemo } from 'react';
import type { ProviderScope } from '@omp-bot/protocol';
import { LoadingState } from '../components/ui';
import type { Chat } from '../model';
import { useProviderDirectory } from '../panels/provider-directory';
import {
  PROVIDER_BUTTON,
  PROVIDER_NOTE,
  PROVIDER_NOTICES,
  PROVIDER_PLUGINS,
  PROVIDER_READ_STATUS,
  PROVIDER_ROW_ITEM,
  PROVIDER_ROW_TEXT,
} from '../panels/provider-settings.styles';
import { useWorkbench } from '../store';
import { RD_PANE_SCROLL_CLASS, RD_PANE_SUBHEAD_CLASS } from './styles';

/** 内嵌于统一右侧抽屉的扩展插件授权面板。 */
export function PluginsPane({ chat }: { /** 当前会话。 */ chat: Chat }) {
  const api = useWorkbench(state => state.client.providers);
  const scope = useMemo<ProviderScope>(() => ({
    cwd: chat.cwd,
    ...(chat.tab?.tabId ? { tabId: chat.tab.tabId } : {}),
    ...(chat.path ? { sessionPath: chat.path } : {}),
  }), [chat.cwd, chat.path, chat.tab?.tabId]);
  const directory = useProviderDirectory(api, scope);
  const { catalog, reading, readFailed, busy, notice } = directory;

  return <div className={RD_PANE_SCROLL_CLASS} data-plugins-pane="">
    <div className={RD_PANE_SUBHEAD_CLASS}>
      <Shield size={15} className="text-[var(--sa-link,var(--prism-violet))] flex-none" aria-hidden="true" />
      <h3 className="m-0 text-[14px] font-semibold text-ink flex-1">扩展插件</h3>
      <button type="button" className={PROVIDER_BUTTON} disabled={busy || reading} onClick={() => void directory.read()}>
        <RefreshCw size={13} aria-hidden="true" />刷新
      </button>
    </div>

    <p className={PROVIDER_NOTE}>
      插件可在本机执行代码。仅向信任的文件授权，授权仅对当前工作区和本次启动有效。
    </p>

    {(catalog?.warning || readFailed || notice) && (
      <div className={PROVIDER_NOTICES} role="status">
        {catalog?.warning && <p>{catalog.warning}</p>}
        {readFailed && <p>未能读取扩展插件目录，可刷新重试。</p>}
        {notice && <p data-error={!!notice.error}>{notice.text}</p>}
      </div>
    )}

    {reading && !catalog ? (
      <LoadingState variant="panel" className={PROVIDER_READ_STATUS} label="正在读取扩展插件…" />
    ) : catalog?.plugins.length ? (
      <ul className={PROVIDER_PLUGINS} aria-label="候选插件">
        {catalog.plugins.map(plugin => (
          <li key={plugin.path} className={PROVIDER_ROW_ITEM}>
            <div className={PROVIDER_ROW_TEXT}>
              <code title={plugin.path}>{plugin.path}</code>
              <span className={PROVIDER_NOTE}>{plugin.trusted ? '本次已授权' : '未授权'}</span>
            </div>
            <button
              type="button"
              className={PROVIDER_BUTTON}
              data-provider-trust={plugin.path}
              disabled={busy}
              onClick={() => { void directory.trust(plugin.path, !plugin.trusted); }}
            >
              {plugin.trusted ? '撤销授权' : '授权插件'}
            </button>
          </li>
        ))}
      </ul>
    ) : (
      <p className={PROVIDER_READ_STATUS}>当前工作区没有候选插件。</p>
    )}
  </div>;
}
