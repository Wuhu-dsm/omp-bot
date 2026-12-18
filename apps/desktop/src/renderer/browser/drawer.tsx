/** 右侧浏览器抽屉：打开后默认加载 google.com，网页由主进程沙箱视图绘制。 */
import { Globe, Maximize2, Minimize2, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Tooltip } from '../components/ui';
import { useWorkbench } from '../store';
import { FILE_DRAWER_CLASS, FILE_HEADER_CLASS, FILE_ICON_CLASS } from '../files/styles';

const HOME = 'https://www.google.com/';

interface BrowserDrawerProps {
  /** 是否通栏。 */ expanded: boolean;
  /** 切换通栏。 */ onExpand(value: boolean): void;
  /** 收起并隐藏网页。 */ onClose(): void;
}

/** 把抽屉内容区的位置交给主进程，默认打开 google.com。 */
export function BrowserDrawer({ expanded, onExpand, onClose }: BrowserDrawerProps) {
  const client = useWorkbench(state => state.client);
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const show = () => {
      const box = node.getBoundingClientRect();
      void client.workspace.browserShow({ x: box.x, y: box.y, width: box.width, height: box.height }, HOME);
    };
    show();
    const observer = new ResizeObserver(show);
    observer.observe(node);
    return () => {
      observer.disconnect();
      void client.workspace.browserHide();
    };
  }, [client, expanded]);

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
    <div ref={frame} className="flex-1 min-h-0" data-browser-frame="" />
  </aside>;
}