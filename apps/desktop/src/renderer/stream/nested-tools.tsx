/** 嵌套子工具直接复用既有 ToolRow 渲染，仅以缩进和细引导线归属父工具，不计入父工具组总计数。 */
import { ChevronRight } from 'lucide-react';
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { Tool } from '../model';
import { useWorkbench } from '../store';
import { isBlockingRequest } from '../runtime/attention';
import { toolInfo } from './tool-data';
import { NESTED_TOGGLE_CLASS, NESTED_TOOLS_CLASS, NESTED_TOOLS_LIST_CLASS } from './tool-group.styles';

interface NestedToolsProps {
  /** 所属会话标识。 */ chatId: string;
  /** 父工具调用标识。 */ parentId: string;
  /** 父工具内部发生的子调用列表。 */ nested: Tool[];
  /** 所属轮次是否仍在运行。 */ live: boolean;
  /** 所属记录当前是否可见。 */ visible: boolean;
  /** 本轮手动折叠记忆。 */ disclosures: Map<string, boolean>;
  /** 统一使用外层 ToolRow 渲染单条子调用，避免样式分叉。 */ renderChild(tool: Tool): ReactNode;
}

/** 默认折叠仅展示最新 1 项并自动露出运行中/失败/待审批项；手动收起优先，定位调用时强制展开。 */
export function NestedTools({ chatId, parentId, nested, live, visible, disclosures, renderChild }: NestedToolsProps) {
  const listId = useId();
  const key = `nested:${parentId}`;
  const [manual, setManual] = useState<boolean | undefined>(() => disclosures.get(key));
  const { pendingKey, locatedId, locatedSeq } = useWorkbench(useShallow(state => {
    const chat = state.chats.find(item => item.id === chatId);
    const pending: string[] = [];
    if (chat?.requests.length) {
      for (const req of chat.requests) {
        const callId = req.request.meta?.toolCallId;
        if (callId && isBlockingRequest(req) && nested.some(item => item.id === callId)) pending.push(callId);
      }
    }
    const located = chat?.locatedCall && nested.some(item => item.id === chat.locatedCall?.id)
      ? chat.locatedCall : undefined;
    return { pendingKey: pending.join('\0'), locatedId: located?.id, locatedSeq: located?.seq ?? 0 };
  }));
  const pendingSet = useMemo(() => (pendingKey ? new Set(pendingKey.split('\0')) : undefined), [pendingKey]);

  useEffect(() => {
    if (!locatedSeq) return;
    disclosures.set(key, true);
    setManual(true);
  }, [disclosures, key, locatedSeq]);

  if (!nested.length) return null;
  const collapsible = nested.length > 1;
  const expanded = !collapsible || manual === true;
  const latest = nested[nested.length - 1]!;
  const items = expanded
    ? nested
    : manual === false
      ? []
      : nested.filter(item =>
          item === latest ||
          (live && item.status === 'running') ||
          toolInfo(item).state === 'error' ||
          Boolean(pendingSet?.has(item.id)) ||
          item.id === locatedId,
        );

  return <div className={NESTED_TOOLS_CLASS} data-nested-parent={parentId} data-nested-count={nested.length}>
    {collapsible && <button type="button" className={NESTED_TOGGLE_CLASS} aria-expanded={expanded} aria-controls={listId}
      onClick={() => {
        const next = !expanded;
        disclosures.set(key, next);
        setManual(next);
      }}>
      <ChevronRight size={13} aria-hidden="true" />
      <span>内部调用 · {nested.length} 项</span>
    </button>}
    {items.length > 0 && <div id={listId} className={NESTED_TOOLS_LIST_CLASS} inert={!visible}>
      {items.map(renderChild)}
    </div>}
  </div>;
}
