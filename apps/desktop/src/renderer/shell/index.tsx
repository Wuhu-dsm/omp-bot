/** 桌面壳层负责导航、快捷键和舞台位置，不接管会话内容与弹窗。 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Moon, Sculpture } from '../effects';
import type { Project } from '../model';
import { Resources } from '../panels';
import { isMac, primaryShortcut } from '../shortcuts';
import { ProviderUsageBar, TodayTokenBar } from '../usage';
import { useWorkbench } from '../store';
import { restoreRowFocus } from './session-row';
import { Sidebar } from './sidebar';
import { Titlebar } from './titlebar';
import { WindowLayout } from './window-layout';
import './shell.css';

const narrow = window.matchMedia('(max-width: 850px)');

function setCollapsed(value: boolean) {
  // 先归还焦点，避免聚焦元素滞留在 inert 树内。
  if (value && document.activeElement?.closest('#sidebar, .sidebar-resize')) document.getElementById('sidebarToggleBtn')?.focus();
  const state = useWorkbench.getState();
  if (state.collapsed !== value) state.collapse(value);
}

function dismissNarrowSidebar() {
  if (narrow.matches && !useWorkbench.getState().collapsed) setCollapsed(true);
}

function newChat(target?: Project) {
  dismissNarrowSidebar();
  useWorkbench.getState().newChat(target);
  requestAnimationFrame(() => document.getElementById('welcomeInput')?.focus({ preventScroll: true }));
}

function show(panel: 'search' | 'general' | 'sendKey' | 'agents' | 'models' | 'usageStats') {
  dismissNarrowSidebar();
  useWorkbench.getState().show(panel);
}

function openHome() {
  dismissNarrowSidebar();
  useWorkbench.getState().open();
}

function openSearch() { show('search'); }
function openSettings() { show('general'); }
function addWorkspace() {
  dismissNarrowSidebar();
  void useWorkbench.getState().pickDirectory('new');
}
function goChat(id: string, fromKeyboard: boolean) {
  dismissNarrowSidebar();
  useWorkbench.getState().open(id);
  if (fromKeyboard) requestAnimationFrame(() => document.getElementById('chatInput')?.focus({ preventScroll: true }));
}

function flipSidebar() {
  setCollapsed(!useWorkbench.getState().collapsed);
}

function keyboard(event: KeyboardEvent, closeMenu: () => void) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || document.querySelector('[data-delete-dialog]')) return;
  const key = event.key.toLowerCase();
  const cmd = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
  const state = useWorkbench.getState();
  if (cmd && key === 'k') {
    event.preventDefault();
    show('search');
  } else if (cmd && key === ',') {
    event.preventDefault();
    show('general');
  } else if (!state.modal && cmd && key === 'b') {
    event.preventDefault();
    if (!event.repeat) flipSidebar();
  } else if (!state.modal && cmd && (event.code === 'Backquote' || key === '`')) {
    event.preventDefault();
    if (!event.repeat) window.dispatchEvent(new CustomEvent('omp:toggle-terminal'));
  } else if (!state.modal && event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey &&
    (isMac ? event.code === 'KeyP' : key === 'p')) {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('[data-session-editing]')) return;
    const id = target?.closest<HTMLElement>('[data-session-row]')?.dataset.sessionRow
      ?? target?.closest<HTMLElement>('[data-session-menu]')?.dataset.sessionMenu ?? state.active;
    if (id) {
      event.preventDefault();
      if (!event.repeat) {
        closeMenu();
        state.manage(id, 'pin');
        if (target?.closest('[data-session-row], [data-session-menu]')) restoreRowFocus(id);
      }
    }
  }
}

function Statusbar() {
  const key = useWorkbench(s => s.prefs.sendKey);
  const mode = useWorkbench(s => s.prefs.mode);
  const warming = useWorkbench(s => Boolean(s.active && s.chats.find(c => c.id === s.active)?.warming));
  const choices = useRef<HTMLDivElement>(null);
  return <footer className="m2-statusbar" id="statusBar" aria-label="全局状态栏" onContextMenu={event => {
    if (!choices.current || (event.target as Element).closest('[popover]')) return;
    event.preventDefault();
    choices.current.showPopover();
  }}>
    <div className="m2-sb-left"><Resources /><ProviderUsageBar choices={choices} /><TodayTokenBar onOpen={() => show('usageStats')} />
      {warming && <span className="m2-sb-warming" data-sb-warming="" role="status">保活上下文缓存</span>}
    </div>
    <div className="m2-sb-right">
      <button type="button" className="m2-sb-item" id="sbSendModeBtn" title="点击调整发送快捷键与运行中模式" onClick={() => show('sendKey')}>
        <span id="sbSendModeText">{key === 'ctrl_enter' ? primaryShortcut('Enter') : 'Enter'} 发送 · {mode === 'steer' ? '插话模式' : '排队模式'}</span>
      </button>
    </div>
  </footer>;
}

/** 欢迎页和会话区复用同一套桌面导航及状态栏。 */
export function Shell({ children }: { /** 欢迎输入器或当前会话。 */ children: ReactNode }) {
  const active = useWorkbench(s => s.active);
  const collapsed = useWorkbench(s => s.collapsed);
  const [hoverLayer, setHoverLayer] = useState<HTMLDivElement | null>(null);
  const [menuLayer, setMenuLayer] = useState<HTMLDivElement | null>(null);
  const [menu, setMenu] = useState<string>();

  useLayoutEffect(() => {
    const sync = (event: MediaQueryListEvent) => setCollapsed(event.matches);
    setCollapsed(narrow.matches);
    narrow.addEventListener('change', sync);
    return () => narrow.removeEventListener('change', sync);
  }, []);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => keyboard(event, () => setMenu(undefined));
    document.addEventListener('keydown', keydown);
    return () => document.removeEventListener('keydown', keydown);
  }, []);

  return <>
    <Moon />
    <div className="top-prism-beam" aria-hidden="true" />
    <WindowLayout collapsed={collapsed} statusbar={<Statusbar />}
      titlebar={<Titlebar home={openHome} toggle={flipSidebar} search={openSearch} configure={show} />}
      sidebar={<Sidebar collapsed={collapsed} hoverLayer={hoverLayer} menuLayer={menuLayer} menu={menu} setMenu={setMenu} newChat={newChat}
        addWorkspace={addWorkspace} settings={openSettings} go={goChat} />}>
      <main className="main-stage m2-main" id="mainStage" onPointerDown={dismissNarrowSidebar}>
        <div className="stage-body" id="stageBody">
          {active ? children : <div className="welcome-stage" id="welcomeStage">
            <Sculpture />
            <div className="cp-slot" id="draftSlot">{children}</div>
          </div>}
        </div>
      </main>
    </WindowLayout>
    <div id="hoverCardLayer" ref={setHoverLayer} />
    <div id="actionMenuLayer" ref={setMenuLayer} />
  </>;
}
