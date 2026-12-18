/** 自绘标题栏将窗口生命周期委托给原生桥接。 */
import { memo, useEffect, useState } from 'react';
import { Mountain } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { Tooltip } from '../components/ui';
import { cn } from '../lib/cn';
import { OverviewIcon } from '../overview/icon';
import { selectChatRightDrawer, useRightDrawerStore } from '../right-drawer/store';
import { isMac, primaryShortcut } from '../shortcuts';
import { useWorkbench } from '../store';
import { withViewTransition } from '../lib/view-transition';
import {
  AGENT_SHORTCUT_BTN_CLASS,
  AGENT_SHORTCUTS_CLASS,
  PI_LOGO_WRAP_CLASS,
  PI_SHINE_SWEEP_CLASS,
  PRESS_ACTIVE_CLASS,
  SIDEBAR_TOGGLE_BTN_CLASS,
  TITLEBAR_BASE_CLASS,
  TITLEBAR_BRAND_BTN_CLASS,
  TITLEBAR_CENTER_CLASS,
  TITLEBAR_EXPANDED_CLASS,
  TITLEBAR_ICON_BTN_CLASS,
  TITLEBAR_LEFT_CLASS,
  TITLEBAR_RIGHT_CLASS,
  WIN_CONTROLS_CLASS,
  WIN_CTL_BTN_CLASS,
  WIN_CTL_CLOSE_BTN_CLASS,
} from './shell.styles';

const closeLabel = isMac ? '隐藏主窗口' : '关闭到系统托盘';

interface TitlebarProps {
  /** 欢迎页入口。 */
  home(): void;
  /** 切换侧栏。 */
  toggle(): void;
  /** 打开全局搜索。 */
  search(): void;
  /** 直达当前目录的原生角色与代理设置。 */
  configure(page: 'agents' | 'models'): void;
}

