/** 使用原生顶层对话框，嵌套于设置时仍捕获焦点且不把快捷键发送给工作台。 */
import { X } from 'lucide-react';
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { AgentSettingsSnapshot } from '@omp-bot/protocol';
import { CreateEditor, ManageEditor } from './definition-editor';
import type { EditorFormProps } from './definition-editor';
import type { EditorTarget } from './inspector';
import { ModelPicker } from './model-picker';
import type { SettingsSession } from './settings-session';
import { AGENT_EDITOR_CLOSE, AGENT_EDITOR_DIALOG } from './editor.styles';

/** 嵌套的模型选择、草稿、编辑和删除对话框复用焦点边界。 */
export function SettingsEditor({ target, data, cwd, session, close }: {
  /** 打开时冻结的具体操作，不隐式更换定义或写入层。 */ target: EditorTarget;
  /** 当前显示的设置目录。 */ data: AgentSettingsSnapshot;
  /** 已认证项目目录，仅显示。 */ cwd: string;
  /** 保存与读取的会话。 */ session: SettingsSession;
  /** 结束编辑并回到设置页。 */ close(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const busy = !!state.busy;
  const generating = state.busy === 'generate';
  const writing = busy && !generating;

  useLayoutEffect(() => {
    const node = dialog.current!;
    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const host = node.closest('.agent-settings');
    node.showModal();
    node.querySelector<HTMLElement>(target.kind === 'delete' ? '[data-agent-cancel]' : '[data-agent-editor-focus]')?.focus();
    return () => {
      node.close();
      if (origin?.isConnected && origin.checkVisibility()) origin.focus();
      else {
        const heading = host?.querySelector<HTMLElement>('[data-agent-heading]');
        (heading?.checkVisibility() ? heading : host?.querySelector<HTMLElement>('input[type=search]'))?.focus();
      }
    };
  }, [target.kind]);

  function cancel() {
    if (writing) return;
    session.cancelGeneration();
    session.clearFeedback();
    close();
  }

  const form: EditorFormProps = {
    busy, error: state.error, needsRead: state.needsRead, cancel,
    reload() { close(); void session.read(); },
    async save(change) { if (await session.save(change)) close(); },
  };

  return <dialog className={AGENT_EDITOR_DIALOG} ref={dialog} aria-labelledby="agent-settings-editor-title"
    onCancel={event => { event.preventDefault(); event.stopPropagation(); cancel(); }}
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
    {target.kind === 'create' ? <CreateEditor data={data} form={form} session={session} generating={generating} />
      : target.kind === 'role' || target.kind === 'override' ? <ModelPicker target={target} data={data} cwd={cwd} form={form} />
        : <ManageEditor agent={target.agent} action={target.kind} form={form} />}
    <button type="button" className={AGENT_EDITOR_CLOSE} title="关闭编辑" aria-label="关闭编辑"
      disabled={writing} onClick={cancel}><X size={18} /></button>
  </dialog>;
}
