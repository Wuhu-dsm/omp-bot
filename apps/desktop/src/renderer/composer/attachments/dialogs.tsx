/** 附件对话框只展示本次授权的目录项、可信图片或脱敏操作说明。 */
import { ChevronDown, ChevronRight, Folder, ShieldAlert, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { InputFile } from '../../../shared/input';
import { Dialog, LoadingState } from '../../components/ui';
import { cn } from '../../lib/cn';
import {
  ATTACH_COMMIT,
  ATTACH_DIALOG_ACTIONS,
  ATTACH_DIALOG_CANCEL,
  ATTACH_DIALOG_CLOSE,
  ATTACH_DIALOG_CONTENT,
  ATTACH_DIALOG_DESC,
  ATTACH_DIALOG_OVERLAY,
  ATTACH_DIALOG_TITLE,
  ATTACH_DIALOG_WIDTH,
  ATTACH_FOLDER,
  ATTACH_FOLDER_EMPTY,
  ATTACH_FOLDER_LIST,
  ATTACH_FOLDER_ROW,
  ATTACH_IMAGE_BOX,
  ATTACH_IMAGE_ERROR,
  ATTACH_IMAGE_IMG,
  ATTACH_PRIVACY,
} from './styles';

interface DialogProps {
  /** 标题。 */ title: string;
  /** 操作说明。 */ description: string;
  /** 包含滚动区与操作按钮。 */ children: ReactNode;
  /** 模态窗口内容宽度。 */ size?: 'tree' | 'picture';
  /** 请求关闭，不提交操作。 */ close(): void;
  /** 把焦点归还仍然存在的触发节点。 */ returnFocus(): void;
}

function AttachmentDialog({ title, description, children, size, close, returnFocus }: DialogProps) {
  return <Dialog.Root open onOpenChange={open => { if (!open) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className={cn('desktop-confirm-overlay', ATTACH_DIALOG_OVERLAY)} />
      <Dialog.Content className={cn('desktop-confirm-dialog cp-attach-dialog', ATTACH_DIALOG_CONTENT, ATTACH_DIALOG_WIDTH[size ?? 'default'])} data-size={size} onCloseAutoFocus={event => {
        event.preventDefault();
        returnFocus();
      }}>
        <Dialog.Title className={ATTACH_DIALOG_TITLE}>{title}</Dialog.Title>
        <Dialog.Description className={ATTACH_DIALOG_DESC}>{description}</Dialog.Description>
        <Dialog.Close type="button" className={cn('cp-attach-dialog-close', ATTACH_DIALOG_CLOSE)} aria-label="关闭"><X size={17} aria-hidden="true" /></Dialog.Close>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

/** 确认之前不向页面透露疑似凭据的内容、长度或名称。 */
export function SensitivePaste({ close, returnFocus, approve }: Pick<DialogProps, 'close' | 'returnFocus'> & {
  /** 只提交 SDK 返回的脱敏结果。 */ approve(): void;
}) {
  return <AttachmentDialog title="粘贴内容可能含有秘密" description="疑似密钥未写入草稿。可以粘贴脱敏后的内容，或取消这次粘贴。"
    close={close} returnFocus={returnFocus}>
    <div className={cn('cp-attach-privacy', ATTACH_PRIVACY)}><ShieldAlert size={18} aria-hidden="true" />秘密会被替换为 [REDACTED]</div>
    <div className={cn('desktop-confirm-actions', ATTACH_DIALOG_ACTIONS)}>
      <Dialog.Close type="button" className={cn('desktop-confirm-cancel', ATTACH_DIALOG_CANCEL)}>取消</Dialog.Close>
      <button type="button" className={cn('cp-attach-commit', ATTACH_COMMIT)} onClick={approve}>粘贴脱敏文本</button>
    </div>
  </AttachmentDialog>;
}

function loadError(error: unknown) {
  return error instanceof Error ? error.message : '无法读取附件';
}

/** 完整图片按不透明 ID 从主进程复核读取，不放弃已获授权的附件本身。 */
export function ImagePreview({ file, read, close, returnFocus }: Pick<DialogProps, 'close' | 'returnFocus'> & {
  /** 已经放入草稿的图片。 */ file: InputFile;
  /** 读取来源经过复核的图片。 */ read(id: string): Promise<string>;
}) {
  const [src, setSrc] = useState<string>();
  const [error, setError] = useState('');
  useEffect(() => {
    let open = true;
    void read(file.id).then(value => { if (open) setSrc(value); }, value => { if (open) setError(loadError(value)); });
    return () => { open = false; };
  }, [file.id, read]);
  return <AttachmentDialog title={file.name} description="查看附件原图" size="picture" close={close} returnFocus={returnFocus}>
    <div className={cn('cp-attach-image', ATTACH_IMAGE_BOX)}>
      {error ? <p className={ATTACH_IMAGE_ERROR} role="status">{error}</p> : src ? <img className={ATTACH_IMAGE_IMG} src={src} alt={file.name} /> : <LoadingState variant="panel" label="正在读取图片…" />}
    </div>
  </AttachmentDialog>;
}

interface FolderLevels {
  /** 只获取本目录直接子项。 */ read(id: string): Promise<InputFile[]>;
  /** 当前已勾选的文件。 */ checked: ReadonlyMap<string, InputFile>;
  /** 在各层共用同一组选中项。 */ toggle(file: InputFile): void;
}

function Level({ folder, read, checked, toggle }: FolderLevels & {
  /** 被明确展开的目录 ID。 */ folder: string;
}) {
  const [items, setItems] = useState<InputFile[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    let open = true;
    void read(folder).then(value => { if (open) setItems(value); }, value => { if (open) setError(loadError(value)); });
    return () => { open = false; };
  }, [folder, read]);
  if (!items && !error) return <LoadingState variant="inline" label="正在读取此层目录…" />;
  if (!items || !items.length) return <p className={ATTACH_FOLDER_EMPTY} role="status">{error || '此文件夹没有可选文件'}</p>;
  return <ul className={ATTACH_FOLDER_LIST}>
    {items.map(file => <li className={ATTACH_FOLDER_LIST} key={file.id}>{file.kind === 'folder'
      ? <Branch file={file} read={read} checked={checked} toggle={toggle} />
      : <label className={ATTACH_FOLDER_ROW} title={file.name}>
        <input type="checkbox" checked={checked.has(file.id)} onChange={() => toggle(file)} />
        <span>{file.name}</span>
      </label>}
    </li>)}
  </ul>;
}

function Branch({ file, ...tree }: FolderLevels & {
  /** 可以按需展开的子目录。 */ file: InputFile;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" aria-expanded={open} className={cn('cp-attach-branch', ATTACH_FOLDER_ROW)} onClick={() => setOpen(!open)}>
      {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
      <Folder size={15} aria-hidden="true" /><span>{file.name}</span>
    </button>
    {open && <Level folder={file.id} {...tree} />}
  </>;
}

/** 勾选不会读取文件；确认后用选中文件替换默认的目录引用。 */
export function FolderSelection({ folder, read, apply, close, returnFocus }: Pick<DialogProps, 'close' | 'returnFocus'> & {
  /** 草稿中当前保留路径引用的目录。 */ folder: InputFile;
  /** 只获取已获准的目录直接子项。 */ read: FolderLevels['read'];
  /** 用户明确选择的文件。 */ apply(files: InputFile[]): void;
}) {
  const [selected, setSelected] = useState<ReadonlyMap<string, InputFile>>(() => new Map());
  const toggle = (file: InputFile) => setSelected(previous => {
    const next = new Map(previous);
    if (next.has(file.id)) next.delete(file.id);
    else next.set(file.id, file);
    return next;
  });
  return <AttachmentDialog title={folder.name} description="默认仅引用此文件夹路径。可逐层展开，选择要附加的文件。"
    size="tree" close={close} returnFocus={returnFocus}>
    <div className={cn('cp-attach-folder', ATTACH_FOLDER)} data-input-folder><Level folder={folder.id} checked={selected} read={read} toggle={toggle} /></div>
    <div className={cn('desktop-confirm-actions', ATTACH_DIALOG_ACTIONS)}>
      <Dialog.Close type="button" className={cn('desktop-confirm-cancel', ATTACH_DIALOG_CANCEL)}>保留目录路径</Dialog.Close>
      <button type="button" className={cn('cp-attach-commit', ATTACH_COMMIT)} disabled={!selected.size} onClick={() => apply([...selected.values()])}>
        {selected.size ? `添加选中的 ${selected.size} 个文件` : '添加选中的文件'}
      </button>
    </div>
  </AttachmentDialog>;
}
