/** 概览里始终可见的文件、浏览器和插件入口，均路由至统一右侧抽屉新增/激活标签。 */
import type { ReactNode } from 'react';
import { ChevronRight, Folder, Globe, Puzzle } from 'lucide-react';
import type { Chat } from '../model';
import { BrowserDrawer } from '../browser/drawer';
import { FilesDrawer } from '../files/drawer';
import { OVERVIEW_ROSTER_BTN_CLASS } from '../terminal/styles';
import type { WorkspaceDrawer } from './navigation';

/** 打开文件、浏览器或扩展插件标签页。 */
export function OverviewLaunchers({ open, children }: {
  /** 在统一右侧抽屉中新增或激活对应标签。 */ open(drawer: WorkspaceDrawer, source?: HTMLElement): void;
  /** 插在文件和浏览器之间，通常是终端与后台服务入口。 */ children?: ReactNode;
}) {
  return <>
    <button type="button" className={OVERVIEW_ROSTER_BTN_CLASS} data-overview-files="" onClick={event => open('files', event.currentTarget)}>
      <Folder size={15} aria-hidden="true" /><span>文件</span><ChevronRight size={14} className="ms-auto" aria-hidden="true" />
    </button>
    {children}
    <button type="button" className={OVERVIEW_ROSTER_BTN_CLASS} data-overview-browser="" onClick={event => open('browser', event.currentTarget)}>
      <Globe size={15} aria-hidden="true" /><span>浏览器</span><ChevronRight size={14} className="ms-auto" aria-hidden="true" />
    </button>
    <button type="button" className={OVERVIEW_ROSTER_BTN_CLASS} data-overview-plugins="" onClick={event => open('plugins', event.currentTarget)}>
      <Puzzle size={15} aria-hidden="true" /><span>插件</span><ChevronRight size={14} className="ms-auto" aria-hidden="true" />
    </button>
  </>;
}

/** 兼容旧独立抽屉入口。 */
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
