/** 多请求并发时在停驻卡顶部呈现紧凑的页签切换条，单请求时不渲染。 */
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { Request } from '../model';
import { IconButton } from './controls';

interface SwitcherProps {
  /** 当前会话全部等待答复的阻塞请求。 */ requests: Request[];
  /** 当前激活的请求标识。 */ activeId: string;
  /** 已有本地未提交编辑草稿的请求标识集合。 */ dirtyIds: ReadonlySet<string>;
  /** 切换到目标请求卡片。 */ onSelect(requestId: string): void;
}

const TOOL_DISPLAY_NAMES: Record<string, string> = {
  read: 'Read', write: 'Write', edit: 'Edit', bash: 'Bash', eval: 'Eval',
};

/** 规范来源文案中的内置工具专有标识大小写（如 bash -> Bash）。 */
export function formatSourceLabel(raw: string): string {
  return raw.replace(/(·\s*)([a-z]+)$/i, (_, prefix: string, name: string) => {
    const mapped = TOOL_DISPLAY_NAMES[name.toLowerCase()];
    return `${prefix}${mapped ?? name}`;
  });
}

/** 为并发页签提炼简短中文标签，优先显示来源语义而非长命令。 */
export function requestTabLabel(req: Request, index: number): string {
  const { meta, title } = req.request;
  if (meta?.kind === 'usage_fallback') return '模型额度切换';
  if (meta?.subagent?.name) return meta.subagent.name;
  if (meta?.sourceLabel) {
    const compact = formatSourceLabel(meta.sourceLabel).replace(/^来自\s*/, '').trim();
    if (compact) return compact;
  }
  if (meta?.kind === 'ask') return '补充提问';
  if (title?.trim()) return title.trim();
  return `待处理 ${index + 1}`;
}

/** 渲染并发请求切换栏：左侧可横滚页签 + 右侧 `i / N` 翻页控件。 */
export function RequestSwitcher({ requests, activeId, dirtyIds, onSelect }: SwitcherProps) {
  const tabsRef = useRef<HTMLDivElement>(null);
  const activeIndex = Math.max(0, requests.findIndex(item => item.requestId === activeId));
  const total = requests.length;

  useEffect(() => {
    const tab = tabsRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeId]);

  if (total < 2) return null;

  const step = (delta: number) => {
    const next = requests[(activeIndex + delta + total) % total];
    if (next) onSelect(next.requestId);
  };

  return <div className="dk-switcher" data-request-switcher="">
    <div className="dk-switcher-tabs" ref={tabsRef} role="tablist" aria-label="并发待处理请求">
      {requests.map((req, index) => {
        const active = req.requestId === activeId;
        const dirty = dirtyIds.has(req.requestId);
        const label = requestTabLabel(req, index);
        return <button key={req.requestId} type="button" role="tab" className="dk-switcher-tab"
          aria-selected={active} data-req-tab={req.requestId} data-dirty={dirty ? '' : undefined}
          title={req.request.title || label} onClick={() => onSelect(req.requestId)}>
          <span className="dk-tab-index">{index + 1}</span>
          <span className="dk-tab-label">{label}</span>
          {dirty && <span className="dk-tab-dot" aria-label="有未提交草稿" />}
        </button>;
      })}
    </div>
    <div className="dk-switcher-pager">
      <IconButton label="上一个待处理请求（Alt+←）" icon={ArrowLeft} size={14} data-switcher-prev="" onClick={() => step(-1)} />
      <span className="dk-switcher-count" aria-live="polite">{activeIndex + 1} / {total}</span>
      <IconButton label="下一个待处理请求（Alt+→）" icon={ArrowRight} size={14} data-switcher-next="" onClick={() => step(1)} />
    </div>
  </div>;
}
