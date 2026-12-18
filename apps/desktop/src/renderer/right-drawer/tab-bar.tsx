/** 统一右侧抽屉顶栏：多标签切换、关闭、快捷新增与全局放大/收起控制。 */
import {
  FileCode2,
  FileDiff,
  Folder,
  Globe,
  Lightbulb,
  Maximize2,
  Minimize2,
  Plus,
  Puzzle,
  SquareTerminal,
  Target,
  UsersRound,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Popover, Tooltip } from '../components/ui';
import { cn } from '../lib/cn';
import type { RightDrawerTab } from './model';
import {
  RD_ADD_ITEM_CLASS,
  RD_ADD_POP_CLASS,
  RD_BAR_ACTIONS_CLASS,
  RD_ICON_BTN_CLASS,
  RD_TAB_ACTIVE_CLASS,
  RD_TAB_BASE_CLASS,
  RD_TAB_CLOSE_CLASS,
  RD_TAB_IDLE_CLASS,
  RD_TAB_LABEL_CLASS,
  RD_TABBAR_CLASS,
  RD_TABS_CLASS,
} from './styles';

/** `+` 菜单可创建的快捷入口类型。 */
export type QuickAddKind = 'files' | 'review' | 'terminal' | 'browser' | 'plugins';

interface TabBarProps {
  /** 已打开标签列表。 */ tabs: readonly RightDrawerTab[];
  /** 当前激活标签 ID。 */ activeTabId?: string;
  /** 是否处于通栏放大态。 */ expanded: boolean;
  /** 判断指定标签是否允许用户直接关闭（例如运行中的代理 PTY 禁止直接关闭）。 */
  canCloseTab?: (tab: RightDrawerTab) => boolean;
  /** 选中标签。 */ onSelect(tabId: string): void;
  /** 关闭标签。 */ onCloseTab(tab: RightDrawerTab): void;
  /** 快捷新增标签。 */ onQuickAdd(kind: QuickAddKind): void;
  /** 切换通栏放大。 */ onExpand(value: boolean): void;
  /** 收起抽屉（保留所有标签）。 */ onCloseDrawer(): void;
}

function TabIcon({ kind }: { /** 标签类别。 */ kind: RightDrawerTab['kind'] }) {
  const props = { size: 13, className: 'flex-none opacity-85', 'aria-hidden': true as const };
  switch (kind) {
    case 'review': return <FileDiff {...props} />;
    case 'files': return <Folder {...props} />;
    case 'plan': return <Lightbulb {...props} />;
    case 'browser': return <Globe {...props} />;
    case 'plugins': return <Puzzle {...props} />;
    case 'jobs': return <SquareTerminal {...props} />;
    case 'terminal': return <SquareTerminal {...props} />;
    case 'subagent': return <UsersRound {...props} />;
    case 'goal': return <Target {...props} />;
    case 'preview': return <FileCode2 {...props} />;
  }
}

/** 统一右侧抽屉顶栏标签条。 */
export function RightDrawerTabBar({
  tabs, activeTabId, expanded, canCloseTab, onSelect, onCloseTab, onQuickAdd, onExpand, onCloseDrawer,
}: TabBarProps) {
  const [addOpen, setAddOpen] = useState(false);
  const activeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeTabId]);

  const add = (kind: QuickAddKind) => {
    setAddOpen(false);
    onQuickAdd(kind);
  };

  return <header className={RD_TABBAR_CLASS} data-right-drawer-tabbar="">
    <div className={RD_TABS_CLASS} role="tablist" aria-label="右侧抽屉标签">
      {tabs.map(tab => {
        const isActive = tab.id === activeTabId;
        const closable = canCloseTab ? canCloseTab(tab) : true;
        return <div
          key={tab.id}
          ref={isActive ? activeRef : undefined}
          role="tab"
          tabIndex={0}
          aria-selected={isActive}
          data-right-tab={tab.id}
          data-right-tab-kind={tab.kind}
          title={tab.title}
          className={cn(RD_TAB_BASE_CLASS, isActive ? RD_TAB_ACTIVE_CLASS : RD_TAB_IDLE_CLASS)}
          onClick={() => onSelect(tab.id)}
          onAuxClick={event => {
            if (event.button === 1 && closable) {
              event.preventDefault();
              onCloseTab(tab);
            }
          }}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onSelect(tab.id);
            }
          }}
        >
          <TabIcon kind={tab.kind} />
          <span className={RD_TAB_LABEL_CLASS}>{tab.title}</span>
          {closable && <button
            type="button"
            className={RD_TAB_CLOSE_CLASS}
            data-right-tab-close={tab.id}
            aria-label={`关闭 ${tab.title}`}
            title={`关闭 ${tab.title}`}
            onClick={event => {
              event.stopPropagation();
              onCloseTab(tab);
            }}
          >
            <X size={11} aria-hidden="true" />
          </button>}
        </div>;
      })}
    </div>

    <Popover.Root open={addOpen} onOpenChange={setAddOpen}>
      <Tooltip text="新增右侧标签">
        <Popover.Trigger asChild>
          <button type="button" className={RD_ICON_BTN_CLASS} data-right-tab-add="" aria-label="新增右侧标签" aria-expanded={addOpen}>
            <Plus size={15} aria-hidden="true" />
          </button>
        </Popover.Trigger>
      </Tooltip>
      <Popover.Portal>
        <Popover.Content className={RD_ADD_POP_CLASS} side="bottom" align="end" sideOffset={6} collisionPadding={8}>
          <button type="button" className={RD_ADD_ITEM_CLASS} data-right-add="files" onClick={() => add('files')}>
            <Folder size={14} aria-hidden="true" /><span>工作区文件</span>
          </button>
          <button type="button" className={RD_ADD_ITEM_CLASS} data-right-add="review" onClick={() => add('review')}>
            <FileDiff size={14} aria-hidden="true" /><span>改动审阅</span>
          </button>
          <button type="button" className={RD_ADD_ITEM_CLASS} data-right-add="terminal" onClick={() => add('terminal')}>
            <SquareTerminal size={14} aria-hidden="true" /><span>新建终端</span>
          </button>
          <button type="button" className={RD_ADD_ITEM_CLASS} data-right-add="browser" onClick={() => add('browser')}>
            <Globe size={14} aria-hidden="true" /><span>浏览器</span>
          </button>
          <button type="button" className={RD_ADD_ITEM_CLASS} data-right-add="plugins" onClick={() => add('plugins')}>
            <Puzzle size={14} aria-hidden="true" /><span>扩展插件</span>
          </button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>

    <div className={RD_BAR_ACTIONS_CLASS}>
      <Tooltip text={expanded ? '还原右侧抽屉' : '放大右侧抽屉'}>
        <button
          type="button"
          className={RD_ICON_BTN_CLASS}
          data-right-drawer-expand=""
          aria-label={expanded ? '还原右侧抽屉' : '放大右侧抽屉'}
          aria-pressed={expanded}
          onClick={() => onExpand(!expanded)}
        >
          {expanded ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
        </button>
      </Tooltip>
      <Tooltip text="收起右侧抽屉" shortcut="Esc">
        <button
          type="button"
          className={RD_ICON_BTN_CLASS}
          data-right-drawer-close=""
          aria-label="收起右侧抽屉"
          onClick={onCloseDrawer}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </Tooltip>
    </div>
  </header>;
}
