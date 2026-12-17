/** 主对话与定向补充共用输入、发送键、停止键和输入器外框。 */
import type { ReactNode, RefObject, TextareaHTMLAttributes } from 'react';
import type { Draft, Preferences } from '../model';
import { Tooltip } from '../components/ui';
import { cn } from '../lib/cn';
import { MagicTextarea } from '../magic/text';
import { primaryShortcut } from '../shortcuts';
import {
  cpBarClass,
  cpEdgeClass,
  cpEditorClass,
  cpSendClass,
  cpSendIconClass,
  cpStopIconClass,
  cpTextareaClass,
} from './composer.styles';
import { ComposerSlashChip, parseLeadingSlashToken } from '../workflow/slash-token';
import { CP_INPUT_SHELL_CLASS, CP_INPUT_SHELL_SLASH_CLASS } from '../workflow/styles';
import { composerKeystroke } from './send-key';

interface FrameProps {
  /** 输入节点供选择、附件交互和键盘规则使用。 */ input: RefObject<HTMLTextAreaElement | null>;
  /** 输入器的稳定标识。 */ inputId: string;
  /** 主操作的稳定标识。 */ buttonId: string;
  /** 当前目标的草稿与选区。 */ draft: Pick<Draft, 'text' | 'selection'>;
  /** 当前目标的只读状态。 */ readOnly?: boolean;
  /** Enter 或 Ctrl+Enter 偏好。 */ sendKey: Preferences['sendKey'];
  /** 主按钮当前动作。 */ action: 'send' | 'stop' | 'steer' | 'followUp';
  /** 动作是否可提交。 */ allowed: boolean;
  /** 动作标签与工具提示。 */ hint: string;
  /** 输入框空态。 */ placeholder: string;
  /** 输入框的辅助名称。 */ label: string;
  /** 输入前的附件条。 */ files?: ReactNode;
  /** 输入法、光标范围与剪贴板处理。 */ editing?: TextareaHTMLAttributes<HTMLTextAreaElement>;
  /** 输入后的模型及状态控制。 */ controls: ReactNode;
  /** 位于发送/停止按钮旁的独立扩展动作（如全局暂停按钮）。 */ extraAction?: ReactNode;
  /** 写入当前目标的草稿。 */ edit(patch: Partial<Pick<Draft, 'text' | 'selection'>>): void;
  /** 提交主按钮当前动作。 */ execute(): void;
  /** 定向输入器在自己的输入节点中处理 Escape。 */ localEscape?: boolean;
}

function selectionOf(input: HTMLTextAreaElement, offset = 0): NonNullable<Draft['selection']> {
  return [input.selectionStart + offset, input.selectionEnd + offset, input.selectionDirection];
}

/** 空输入的 Enter 不触发停止；保留换行、输入法和辅助技术触发。 */
export function ComposerFrame({ input, inputId, buttonId, draft, readOnly, sendKey, action, allowed, hint, placeholder,
  label, files, controls, extraAction, edit, execute, localEscape, editing }: FrameProps) {
  const shortcut = action === 'stop' ? 'Esc' : sendKey === 'ctrl_enter' ? primaryShortcut('Enter') : 'Enter';
  const slash = parseLeadingSlashToken(draft.text, 'composer');
  const prefix = slash ? `/${slash.command} ` : '';
  const shownText = slash ? slash.rest : draft.text;
  const offset = slash ? slash.prefixLength : 0;
  return <div className={cpEdgeClass}><div className={cpEditorClass}>
    {files}
    <div className={cn(CP_INPUT_SHELL_CLASS, slash && CP_INPUT_SHELL_SLASH_CLASS)}>
      {slash && <ComposerSlashChip command={slash.command} label={slash.label} onClear={() => {
        edit({ text: slash.rest, selection: [0, 0, 'none'] });
        input.current?.focus({ preventScroll: true });
      }} />}
      <MagicTextarea {...editing} className={cn(cpTextareaClass, editing?.className)} id={inputId} ref={input} rows={1} placeholder={slash ? '继续输入指令内容…' : placeholder} aria-label={label}
        value={shownText} readOnly={readOnly} onKeyDown={event => {
          if (slash && !readOnly && event.key === 'Backspace' && !event.ctrlKey && !event.metaKey && !event.altKey &&
              event.currentTarget.selectionStart === 0 && event.currentTarget.selectionEnd === 0) {
            event.preventDefault();
            edit({ text: slash.rest, selection: [0, 0, 'none'] });
            return;
          }
          editing?.onKeyDown?.(event);
          if (event.defaultPrevented) return;
          const command = !readOnly && composerKeystroke(event, sendKey, action, allowed, Boolean(localEscape));
          if (!command) return;
          event.preventDefault();
          if (command === 'stop') event.stopPropagation();
          if (command !== 'prevent') execute();
        }} onChange={event => {
          const next = prefix + event.currentTarget.value;
          edit({ text: next, selection: selectionOf(event.currentTarget, prefix.length) });
        }} onSelect={event => {
          const next = selectionOf(event.currentTarget, offset);
          if (next.some((value, index) => value !== draft.selection?.[index])) edit({ selection: next });
        }} />
    </div>
    <div className={cpBarClass}>
      {controls}
      {extraAction}
      <Tooltip text={hint} shortcut={allowed ? shortcut : undefined}>
        <button type="button" id={buttonId} className={cpSendClass} disabled={!allowed}
          data-action={action} aria-label={hint} onClick={event => { if (event.detail < 2) execute(); }}>
          <svg className={cn(cpSendIconClass, action === 'stop' ? cpStopIconClass : 'cp-arrowUp')} viewBox="0 0 24 24" aria-hidden="true"
            fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
            <path d={action === 'stop' ? 'M7 5h10q2 0 2 2v10q0 2-2 2H7q-2 0-2-2V7q0-2 2-2Z' : 'M12 20V4m-7 7 7-7 7 7'} />
          </svg>
        </button>
      </Tooltip>
    </div>
  </div></div>;
}
