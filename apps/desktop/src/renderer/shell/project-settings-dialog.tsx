/** 项目设置弹窗：查看工作区路径、目录信息与会话数，并支持自定义侧栏展示别名。 */
import { Copy, RotateCcw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { writeClipboardText } from '../components/markdown/copy';
import { Dialog, message } from '../components/ui';
import { cn } from '../lib/cn';
import type { Project } from '../model';
import { defaultProjectName } from '../project-actions';
import {
  CONFIRM_ACTIONS_CLASS,
  CONFIRM_CANCEL_BTN_CLASS,
  CONFIRM_DESC_CLASS,
  CONFIRM_DIALOG_CLASS,
  CONFIRM_OVERLAY_CLASS,
  CONFIRM_TITLE_CLASS,
  DIALOG_CLOSE_BTN_CLASS,
} from './shell.styles';

interface ProjectSettingsDialogProps {
  /** 是否打开弹窗。 */ open: boolean;
  /** 目标项目信息。 */ project: Project;
  /** 当前自定义别名（未设置时为空）。 */ customAlias?: string;
  /** 归属该项目的会话数量。 */ sessionCount: number;
  /** 该项目当前是否已置顶。 */ pinned: boolean;
  /** 关闭弹窗。 */ onClose(): void;
  /** 保存新的侧栏展示别名（空字符串代表恢复默认目录名）。 */ onSave(alias: string): Promise<void>;
}

const SETTINGS_DIALOG_CLASS = cn(CONFIRM_DIALOG_CLASS, 'project-settings-dialog w-[min(460px,calc(100%-32px))]');
const SETTINGS_INPUT_CLASS = cn(
  'project-settings-input flex-1 min-w-0 h-[34px] px-[10px] border border-border-control rounded-[8px]',
  'bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] text-ink text-[length:var(--text-sm)]',
  'focus-visible:outline-2 focus-visible:outline-prism-violet focus-visible:-outline-offset-1',
);
const SETTINGS_RESET_CLASS = cn(
  'project-settings-reset inline-flex items-center gap-[5px] h-[34px] px-[10px] shrink-0',
  'border border-border-control rounded-[9px] bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)] text-ink-secondary text-[length:var(--text-xs)]',
  '[transition:background-color_0.12s,color_0.12s,opacity_0.12s]',
  'enabled:hover:bg-control-hover enabled:hover:text-ink disabled:opacity-45 disabled:cursor-default',
);
const SETTINGS_META_CLASS = 'project-settings-meta flex flex-col gap-[10px] m-0 p-3 border border-hairline rounded-[10px] bg-[color-mix(in_srgb,var(--surface-control)_42%,transparent)]';
const SETTINGS_META_ROW_CLASS = 'project-settings-meta-row flex flex-col gap-[3px] min-w-0';
const SETTINGS_META_DT_CLASS = 'text-[length:var(--text-2xs)] text-ink-muted';
const SETTINGS_META_DD_CLASS = 'm-0 text-[length:var(--text-xs)] text-ink break-all';
const SETTINGS_COPY_CLASS = 'project-settings-copy grid place-items-center w-6 h-6 shrink-0 rounded-[6px] text-ink-muted hover:bg-hover hover:text-ink';
const SETTINGS_SAVE_CLASS = cn(
  'project-settings-save h-8 px-[14px] border border-transparent rounded-[9px] bg-prism-violet text-white',
  'text-[length:var(--text-sm)] font-medium [transition:opacity_0.12s]',
  'enabled:hover:opacity-90 focus-visible:outline-2 focus-visible:outline-prism-violet focus-visible:outline-offset-2',
  'disabled:opacity-55 disabled:cursor-default',
);

/** 展示项目只读元信息并允许修改或恢复侧栏展示名称。 */
export function ProjectSettingsDialog({
  open, project, customAlias, sessionCount, pinned, onClose, onSave,
}: ProjectSettingsDialogProps) {
  const fallbackName = defaultProjectName(project.cwd);
  const [alias, setAlias] = useState(customAlias ?? project.name);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setAlias(customAlias ?? project.name);
  }, [open, customAlias, project.name, project.cwd]);

  const trimmed = alias.trim();
  const canReset = Boolean(customAlias) || (trimmed !== '' && trimmed !== fallbackName);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await onSave(trimmed === fallbackName ? '' : trimmed);
      message.success('已更新项目名称');
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return <Dialog.Root open={open} onOpenChange={next => { if (!next && !saving) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className={CONFIRM_OVERLAY_CLASS} />
      <Dialog.Content className={SETTINGS_DIALOG_CLASS} data-project-settings-dialog>
        <Dialog.Title className={CONFIRM_TITLE_CLASS}>项目设置</Dialog.Title>
        <Dialog.Description className={CONFIRM_DESC_CLASS}>查看工作区目录信息，或自定义该项目在侧栏中的显示名称。</Dialog.Description>
        <form className="project-settings-form flex flex-col gap-[14px] mt-[14px]" onSubmit={event => void handleSubmit(event)}>
          <div className="project-settings-field flex flex-col gap-[6px]">
            <label htmlFor="projectAliasInput" className="text-[length:var(--text-xs)] font-medium text-ink-secondary">侧栏显示名称</label>
            <div className="project-settings-input-row flex items-center gap-2">
              <input
                id="projectAliasInput"
                type="text"
                className={SETTINGS_INPUT_CLASS}
                value={alias}
                placeholder={fallbackName}
                disabled={saving}
                onChange={event => setAlias(event.target.value)}
              />
              <button
                type="button"
                className={SETTINGS_RESET_CLASS}
                title="恢复默认目录名"
                disabled={saving || !canReset}
                onClick={() => setAlias(fallbackName)}
              >
                <RotateCcw size={13} aria-hidden="true" />
                <span>恢复默认</span>
              </button>
            </div>
            <span className="project-settings-hint text-[length:var(--text-2xs)] text-ink-muted">留空或点击「恢复默认」将显示原始目录名「{fallbackName}」。</span>
          </div>

          <dl className={SETTINGS_META_CLASS}>
            <div className={SETTINGS_META_ROW_CLASS}>
              <dt className={SETTINGS_META_DT_CLASS}>工作区路径</dt>
              <dd className={cn(SETTINGS_META_DD_CLASS, 'project-settings-path-row flex items-center gap-[6px]')}>
                <code className="project-settings-path flex-1 min-w-0 font-mono text-[length:var(--text-2xs)] text-ink-secondary [overflow-wrap:anywhere]" title={project.cwd}>{project.cwd}</code>
                <button
                  type="button"
                  className={SETTINGS_COPY_CLASS}
                  aria-label="复制项目路径"
                  title="复制项目路径"
                  onClick={() => {
                    void writeClipboardText(project.cwd).then(
                      () => message.success('已复制项目路径'),
                      () => message.error('无法复制项目路径'),
                    );
                  }}
                >
                  <Copy size={13} aria-hidden="true" />
                </button>
              </dd>
            </div>
            <div className="project-settings-meta-grid grid grid-cols-3 gap-[10px]">
              <div className={SETTINGS_META_ROW_CLASS}>
                <dt className={SETTINGS_META_DT_CLASS}>默认目录名</dt>
                <dd className={SETTINGS_META_DD_CLASS}>{fallbackName}</dd>
              </div>
              <div className={SETTINGS_META_ROW_CLASS}>
                <dt className={SETTINGS_META_DT_CLASS}>会话数量</dt>
                <dd className={SETTINGS_META_DD_CLASS}>{sessionCount} 个会话</dd>
              </div>
              <div className={SETTINGS_META_ROW_CLASS}>
                <dt className={SETTINGS_META_DT_CLASS}>置顶状态</dt>
                <dd className={SETTINGS_META_DD_CLASS}>{pinned ? '已置顶' : '未置顶'}</dd>
              </div>
            </div>
          </dl>

          <div className={CONFIRM_ACTIONS_CLASS}>
            <button type="button" className={CONFIRM_CANCEL_BTN_CLASS} disabled={saving} onClick={onClose}>取消</button>
            <button type="submit" className={SETTINGS_SAVE_CLASS} data-project-settings-save disabled={saving}>
              {saving ? '正在保存…' : '保存'}
            </button>
          </div>
        </form>
        <Dialog.Close type="button" aria-label="关闭项目设置" className={DIALOG_CLOSE_BTN_CLASS} disabled={saving}>
          <X size={16} />
        </Dialog.Close>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
