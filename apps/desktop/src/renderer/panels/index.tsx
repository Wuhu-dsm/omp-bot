/** 搜索与设置复用同一个原生对话框；切换面板期间保留原工作台焦点。 */
import { useLayoutEffect, useRef } from 'react';
import { useWorkbench } from '../store';
import { AgentSettingsPanel } from './agent-settings';
import { SearchPanel } from './search';
import { SettingsPanel } from './settings';
import './panels.css';

export { Resources } from './resources';

/** 根布局只挂载一次，每次打开独立初始化面板内部导航。 */
export function Panels() {
  const modal = useWorkbench(state => state.modal);
  const show = useWorkbench(state => state.show);
  const dialog = useRef<HTMLDialogElement>(null);
  const borderPress = useRef(false);
  const visible = modal !== undefined;

  useLayoutEffect(() => {
    if (!visible) return;
    const node = dialog.current!;
    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    node.showModal();
    return () => {
      node.close();
      if (origin?.closest('#sidebar') && useWorkbench.getState().collapsed) {
        document.getElementById('sidebarToggleBtn')?.focus({ preventScroll: true });
      } else if (origin && origin !== document.body && origin.checkVisibility() && !origin.closest('[inert]')) {
        origin.focus({ preventScroll: true });
      } else {
        document.getElementById('searchBtn')?.focus({ preventScroll: true });
      }
    };
  }, [visible]);

  return <dialog id="overlay" ref={dialog} aria-label={modal === 'search' ? '全局搜索' : '设置'}
    onCancel={event => {
      event.preventDefault();
      if (!event.currentTarget.querySelector('[data-settings-write-pending]')) show();
    }}
    onPointerDown={event => { borderPress.current = event.target === event.currentTarget; }}
    onClick={event => {
      if (!borderPress.current || event.target !== event.currentTarget ||
        event.currentTarget.querySelector('[data-settings-write-pending]')) return;
      const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) show();
    }}>
    {modal === 'search' ? <SearchPanel />
      : modal === 'models' || modal === 'agents' ? <AgentSettingsPanel key={modal} setting={modal} />
        : modal ? <SettingsPanel key={modal} setting={modal} /> : null}
  </dialog>;
}
