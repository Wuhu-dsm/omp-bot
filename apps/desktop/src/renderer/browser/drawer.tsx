/** 右侧浏览器标签视图：打开后默认加载 google.com，网页由主进程沙箱视图绘制。 */
import { Globe, Home, Maximize2, Minimize2, X } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { Tooltip } from '../components/ui';
import { cn } from '../lib/cn';
import { RD_BROWSER_DRAG_SHIELD_CLASS } from '../right-drawer/styles';
import { useWorkbench } from '../store';
import { FILE_DRAWER_CLASS, FILE_HEADER_CLASS, FILE_ICON_CLASS } from '../files/styles';

const HOME = 'https://www.google.com/';

/** 嵌入统一右侧抽屉的浏览器标签页内容（拖拽抽屉或弹出全局模态框时自动隐藏原生 WebContentsView）。 */
export function BrowserTabPane({ dragging = false }: {
  /** 是否正处于抽屉调宽拖拽过程。 */ dragging?: boolean;
}) {
  const client = useWorkbench(state => state.client);
  const modalOpen = useWorkbench(state => state.modal !== undefined);
  const frame = useRef<HTMLDivElement>(null);
  const visible = !dragging && !modalOpen;

  useLayoutEffect(() => {
    const node = frame.current;
    if (!node || !visible) return;
    const sync = (url?: string) => {
      const box = node.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) return;
      void client.workspace.browserShow({ x: box.x, y: box.y, width: box.width, height: box.height }, url);
    };
    sync();
    const observer = new ResizeObserver(() => sync());
    observer.observe(node);
    return () => {
      observer.disconnect();
      void client.workspace.browserHide();
    };
  }, [client, visible]);

  return <div className="flex flex-col flex-1 min-h-0 min-w-0" data-browser-drawer="">
    <div className="flex items-center gap-2 h-8 px-2.5 border-b border-hairline bg-[color-mix(in_srgb,var(--surface-chrome)_40%,transparent)] text-[12px] text-ink-secondary flex-none">
      <Globe size={13} className="flex-none opacity-80" aria-hidden="true" />
      <span className="flex-1 truncate font-mono text-[11.5px]">{HOME}</span>
      <Tooltip text="返回首页">
        <button
          type="button"
          className="inline-grid place-items-center w-6 h-6 rounded border-0 bg-transparent text-ink-secondary hover:bg-hover hover:text-ink cursor-pointer"
          aria-label="返回浏览器首页"
          onClick={() => {
            const node = frame.current;
            if (!node) return;
            const box = node.getBoundingClientRect();
            void client.workspace.browserShow({ x: box.x, y: box.y, width: box.width, height: box.height }, HOME);
          }}
        >
          <Home size={13} aria-hidden="true" />
        </button>
      </Tooltip>
    </div>
    <div ref={frame} className="relative flex-1 min-h-0" data-browser-frame="">
      {!visible && <div className={cn(RD_BROWSER_DRAG_SHIELD_CLASS, 'absolute inset-0')}>
        <Globe size={20} className="opacity-60" aria-hidden="true" />
        <span>{dragging ? '松开鼠标以恢复网页显示…' : '网页已暂时隐藏'}</span>
      </div>}
    </div>
  </div>;
}

interface BrowserDrawerProps {
  /** 是否通栏。 */ expanded: boolean;
  /** 切换通栏。 */ onExpand(value: boolean): void;
  /** 收起并隐藏网页。 */ onClose(): void;
}

/** 兼容旧独立调用入口：保留外层壳并复用 BrowserTabPane。 */
export function BrowserDrawer({ expanded, onExpand, onClose }: BrowserDrawerProps) {
  return <aside className={FILE_DRAWER_CLASS} aria-label="浏览器" data-browser-drawer="" data-expanded={expanded || undefined}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      if (expanded) onExpand(false);
      else onClose();
    }}>
    <header className={FILE_HEADER_CLASS}>
      <Globe size={16} aria-hidden="true" />
      <h2 tabIndex={-1}>浏览器</h2>
      <Tooltip text={expanded ? '还原浏览器' : '放大浏览器'}>
        <button type="button" className={FILE_ICON_CLASS} aria-label={expanded ? '还原浏览器' : '放大浏览器'} onClick={() => onExpand(!expanded)}>
          {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </Tooltip>
      <Tooltip text="收起浏览器">
        <button type="button" className={FILE_ICON_CLASS} aria-label="收起浏览器" onClick={onClose}><X size={16} /></button>
      </Tooltip>
    </header>
    <BrowserTabPane />
  </aside>;
}
