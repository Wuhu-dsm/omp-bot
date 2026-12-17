/** 永久删除会话前的二次确认弹窗，复用工作台双主题与焦点归还。 */
import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Dialog } from '../components/ui';
import {
  CONFIRM_ACTIONS_CLASS,
  CONFIRM_CANCEL_BTN_CLASS,
  CONFIRM_DANGER_BTN_CLASS,
  CONFIRM_DESC_CLASS,
  CONFIRM_DIALOG_CLASS,
  CONFIRM_OVERLAY_CLASS,
  CONFIRM_TITLE_CLASS,
  DIALOG_CLOSE_BTN_CLASS,
} from './shell.styles';

interface DeleteSessionDialogProps {
  /** 是否展示确认框。 */ open: boolean;
  /** 会话标题。 */ title: string;
  /** 是否已落盘为本地会话文件。 */ persisted: boolean;
  /** 取消并关闭确认框。 */ onCancel(): void;
  /** 执行实际删除；返回是否成功删除。 */ onConfirm(): Promise<boolean>;
}

/** 明确提示磁盘文件将被永久删除且不可恢复，默认聚焦取消避免误删。 */
export function DeleteSessionDialog({ open, title, persisted, onCancel, onConfirm }: DeleteSessionDialogProps) {
  const [busy, setBusy] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    const ok = await onConfirm().catch(() => false);
    if (!ok) setBusy(false);
  }

  return <Dialog.Root open={open} onOpenChange={next => { if (!next && !busy) onCancel(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className={CONFIRM_OVERLAY_CLASS} />
      <Dialog.Content className={CONFIRM_DIALOG_CLASS} data-delete-dialog
        onOpenAutoFocus={event => {
          event.preventDefault();
          cancel.current?.focus();
        }}>
        <Dialog.Title className={CONFIRM_TITLE_CLASS}>永久删除会话</Dialog.Title>
        <Dialog.Description className={CONFIRM_DESC_CLASS}>
          {persisted
            ? `确定要永久删除「${title}」吗？磁盘上的会话记录文件将被直接删除，且无法恢复。`
            : `确定要删除「${title}」吗？未保存的会话内容将被移除，且无法恢复。`}
        </Dialog.Description>
        <div className={CONFIRM_ACTIONS_CLASS}>
          <button ref={cancel} type="button" className={CONFIRM_CANCEL_BTN_CLASS} disabled={busy}
            onClick={onCancel}>取消</button>

          <button type="button" className={CONFIRM_DANGER_BTN_CLASS} data-confirm-delete disabled={busy}
            onClick={() => void confirm()}>{busy ? '正在删除…' : '永久删除'}</button>
        </div>
        <Dialog.Close type="button" aria-label="关闭删除确认" className={DIALOG_CLOSE_BTN_CLASS} disabled={busy}>
          <X size={16} />
        </Dialog.Close>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
