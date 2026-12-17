/** 移除项目前的二次确认弹窗，明确告知仅移除工作区关联、不删除本地文件。 */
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

interface RemoveProjectDialogProps {
  /** 是否展示确认框。 */ open: boolean;
  /** 项目当前展示名称。 */ name: string;
  /** 项目完整本地路径。 */ cwd: string;
  /** 取消并关闭确认框。 */ onCancel(): void;
  /** 确认移除工作区关联；返回是否移除成功。 */ onConfirm(): Promise<boolean>;
}

/** 移除左侧项目配置前确认，绝不删除磁盘文件，默认聚焦取消避免误点。 */
export function RemoveProjectDialog({ open, name, cwd, onCancel, onConfirm }: RemoveProjectDialogProps) {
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
      <Dialog.Content
        className={CONFIRM_DIALOG_CLASS}
        data-delete-dialog
        data-remove-project-dialog
        onOpenAutoFocus={event => {
          event.preventDefault();
          cancel.current?.focus();
        }}
      >
        <Dialog.Title className={CONFIRM_TITLE_CLASS}>移除项目</Dialog.Title>
        <Dialog.Description className={CONFIRM_DESC_CLASS}>
          确定要从左侧项目列表移除「{name}」吗？仅从列表移除工作区关联，不会删除本地磁盘上的任何文件（{cwd}）。
        </Dialog.Description>
        <div className={CONFIRM_ACTIONS_CLASS}>
          <button ref={cancel} type="button" className={CONFIRM_CANCEL_BTN_CLASS} disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className={CONFIRM_DANGER_BTN_CLASS}
            data-confirm-remove-project
            disabled={busy}
            onClick={() => void confirm()}
          >
            {busy ? '正在移除…' : '移除项目'}
          </button>
        </div>
        <Dialog.Close type="button" aria-label="关闭移除确认" className={DIALOG_CLOSE_BTN_CLASS} disabled={busy}>
          <X size={16} />
        </Dialog.Close>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
