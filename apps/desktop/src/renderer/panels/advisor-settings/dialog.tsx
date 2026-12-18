/** 顾问确认和模型选择使用原生嵌套对话框，焦点不泄漏给工作台。 */
import { useId, useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import * as E from '../agent-settings/editor.styles';

/** 与原生设置编辑器共用对话框外壳、标题和表单控件。 */
export function AdvisorDialog({ title, description, close, children }: {
  /** 对话框标题。 */ title: string;
  /** 此步骤的作用范围或确认说明。 */ description: string;
  /** 关闭而不提交。 */ close(): void;
  /** 使用方决定提交方式。 */ children: ReactNode;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    const origin = document.activeElement;
    node.showModal();
    node.querySelector<HTMLElement>('[data-advisor-autofocus], [data-agent-editor-focus]')?.focus();
    return () => {
      node.close();
      if (origin instanceof HTMLElement && origin.isConnected) origin.focus();
    };
  }, []);

  return <dialog className={E.AGENT_EDITOR_DIALOG} ref={dialog} aria-labelledby={id} aria-describedby={`${id}-description`}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}
    onClick={event => event.stopPropagation()}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        if (event.key === 'Escape') event.preventDefault();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        const finder = dialog.current?.querySelector<HTMLInputElement>('input[type=search]');
        if (!finder) return;
        event.preventDefault();
        finder.focus();
        finder.select();
      }
    }}>
    <header className={E.AGENT_EDITOR_HEADING}>
      <h2 className={E.AGENT_EDITOR_TITLE} id={id}>{title}</h2>
      <p className={E.AGENT_EDITOR_SUBTITLE} id={`${id}-description`}>{description}</p>
    </header>
    {children}
  </dialog>;
}
