/** 会话导航保留主区节点，由已提交的布局恢复来源焦点。 */
import { useCallback, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { useWorkbench } from '../store';
import { initialNavigation, isNarrowWorkspace, navigateWorkspace, workspaceLayout, type WorkspaceDrawer } from './navigation';

/** 观察真正可用的正文宽度，不按窗口外框或侧栏状态猜测。 */
export function useWorkspaceNavigation(initialDrawer: WorkspaceDrawer | undefined, initialExpanded: boolean, visible: boolean) {
  const overviewOpen = useWorkbench(state => state.overviewOpen);
  const setOverviewOpen = useWorkbench(state => state.setOverviewOpen);
  const [navigation, dispatch] = useReducer(navigateWorkspace, initialDrawer,
    drawer => initialNavigation(drawer, initialExpanded));
  const [narrow, setNarrow] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const restoreFocus = useRef(false);
  const focusDrawerOnNarrow = useRef(false);
  const lastOverviewOpen = useRef(overviewOpen);
  const layout = workspaceLayout(navigation, narrow, visible, overviewOpen);

  useLayoutEffect(() => {
    if (lastOverviewOpen.current === overviewOpen) return;
    lastOverviewOpen.current = overviewOpen;
    dispatch({ type: 'overview', open: overviewOpen });
  }, [overviewOpen]);

  useLayoutEffect(() => {
    const element = root.current!;
    setNarrow(isNarrowWorkspace(element.clientWidth));
    const observer = new ResizeObserver(([entry]) => {
      const next = isNarrowWorkspace(entry.contentRect.width);
      if (next && element.dataset.workspaceLayout === 'wide' && element.dataset.workspaceDrawer) {
        focusDrawerOnNarrow.current = Boolean(element.querySelector('.sa-main')?.contains(document.activeElement));
      }
      setNarrow(next);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const open = useCallback((drawer: WorkspaceDrawer, source?: HTMLElement) => {
    const caller = source ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    if (caller && !caller.closest('.sa-workspace-drawer')) origin.current = caller;
    dispatch({ type: 'open', drawer, fromOverview: Boolean(caller?.closest('[data-session-overview]')) });
  }, []);
  const close = useCallback((drawer: WorkspaceDrawer, restore = true) => {
    if (navigation.drawer !== drawer) return;
    restoreFocus.current = restore;
    dispatch({ type: 'close', drawer });
  }, [navigation.drawer]);
  const expand = useCallback((drawer: WorkspaceDrawer, expanded: boolean) => dispatch({ type: 'expand', drawer, expanded }), []);
  const showOverview = useCallback((open: boolean) => {
    lastOverviewOpen.current = open;
    setOverviewOpen(open);
    dispatch({ type: 'overview', open });
  }, [setOverviewOpen]);

  useLayoutEffect(() => {
    if (!narrow || !focusDrawerOnNarrow.current) return;
    focusDrawerOnNarrow.current = false;
    if (!layout.covered || root.current?.querySelector('.sa-workspace-drawer')?.contains(document.activeElement)) return;
    root.current?.querySelector<HTMLElement>('.sa-workspace-drawer button:not(:disabled)')?.focus({ preventScroll: true });
  }, [narrow, layout.covered]);

  useLayoutEffect(() => {
    if (navigation.drawer || !restoreFocus.current) return;
    restoreFocus.current = false;
    const caller = origin.current;
    origin.current = null;
    const token = caller?.dataset.subagentOpen;
    const original = caller?.isConnected ? caller : token
      ? root.current?.querySelector<HTMLElement>(`[data-subagent-open="${CSS.escape(token)}"]`) : undefined;
    const toggle = document.querySelector<HTMLButtonElement>('[data-overview-toggle]');
    for (const target of [original, trigger.current, toggle, root.current?.querySelector<HTMLElement>('.stream-scroll')]) {
      if (target?.getClientRects().length && !target.closest('[inert]')) {
        target.focus({ preventScroll: true });
        if (document.activeElement === target) break;
      }
    }
  }, [navigation.drawer]);

  return { ...layout, drawer: navigation.drawer, expanded: navigation.expanded, root, trigger, open, close, expand, showOverview };
}
