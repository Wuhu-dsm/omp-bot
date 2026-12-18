/** 搜索、设置和全景探索复用原生对话框；切换面板期间保留原工作台焦点。 */
import { useLayoutEffect, useRef } from 'react';
import { cn } from '../lib/cn';
import { withViewTransition } from '../lib/view-transition';
import { useWorkbench } from '../store';
import { AgentSettingsPanel } from './agent-settings';
import { ExplorePanel } from './explore';
import { EXPLORE_DIALOG_CLASS } from './explore.styles';
import { preserveReadingView } from './explore-return';
import { SearchPanel } from './search';
import { SettingsPanel } from './settings';

export { Resources } from './resources';

const OVERLAY_BASE_CLASS = cn(
  'p-0 text-left text-ink bg-popover border border-border-popover shadow-ui-popover',
  'backdrop:bg-[var(--scrim)]',
  'opacity-100 starting:opacity-0 starting:translate-y-1',
  '[transition:opacity_160ms_ease,translate_160ms_ease,overlay_160ms_ease,display_160ms_ease] [transition-behavior:allow-discrete]',
  'backdrop:opacity-100 backdrop:starting:opacity-0',
  'backdrop:[transition:opacity_160ms_ease,overlay_160ms_ease,display_160ms_ease] backdrop:[transition-behavior:allow-discrete]',
  'motion-reduce:transition-none motion-reduce:starting:opacity-100 motion-reduce:starting:translate-y-0',
  'motion-reduce:backdrop:transition-none motion-reduce:backdrop:starting:opacity-100',
);

const OVERLAY_SEARCH_CLASS = cn(
  'mx-auto mt-[max(25px,50dvh-265px)] mb-auto overflow-visible max-w-[calc(100vw-12px)] rounded-[18px]',
  'shadow-[var(--shadow-popover),0_0_0_4px_color-mix(in_srgb,var(--surface-canvas)_32%,transparent)]',
  'backdrop:backdrop-blur-[1.5px]',
);

const OVERLAY_SETTINGS_CLASS = cn(
  'm-auto w-[min(1080px,100vw-64px)] h-[min(684px,100dvh-64px)] overflow-hidden rounded-[24px]',
  'backdrop:backdrop-blur-[1.5px]',
  'max-[960px]:w-[calc(100vw-36px)]',
  '[@media(max-height:740px)_and_(min-width:721px)]:h-[calc(100dvh-36px)] [@media(max-height:740px)_and_(min-width:721px)]:max-h-none',
  'max-[720px]:w-[calc(100vw-20px)] max-[720px]:h-[min(780px,100dvh-20px)] max-[720px]:max-w-none max-[720px]:max-h-none max-[720px]:rounded-[18px]',
);

const OVERLAY_AGENT_CLASS = cn(
  'm-auto w-[min(1096px,94vw)] h-[min(748px,92dvh)] max-w-[calc(100vw-20px)] max-h-[calc(100dvh-20px)]',
  'overflow-hidden rounded-[19px] backdrop:backdrop-blur-[4px]',
  'max-[700px]:w-[calc(100vw-20px)] max-[700px]:h-[calc(100dvh-20px)]',
);

/** 根布局只挂载一次，每次打开独立初始化面板内部导航。 */
export function Panels() {
  const modal = useWorkbench(state => state.modal);
  const show = useWorkbench(state => state.show);
  const dialog = useRef<HTMLDialogElement>(null);
  const advisorClose = useRef<(() => void) | null>(null);
  const borderPress = useRef(false);
  const requestClose = () => {
    if (advisorClose.current) advisorClose.current();
    else withViewTransition(() => show());
  };
  const visible = modal !== undefined;
  const exploring = modal === 'explore';
  const isSearch = modal === 'search';
  const isAgent = modal === 'models' || modal === 'agents' || modal === 'advisorSettings';
  const dialogClass = exploring ? EXPLORE_DIALOG_CLASS : cn(
    OVERLAY_BASE_CLASS,
    isSearch ? OVERLAY_SEARCH_CLASS : isAgent ? OVERLAY_AGENT_CLASS : modal ? OVERLAY_SETTINGS_CLASS : 'm-auto',
  );

  useLayoutEffect(() => {
    if (!visible) return;
    const node = dialog.current!;
    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const restoreReadingView = exploring ? preserveReadingView(origin) : undefined;
    node.showModal();
    return () => {
      node.close();
      if (origin?.closest('#sidebar') && useWorkbench.getState().collapsed) {
        document.getElementById('sidebarToggleBtn')?.focus({ preventScroll: true });
      } else if (origin && origin !== document.body && origin.checkVisibility() && !origin.closest('[inert]')) {
        origin.focus({ preventScroll: true });
      } else {
        document.getElementById(exploring ? 'exploreBackgroundBtn' : 'searchBtn')?.focus({ preventScroll: true });
      }
      restoreReadingView?.();
    };
  }, [visible, exploring]);

  return <dialog id="overlay" ref={dialog} className={dialogClass} data-landscape-explore={exploring ? '' : undefined}
    aria-label={exploring ? '探索背景' : isSearch ? '全局搜索' : '设置'}
    onKeyDown={event => {
      if (!exploring) return;
      event.stopPropagation();
      if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      if (!event.repeat) withViewTransition(() => show());
    }}
    onCancel={event => {
      event.preventDefault();
      if (!event.currentTarget.querySelector('[data-settings-write-pending]')) requestClose();
    }}
    onPointerDown={event => { borderPress.current = event.target === event.currentTarget; }}
    onClick={event => {
      if (exploring || !borderPress.current || event.target !== event.currentTarget ||
        event.currentTarget.querySelector('[data-settings-write-pending]')) return;
      const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) requestClose();
    }}>
    {exploring ? <ExplorePanel close={() => withViewTransition(() => show())} />
      : isSearch ? <SearchPanel />
      : isAgent ? <AgentSettingsPanel key={modal} setting={modal === 'agents' ? 'agents' : 'models'}
        initialAdvisor={modal === 'advisorSettings'} advisorClose={advisorClose} />
        : modal ? <SettingsPanel key={modal} setting={modal} /> : null}
  </dialog>;
}
