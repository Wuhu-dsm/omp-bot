/** 概览里始终可见的文件、浏览器和插件入口，以及对应右栏。 */
import type { ReactNode } from 'react';
import { ChevronRight, Folder, Globe, Puzzle } from 'lucide-react';
import type { Chat } from '../model';
import { useWorkbench } from '../store';
import { BrowserDrawer } from '../browser/drawer';
import { FilesDrawer } from '../files/drawer';
import { OVERVIEW_ROSTER_BTN_CLASS } from '../terminal/styles';
import type { WorkspaceDrawer } from './navigation';

/** 打开文件、浏览器或插件设置。 */
export function OverviewLaunchers({ open, children }: {
  /** 打开右栏。 */ open(drawer: WorkspaceDrawer, source?: HTMLElement): void;
  /** 插在文件和浏览器之间，通常是终端入口。 */ children?: ReactNode;
}) {
  return <>
    <button type="button" className={OVERVIEW_ROSTER_BTN_CLASS} data-overview-files="" onClick={event => open('files', event.currentTarget)}>
      <Folder size={15} aria-hidden="true" /><span>文件</span><ChevronRight size={14} className="ms-auto" aria-hidden="true" />
    </button>
    {children}
    <button type="button" className={OVERVIEW_ROSTER_BTN_CLASS} data-overview-browser="" onClick={event => open('browser', event.currentTarget)}>
      <Globe size={15} aria-hidden="true" /><span>浏览器</span><ChevronRight size={14} className="ms-auto" aria-hidden="true" />
    </button>
    <button type="button" className={OVERVIEW_ROSTER_BTN_CLASS} data-overview-plugins="" onClick={() => useWorkbench.getState().show('modelCatalog')}>
      <Puzzle size={15} aria-hidden="true" /><span>插件</span><ChevronRight size={14} className="ms-auto" aria-hidden="true" />
    </button>
  </>;
}

/** 文件与浏览器右栏。浏览器打开后加载 google.com。 */
export function WorkspaceToolDrawers({ chat, drawer, expanded, onExpand, onClose }: {
  /** 当前会话。 */ chat: Chat;
  /** 当前右栏。 */ drawer?: WorkspaceDrawer;
  /** 是否通栏。 */ expanded: boolean;
  /** 切换通栏。 */ onExpand(drawer: WorkspaceDrawer, value: boolean): void;
  /** 收起右栏。 */ onClose(drawer: WorkspaceDrawer): void;
}) {
  return <>
    {drawer === 'files' && <FilesDrawer chat={chat} expanded={expanded} onExpand={value => onExpand('files', value)} onClose={() => onClose('files')} />}
    {drawer === 'browser' && <BrowserDrawer expanded={expanded} onExpand={value => onExpand('browser', value)} onClose={() => onClose('browser')} />}
  </>;
}