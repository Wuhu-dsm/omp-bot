/** 侧栏项目行的更多操作菜单（置顶、复制名称、项目设置、访达定位、移除项目）。 */
import { Copy, FolderOpen, Pin, PinOff, Settings, Trash2 } from 'lucide-react';
import { writeClipboardText } from '../components/markdown/copy';
import { DropdownMenu, message } from '../components/ui';
import { cn } from '../lib/cn';
import type { Project } from '../model';
import { isMac } from '../shortcuts';
import { ACTION_MENU_CLASS, MENU_ITEM_CLASS, MENU_ITEM_DANGER_CLASS } from './shell.styles';
import { SIDEBAR_CIRCLE_ICON_BTN_CLASS } from './sidebar.styles';

interface ProjectMenuProps {
  /** 目标项目。 */ project: Project;
  /** 该项目当前是否已置顶。 */ pinned: boolean;
  /** 菜单当前是否展开。 */ open: boolean;
  /** 切换菜单展开状态。 */ onOpenChange(open: boolean): void;
  /** 弹出菜单承载层。 */ menuLayer: HTMLDivElement | null;
  /** 切换置顶状态。 */ onTogglePin(): void;
  /** 打开项目设置弹窗。 */ onOpenSettings(): void;
  /** 在系统访达或文件管理器中定位显示项目目录。 */ onReveal(): void;
  /** 打开移除项目确认弹窗。 */ onRequestRemove(): void;
}

const revealLabel = isMac ? '在访达中显示' : '在文件管理器中显示';

/** 与设计图对齐的项目操作浮层菜单，全量简体中文并自适应明暗主题。 */
export function ProjectMenu({
  project, pinned, open, onOpenChange, menuLayer,
  onTogglePin, onOpenSettings, onReveal, onRequestRemove,
}: ProjectMenuProps) {
  return <DropdownMenu.Root modal={false} open={open} onOpenChange={onOpenChange}>
    <DropdownMenu.Trigger asChild>
      <button
        type="button"
        className={cn('sidebar-proj-more', SIDEBAR_CIRCLE_ICON_BTN_CLASS, open && 'bg-selected text-ink')}
        data-project-more={project.cwd}
        aria-label={`更多项目操作：${project.name}`}
        title="更多项目操作"
        onClick={event => event.stopPropagation()}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
          <circle cx="8" cy="3.5" r="1.15" />
          <circle cx="8" cy="8" r="1.15" />
          <circle cx="8" cy="12.5" r="1.15" />
        </svg>
      </button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal container={menuLayer}>
      <DropdownMenu.Content
        className={cn(ACTION_MENU_CLASS, 'm2-project-menu')}
        data-project-menu={project.cwd}
        align="start"
        alignOffset={8}
        sideOffset={6}
        collisionPadding={8}
        onClick={event => event.stopPropagation()}
      >
        <DropdownMenu.Item className={MENU_ITEM_CLASS} data-proj-act="pin" onSelect={onTogglePin}>
          {pinned ? <PinOff size={14} aria-hidden="true" /> : <Pin size={14} aria-hidden="true" />}
          <span>{pinned ? '取消置顶' : '置顶项目'}</span>
        </DropdownMenu.Item>
        <DropdownMenu.Item className={MENU_ITEM_CLASS} data-proj-act="copy" onSelect={() => {
          void writeClipboardText(project.name).then(
            () => message.success('已复制项目名称'),
            () => message.error('无法复制项目名称'),
          );
        }}>
          <Copy size={14} aria-hidden="true" />
          <span>复制项目名称</span>
        </DropdownMenu.Item>
        <DropdownMenu.Item className={MENU_ITEM_CLASS} data-proj-act="settings" onSelect={onOpenSettings}>
          <Settings size={14} aria-hidden="true" />
          <span>项目设置</span>
        </DropdownMenu.Item>
        <DropdownMenu.Item className={MENU_ITEM_CLASS} data-proj-act="reveal" onSelect={onReveal}>
          <FolderOpen size={14} aria-hidden="true" />
          <span>{revealLabel}</span>
        </DropdownMenu.Item>
        <DropdownMenu.Item className={MENU_ITEM_DANGER_CLASS} data-proj-act="remove" onSelect={onRequestRemove}>
          <Trash2 size={14} aria-hidden="true" />
          <span>移除项目</span>
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}
