/** 桌面壳层负责导航、快捷键和舞台位置，不接管会话内容与弹窗。 */
import { useEffect, useLayoutEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Backdrop, Sculpture } from '../effects';
import type { Project } from '../model';
import { isMac } from '../shortcuts';
import { useWorkbench } from '../store';
import { withViewTransition } from '../lib/view-transition';
import { registerRightDrawerOpenHook, useRightDrawerStore } from '../right-drawer/store';
import { restoreRowFocus } from './session-row';
import { Sidebar } from './sidebar';
import { Statusbar } from './statusbar';
import { Titlebar } from './titlebar';
import { WindowLayout } from './window-layout';
import {
  HOVER_CARD_LAYER_CLASS,
  MAIN_STAGE_CLASS,
  STAGE_BODY_CLASS,
  TOP_PRISM_BEAM_CLASS,
  WORKBENCH_CHROME_CLASS,
  WELCOME_CENTER_STACK_CLASS,
  WELCOME_DRAFT_SLOT_CLASS,
  WELCOME_STAGE_CLASS,
} from './shell.styles';

const narrow = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(max-width: 850px)')
  : null;

function setCollapsed(value: boolean) {
  // 先归还焦点，避免聚焦元素滞留在 inert 树内。
  if (value && document.activeElement?.closest('#sidebar, .sidebar-resize')) document.getElementById('sidebarToggleBtn')?.focus();
  const state = useWorkbench.getState();
  if (state.collapsed !== value) state.collapse(value);
}

function dismissNarrowSidebar() {
  if (narrow?.matches && !useWorkbench.getState().collapsed) setCollapsed(true);
}

function newChat(target?: Project) {
  dismissNarrowSidebar();
  withViewTransition(() => useWorkbench.getState().newChat(target));
  requestAnimationFrame(() => document.getElementById('welcomeInput')?.focus({ preventScroll: true }));
}

function show(panel: 'search' | 'general' | 'sendKey' | 'agents' | 'models' | 'usageStats') {
  dismissNarrowSidebar();
  withViewTransition(() => useWorkbench.getState().show(panel));
}

function openHome() {
  dismissNarrowSidebar();
  withViewTransition(() => useWorkbench.getState().open());
}

function openSearch() { show('search'); }
function openSettings() { show('general'); }
function addWorkspace() {
  dismissNarrowSidebar();
  void useWorkbench.getState().pickDirectory('new');
}
function goChat(id: string, fromKeyboard: boolean) {
  dismissNarrowSidebar();
  withViewTransition(() => useWorkbench.getState().open(id));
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
  if (state.modal === 'explore') return;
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

/** 欢迎页和会话区复用同一套桌面导航及状态栏。 */
export function Shell({ children }: { /** 欢迎输入器或当前会话。 */ children: ReactNode }) {
  const active = useWorkbench(s => s.active);
  const collapsed = useWorkbench(s => s.collapsed);
  const exploring = useWorkbench(s => s.modal === 'explore');
  const [hoverLayer, setHoverLayer] = useState<HTMLDivElement | null>(null);
  const [menuLayer, setMenuLayer] = useState<HTMLDivElement | null>(null);
  const [menu, setMenu] = useState<string>();

  useLayoutEffect(() => {
    if (!narrow) return;
    const sync = (event: MediaQueryListEvent) => setCollapsed(event.matches);
    setCollapsed(narrow.matches);
    narrow.addEventListener('change', sync);
    return () => narrow.removeEventListener('change', sync);
  }, []);
  useEffect(() => {
    registerRightDrawerOpenHook(() => {
      if (useWorkbench.getState().overviewOpen) withViewTransition(() => useWorkbench.getState().setOverviewOpen(false));
    });
    const offChats = useWorkbench.subscribe((state, prev) => {
      if (state.chats === prev.chats) return;
      const alive = new Set(state.chats.map(c => c.id));
      for (const chatId of Object.keys(useRightDrawerStore.getState().sessions)) {
        if (!alive.has(chatId)) useRightDrawerStore.getState().purgeChat(chatId);
      }
    });
    const keydown = (event: KeyboardEvent) => keyboard(event, () => setMenu(undefined));
    document.addEventListener('keydown', keydown);
    return () => {
      registerRightDrawerOpenHook(undefined);
      offChats();
      document.removeEventListener('keydown', keydown);
    };
  }, []);

  return <>
    <Backdrop />
    <div className={WORKBENCH_CHROME_CLASS} data-exploring={exploring ? '' : undefined}>
      <div className={TOP_PRISM_BEAM_CLASS} aria-hidden="true" />
      <WindowLayout collapsed={collapsed} statusbar={<Statusbar onOpenUsage={() => show('usageStats')} />}
        titlebar={<Titlebar home={openHome} toggle={flipSidebar} search={openSearch} configure={show} />}
        sidebar={<Sidebar collapsed={collapsed} hoverLayer={hoverLayer} menuLayer={menuLayer} menu={menu} setMenu={setMenu} newChat={newChat}
          addWorkspace={addWorkspace} settings={openSettings} go={goChat} />}>
        <main className={MAIN_STAGE_CLASS} id="mainStage" onPointerDown={dismissNarrowSidebar}>
          <div className={STAGE_BODY_CLASS} id="stageBody">
            {active ? children : <div className={WELCOME_STAGE_CLASS} id="welcomeStage">
              <div className={WELCOME_CENTER_STACK_CLASS}>
                <Sculpture />
                <div className={WELCOME_DRAFT_SLOT_CLASS} id="draftSlot">{children}</div>
              </div>
            </div>}
          </div>
        </main>
      </WindowLayout>
      <div id="hoverCardLayer" className={HOVER_CARD_LAYER_CLASS} ref={setHoverLayer} />
      <div id="actionMenuLayer" ref={setMenuLayer} />
    </div>
  </>;
}
