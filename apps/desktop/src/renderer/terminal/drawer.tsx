/** 统一右侧多标签终端抽屉：承接本机自用终端、Agent 交互式 Bash PTY 与后台服务只读输出。 */
import { Maximize2, Minimize2, Plus, Square, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { CopyButton } from '../components/markdown/copy';
import { HighlightedText } from '../components/markdown/syntax';
import { Tooltip } from '../components/ui';
import { cn } from '../lib/cn';
import type { Chat } from '../model';
import { useWorkbench } from '../store';
import { ServiceOutputView } from './service-view';
import { useTerminalStore, type TerminalTab } from './state';
import {
  TERM_BAR_RIGHT_CLASS, TERM_BODY_PANE_CLASS, TERM_CMDBAR_CLASS, TERM_COPY_BTN_CLASS,
  TERM_DANGER_BTN_CLASS, TERM_DRAWER_CLASS, TERM_EMPTY_BTN_CLASS, TERM_EMPTY_CLASS,
  TERM_ICON_BTN_CLASS, TERM_PILL_CLASS, TERM_SUBBAR_CLASS, TERM_SUB_LEFT_CLASS,
  TERM_SUB_PATH_CLASS, TERM_SUB_TITLE_CLASS, TERM_TABBAR_CLASS, TERM_TABS_CLASS,
  TERM_TAB_ACTIVE_CLASS, TERM_TAB_BADGE_PTY_CLASS, TERM_TAB_BADGE_SERVICE_CLASS,
  TERM_TAB_BASE_CLASS, TERM_TAB_CLOSE_CLASS, TERM_TAB_GLYPH_CLASS, TERM_TAB_IDLE_CLASS,
  TERM_TAB_LABEL_CLASS,
} from './styles';
import { XtermView } from './xterm-view';

interface TerminalDrawerProps {
  /** 当前会话对象。 */ chat: Chat;
  /** 是否处于通栏放大态。 */ expanded: boolean;
  /** 切换放大/还原。 */ onExpand(value: boolean): void;
  /** 收起终端抽屉（所有运行中终端与服务后台保活）。 */ onClose(): void;
  /** 停止后台服务后通知作业/服务面板刷新。 */ onServiceStopped?(): void;
}

const EMPTY_TABS: TerminalTab[] = [];

/** 40px 固定高度多标签顶栏 + 34px 固定副栏 + 严格 containment 视口，保证切换零 CLS。 */
export function TerminalDrawer({ chat, expanded, onExpand, onClose, onServiceStopped }: TerminalDrawerProps) {
  const client = useWorkbench(s => s.client);
  const session = useTerminalStore(s => s.sessions[chat.id]);
  const tabs = session?.tabs ?? EMPTY_TABS;
  const activeTab = tabs.find(t => t.id === session?.activeTabId) ?? tabs[0];
  const openNewLocal = useTerminalStore(s => s.openNewLocal);
  const selectTab = useTerminalStore(s => s.selectTab);
  const closeTab = useTerminalStore(s => s.closeTab);
  const killPty = useTerminalStore(s => s.killPty);
  const activeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [activeTab?.id, tabs.length]);

  const handleCloseTab = async (tab: TerminalTab) => {
    const isLast = tabs.length === 1 && tabs[0]?.id === tab.id;
    await closeTab(client, chat.id, tab.id);
    if (isLast) onClose();
  };

  return <aside className={TERM_DRAWER_CLASS} id="terminalDrawer" aria-label="终端与服务输出"
    data-terminal-drawer data-expanded={expanded ? 'true' : undefined}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
      // 焦点位于交互终端画布内时，将 Escape 透传给 Shell/CLI 程序。
      if ((event.target as Element | null)?.closest('.term-xterm-host')) return;
      event.preventDefault();
      event.stopPropagation();
      if (expanded) onExpand(false);
      else onClose();
    }}>
    <header className={TERM_TABBAR_CLASS}>
      <div className={TERM_TABS_CLASS} role="tablist" aria-label="终端标签">
        {tabs.map(tab => {
          const isActive = tab.id === activeTab?.id;
          const closable = tab.kind !== 'pty' || tab.status !== 'running';
          return <div key={tab.id} ref={isActive ? activeRef : undefined}
            className={cn(TERM_TAB_BASE_CLASS, isActive ? TERM_TAB_ACTIVE_CLASS : TERM_TAB_IDLE_CLASS)} role="tab" aria-selected={isActive}
            data-terminal-tab={tab.id} data-terminal-kind={tab.kind} tabIndex={0}
            title={tab.kind === 'pty' ? tab.command : tab.title}
            onClick={() => selectTab(chat.id, tab.id)}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                selectTab(chat.id, tab.id);
              }
            }}>
            <span className={TERM_TAB_GLYPH_CLASS} aria-hidden="true">&gt;_</span>
            <span className={TERM_TAB_LABEL_CLASS}>{tab.title}</span>
            {tab.kind === 'pty' && <span className={TERM_TAB_BADGE_PTY_CLASS}>代理</span>}
            {tab.kind === 'service' && <span className={TERM_TAB_BADGE_SERVICE_CLASS}>只读</span>}
            {closable && <button type="button" className={TERM_TAB_CLOSE_CLASS} data-terminal-tab-close={tab.id}
              aria-label={`关闭 ${tab.title}`} title={tab.kind === 'local' ? '关闭标签并清理进程' : '关闭日志标签（不停服）'}
              onClick={e => { e.stopPropagation(); void handleCloseTab(tab); }}>
              <X size={12} aria-hidden="true" />
            </button>}
          </div>;
        })}
      </div>
      <Tooltip text="新建本机终端">
        <button type="button" className={TERM_ICON_BTN_CLASS} data-terminal-add aria-label="新建本机终端"
          onClick={() => void openNewLocal(client, chat.id, chat.cwd)}>
          <Plus size={15} aria-hidden="true" />
        </button>
      </Tooltip>
      <div className={TERM_BAR_RIGHT_CLASS}>
        <Tooltip text={expanded ? '还原终端' : '放大终端'}>
          <button type="button" className={TERM_ICON_BTN_CLASS} data-terminal-expand aria-label={expanded ? '还原终端' : '放大终端'}
            aria-pressed={expanded} onClick={() => onExpand(!expanded)}>
            {expanded ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
          </button>
        </Tooltip>
        <Tooltip text="收起抽屉（终端后台保活）">
          <button type="button" className={TERM_ICON_BTN_CLASS} data-terminal-close aria-label="收起终端抽屉" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </Tooltip>
      </div>
    </header>

    {!activeTab ? <div className={TERM_EMPTY_CLASS}>
      <p>当前会话暂无打开的终端标签。</p>
      <button type="button" className={TERM_EMPTY_BTN_CLASS} onClick={() => void openNewLocal(client, chat.id, chat.cwd)}>
        <Plus size={14} aria-hidden="true" />新建本机终端
      </button>
    </div> : activeTab.kind === 'service' ? <ServiceOutputView
      key={`${chat.id}:${activeTab.runtimeEpoch}:${activeTab.id}`}
      chatId={chat.id}
      runtimeEpoch={activeTab.runtimeEpoch}
      service={activeTab.service}
      onStopped={onServiceStopped}
    /> : activeTab.kind === 'local' ? <div className={TERM_BODY_PANE_CLASS} data-terminal-view="local">
      <div className={TERM_SUBBAR_CLASS}>
        <div className={TERM_SUB_LEFT_CLASS}>
          <span className={TERM_SUB_TITLE_CLASS}>{activeTab.title}</span>
          <span className={TERM_SUB_PATH_CLASS} title={activeTab.cwd}>{activeTab.cwd}</span>
        </div>
        <span className={TERM_PILL_CLASS} data-state={activeTab.status === 'running' ? 'running' : 'stopped'}>
          {activeTab.status === 'running'
            ? '本机交互 · 关标签即清理'
            : activeTab.error
              ? `异常退出`
              : activeTab.exitCode !== undefined ? `已退出 · 退出码 ${activeTab.exitCode}` : '已退出'}
        </span>
      </div>
      <XtermView
        key={activeTab.id}
        terminalId={activeTab.id}
        interactive={activeTab.status === 'running'}
        active
        onInput={data => void client.terminal.write(activeTab.id, data)}
        onResize={(cols, rows) => void client.terminal.resize(activeTab.id, cols, rows)}
      />
    </div> : <div className={TERM_BODY_PANE_CLASS} data-terminal-view="pty">
      <div className={TERM_SUBBAR_CLASS}>
        <div className={TERM_SUB_LEFT_CLASS}>
          <span className={TERM_SUB_TITLE_CLASS}>代理交互终端</span>
          <span className={TERM_PILL_CLASS} data-state={activeTab.status}>
            {activeTab.status === 'running' ? '等待键盘交互'
              : activeTab.status === 'aborted' ? '已中止 · 未打断本轮'
                : activeTab.status === 'timed_out' ? '已超时'
                  : activeTab.exitCode !== undefined ? `已完成 · 退出码 ${activeTab.exitCode}` : '已完成'}
          </span>
        </div>
        {activeTab.status === 'running' && <button type="button" className={TERM_DANGER_BTN_CLASS} data-terminal-pty-kill
          onClick={() => void killPty(client, chat.id, activeTab.id)}>
          <Square size={11} aria-hidden="true" /><span>终止命令</span>
        </button>}
      </div>
      <div className={TERM_CMDBAR_CLASS} data-terminal-pty-command>
        <code title={activeTab.command}><HighlightedText text={activeTab.command} language="bash" /></code>
        <CopyButton className={TERM_COPY_BTN_CLASS} kind="pty-command" text={() => activeTab.command} label="复制命令" showLabel />
      </div>
      <XtermView
        key={activeTab.id}
        terminalId={activeTab.id}
        interactive={activeTab.status === 'running'}
        active
        onInput={data => void client.host.terminalWrite(chat.id, activeTab.runtimeEpoch, { terminalId: activeTab.id, data })}
        onResize={(cols, rows) => void client.host.terminalResize(chat.id, activeTab.runtimeEpoch, { terminalId: activeTab.id, cols, rows })}
      />
    </div>}
  </aside>;
}