/** 保留独立于窗口控件的标题栏拖动与系统双击区域。 */
export const Titlebar = memo(function Titlebar({ home, toggle, search, configure }: TitlebarProps) {
  const theme = useWorkbench(s => s.prefs.theme);
  const prefer = useWorkbench(s => s.prefer);
  const show = useWorkbench(s => s.show);
  const fallback = useWorkbench(s => s.project);
  const activeId = useWorkbench(s => s.active);
  const chat = useWorkbench(useShallow(s => {
    const item = s.chats.find(entry => entry.id === s.active);
    return item ? { cwd: item.cwd, name: item.name, title: item.title } : null;
  }));
  const collapsed = useWorkbench(s => s.collapsed);
  const overviewOpen = useWorkbench(s => s.overviewOpen);
  const toggleOverview = useWorkbench(s => s.toggleOverview);
  const rightDrawerOpen = useRightDrawerStore(s => selectChatRightDrawer(s, activeId).open);
  const toggleRightDrawer = useRightDrawerStore(s => s.toggle);
  const unread = useWorkbench(s => s.collapsed && s.chats.some(item => item.unread));
  const pending = useWorkbench(s => s.collapsed && s.chats.some(item => item.id !== s.active && (item.requests.length > 0 || item.blocked === 'unknown')));
  const target = chat ?? fallback;

  return <header className={cn(TITLEBAR_BASE_CLASS, !collapsed && TITLEBAR_EXPANDED_CLASS)} id="titlebar">
    <div className={TITLEBAR_LEFT_CLASS}>
      <Tooltip text="返回欢迎页"><button type="button" className={TITLEBAR_BRAND_BTN_CLASS} id="brandHomeBtn" aria-label="返回欢迎页" onClick={home}>
        <span className={PI_LOGO_WRAP_CLASS} aria-hidden="true">
          <svg viewBox="0 0 64 64" width="18" height="18" className="pi-svg">
            <defs>
              <linearGradient id="m2PrismGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="var(--prism-pink)" /><stop offset="50%" stopColor="var(--prism-violet)" /><stop offset="100%" stopColor="var(--prism-cyan)" />
              </linearGradient>
            </defs>
            <path fill="url(#m2PrismGrad)" d="M9 13h46v9h-9v33h-9V22h-9v16h-9V22H9z" />
            <rect x="19" y="39" width="9" height="3" fill="url(#m2PrismGrad)" opacity="0.65" />
            <rect x="19" y="43" width="9" height="2.5" fill="url(#m2PrismGrad)" opacity="0.32" />
          </svg>
          <span className={PI_SHINE_SWEEP_CLASS} />
        </span>
      </button></Tooltip>
      <Tooltip text={collapsed ? '展开左侧栏' : '收起左侧栏'} shortcut={primaryShortcut('B')}><button type="button" className={SIDEBAR_TOGGLE_BTN_CLASS} id="sidebarToggleBtn" aria-controls="sidebar" aria-expanded={!collapsed}
        aria-label={`${collapsed ? '展开' : '收起'}左侧栏${pending ? '，有后台请求待处理' : ''}${unread ? '，有未读消息' : ''}`}
        data-unread={unread ? '' : undefined} data-pending={pending ? '' : undefined} onClick={toggle}>
        <span id="sidebarToggleIcon" aria-hidden="true"><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.35">
          <rect x="2" y="2.5" width="12" height="11" rx="1.8" />
          {collapsed ? <line x1="6.5" y1="2.5" x2="6.5" y2="13.5" /> : <path d="M3.8 2.5H6.5V13.5H3.8A1.8 1.8 0 0 1 2 11.7V4.3A1.8 1.8 0 0 1 3.8 2.5Z" fill="currentColor" stroke="none" />}
        </svg></span>
      </button></Tooltip>
      <Tooltip text="全局搜索会话" shortcut={primaryShortcut('K')}><button type="button" className={cn(TITLEBAR_ICON_BTN_CLASS, PRESS_ACTIVE_CLASS)} id="searchBtn" aria-label="全局搜索会话" onClick={search}>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
          <circle cx="7.2" cy="7.2" r="4.6" /><line x1="10.8" y1="10.8" x2="13.8" y2="13.8" />
        </svg>
      </button></Tooltip>
    </div>
    <div className={TITLEBAR_CENTER_CLASS} id="headerBreadcrumb" title={target.cwd}>
      <span className="whitespace-nowrap overflow-hidden text-ellipsis max-[850px]:shrink-0 max-[540px]:hidden">{target.name || '无项目'}</span>
      <span className="m2-crumb-sep text-ink-faint max-[540px]:hidden">/</span>
      <span className="m2-crumb-title text-ink font-medium overflow-hidden text-ellipsis whitespace-nowrap">{chat?.title ?? '新建会话'}</span>
    </div>
    <div className={TITLEBAR_RIGHT_CLASS}>
      <div className={AGENT_SHORTCUTS_CLASS}>
        <Tooltip text="模型角色"><button type="button" className={AGENT_SHORTCUT_BTN_CLASS} aria-label="模型角色"
          aria-haspopup="dialog" onClick={() => configure('models')}>
          <svg viewBox="0 0 18 18" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.4"
            strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
            <path d="M2 6 9 2l7 4-7 4z" />
            <path d="m2 9 7 4 7-4m-14 3 7 4 7-4" />
          </svg>
        </button></Tooltip>
        <Tooltip text="子代理设置"><button type="button" className={AGENT_SHORTCUT_BTN_CLASS} aria-label="子代理设置"
          aria-haspopup="dialog" onClick={() => configure('agents')}>
          <svg viewBox="0 0 18 18" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.35"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 2v3M5 5h8v2h2v6h-2v2H5v-2H3V7h2zM1 9v2m16-2v2" />
            <path d="M7 9v2m4-2v2" strokeWidth="1.9" />
          </svg>
        </button></Tooltip>
        <Tooltip text={overviewOpen ? '隐藏概览' : '显示概览'}><button type="button" className={AGENT_SHORTCUT_BTN_CLASS}
          aria-label="切换概览" aria-pressed={overviewOpen} data-overview-toggle onClick={() => withViewTransition(toggleOverview)}>
          <OverviewIcon size={16} />
        </button></Tooltip>
        <Tooltip text={!activeId ? '进入会话后可打开右侧抽屉' : rightDrawerOpen ? '收起右侧抽屉' : '打开右侧抽屉'}><button
          type="button"
          id="rightDrawerToggleBtn"
          className={AGENT_SHORTCUT_BTN_CLASS}
          aria-label="切换右侧抽屉"
          aria-pressed={Boolean(activeId && rightDrawerOpen)}
          aria-expanded={Boolean(activeId && rightDrawerOpen)}
          data-right-drawer-toggle=""
          disabled={!activeId}
          onClick={() => { if (activeId) withViewTransition(() => toggleRightDrawer(activeId)); }}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.35" aria-hidden="true">
            <rect x="2" y="2.5" width="12" height="11" rx="1.8" />
            {activeId && rightDrawerOpen
              ? <path d="M9.5 2.5h2.7A1.8 1.8 0 0 1 14 4.3v7.4a1.8 1.8 0 0 1-1.8 1.8H9.5V2.5Z" fill="currentColor" stroke="none" />
              : <line x1="9.5" y1="2.5" x2="9.5" y2="13.5" />}
          </svg>
        </button></Tooltip>
      </div>
      <Tooltip text="探索背景"><button type="button" className={AGENT_SHORTCUT_BTN_CLASS} id="exploreBackgroundBtn"
        aria-label="探索背景" aria-haspopup="dialog" onClick={() => withViewTransition(() => show('explore'))}
        onPointerDown={event => {
          // 鼠标打开时保留输入器或正文的原焦点与选区；键盘打开时回到入口。
          if (event.isPrimary && event.button === 0) event.preventDefault();
        }}>
        <Mountain size={16} aria-hidden="true" />
      </button></Tooltip>
      <Tooltip text={theme === 'dark' ? '切换浅色主题' : '切换深色主题'}><button type="button" className={cn(TITLEBAR_ICON_BTN_CLASS, PRESS_ACTIVE_CLASS)} id="themeToggleBtn" aria-label="切换主题" onClick={() => prefer({ theme: theme === 'dark' ? 'light' : 'dark' })}>
        <span id="themeIcon" aria-hidden="true"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
          {theme === 'dark' ? <><circle cx="8" cy="8" r="3" /><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" /></> : <path d="M12.8 9.9A5.4 5.4 0 0 1 6.1 3.2a5.5 5.5 0 1 0 6.7 6.7Z" />}
        </svg></span>
      </button></Tooltip>
      <WindowControls />
    </div>
  </header>;
});

/** 工作台与探索使用同一套原生窗控；不代理其他工作台动作。 */
export function WindowControls({ className }: { /** 探索模式的独立摆放与表面样式。 */ className?: string }) {
  const native = useWorkbench(s => s.client.window);
  const [maximized, setMaximized] = useState(false);
  const maximizeLabel = isMac ? (maximized ? '退出全屏' : '进入全屏') : (maximized ? '还原窗口' : '最大化');
  useEffect(() => {
    // 先接收状态推送，避免首个异步查询覆盖刚刚发生的最大化。
    let initial = true;
    const off = native.onMaximized(value => { initial = false; setMaximized(value); });
    void native.isMaximized().then(value => { if (initial) setMaximized(value); });
    return () => { initial = false; off(); };
  }, [native]);

  return <div className={cn(WIN_CONTROLS_CLASS, className)} role="group" aria-label="窗口控制">
    <button type="button" className={WIN_CTL_BTN_CLASS} title="最小化" aria-label="最小化" onClick={() => void native.minimize()}>
      <svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><line x1="1.5" y1="6" x2="10.5" y2="6" /></svg>
    </button>
    <button type="button" className={WIN_CTL_BTN_CLASS} title={maximizeLabel} aria-label={maximizeLabel} onClick={() => void native.toggleMaximize()}>
      <svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.15" aria-hidden="true">
        {maximized ? <><rect x="2" y="3.5" width="6.5" height="6.5" rx="0.8" /><path d="M3.8 3.5V2.4c0-.4.3-.7.7-.7h5.1c.4 0 .7.3.7.7v5.1c0 .4-.3.7-.7.7H8.5" /></> : <rect x="1.8" y="1.8" width="8.4" height="8.4" rx="0.8" />}
      </svg>
    </button>
    <button type="button" className={WIN_CTL_CLOSE_BTN_CLASS} title={closeLabel} aria-label={closeLabel} onClick={() => void native.close()}>
      <svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" aria-hidden="true"><path d="m2.2 2.2 7.6 7.6m0-7.6-7.6 7.6" /></svg>
    </button>
  </div>;
}