/** 嵌入统一右侧抽屉的单终端标签页视图（不嵌套第二层终端标签栏）。 */
export function TerminalTabPane({ chat, terminalId, onServiceStopped }: {
  /** 当前会话。 */ chat: Chat;
  /** 目标终端或服务日志标识。 */ terminalId: string;
  /** 服务停止后的概览刷新回调。 */ onServiceStopped?: () => void;
}) {
  const client = useWorkbench(s => s.client);
  const tab = useTerminalStore(s => s.sessions[chat.id]?.tabs.find(item => item.id === terminalId));
  const openNewLocal = useTerminalStore(s => s.openNewLocal);
  const killPty = useTerminalStore(s => s.killPty);

  return <div id="terminalDrawer" className="flex flex-col flex-1 min-h-0 min-w-0 overflow-hidden" data-terminal-drawer="">
    {!tab ? <div className={TERM_EMPTY_CLASS}>
      <p>该终端标签已关闭。</p>
      <button type="button" className={TERM_EMPTY_BTN_CLASS} onClick={() => void openNewLocal(client, chat.id, chat.cwd)}>
        <Plus size={14} aria-hidden="true" />新建本机终端
      </button>
    </div> : tab.kind === 'service' ? <ServiceOutputView
      key={`${chat.id}:${tab.runtimeEpoch}:${tab.id}`}
      chatId={chat.id}
      runtimeEpoch={tab.runtimeEpoch}
      service={tab.service}
      onStopped={onServiceStopped}
    /> : tab.kind === 'local' ? <div className={TERM_BODY_PANE_CLASS} data-terminal-view="local">
      <div className={TERM_SUBBAR_CLASS}>
        <div className={TERM_SUB_LEFT_CLASS}>
          <span className={TERM_SUB_TITLE_CLASS}>{tab.title}</span>
          <span className={TERM_SUB_PATH_CLASS} title={tab.cwd}>{tab.cwd}</span>
        </div>
        <span className={TERM_PILL_CLASS} data-state={tab.status === 'running' ? 'running' : 'stopped'}>
          {tab.status === 'running'
            ? '本机交互 · 关标签即清理'
            : tab.error
              ? '异常退出'
              : tab.exitCode !== undefined ? `已退出 · 退出码 ${tab.exitCode}` : '已退出'}
        </span>
      </div>
      <XtermView
        key={tab.id}
        terminalId={tab.id}
        interactive={tab.status === 'running'}
        active
        onInput={data => void client.terminal.write(tab.id, data)}
        onResize={(cols, rows) => void client.terminal.resize(tab.id, cols, rows)}
      />
    </div> : <div className={TERM_BODY_PANE_CLASS} data-terminal-view="pty">
      <div className={TERM_SUBBAR_CLASS}>
        <div className={TERM_SUB_LEFT_CLASS}>
          <span className={TERM_SUB_TITLE_CLASS}>代理交互终端</span>
          <span className={TERM_PILL_CLASS} data-state={tab.status}>
            {tab.status === 'running' ? '等待键盘交互'
              : tab.status === 'aborted' ? '已中止 · 未打断本轮'
                : tab.status === 'timed_out' ? '已超时'
                  : tab.exitCode !== undefined ? `已完成 · 退出码 ${tab.exitCode}` : '已完成'}
          </span>
        </div>
        {tab.status === 'running' && <button type="button" className={TERM_DANGER_BTN_CLASS} data-terminal-pty-kill
          onClick={() => void killPty(client, chat.id, tab.id)}>
          <Square size={11} aria-hidden="true" /><span>终止命令</span>
        </button>}
      </div>
      <div className={TERM_CMDBAR_CLASS} data-terminal-pty-command>
        <code title={tab.command}><HighlightedText text={tab.command} language="bash" /></code>
        <CopyButton className={TERM_COPY_BTN_CLASS} kind="pty-command" text={() => tab.command} label="复制命令" showLabel />
      </div>
      <XtermView
        key={tab.id}
        terminalId={tab.id}
        interactive={tab.status === 'running'}
        active
        onInput={data => void client.host.terminalWrite(chat.id, tab.runtimeEpoch, { terminalId: tab.id, data })}
        onResize={(cols, rows) => void client.host.terminalResize(chat.id, tab.runtimeEpoch, { terminalId: tab.id, cols, rows })}
      />
    </div>}
  </div>;
}
