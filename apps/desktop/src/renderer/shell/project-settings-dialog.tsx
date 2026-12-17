/** 项目设置弹窗：查看工作区路径、目录信息与会话数，并支持自定义侧栏展示别名。 */
import { Copy, RotateCcw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { writeClipboardText } from '../components/markdown/copy';
import { Dialog, message } from '../components/ui';
import type { Project } from '../model';
import { defaultProjectName } from '../project-actions';

interface ProjectSettingsDialogProps {
  /** 是否打开弹窗。 */ open: boolean;
  /** 目标项目信息。 */ project: Project;
  /** 当前自定义别名（未设置时为空）。 */ customAlias?: string;
  /** 归属该项目的会话数量。 */ sessionCount: number;
  /** 该项目当前是否已置顶。 */ pinned: boolean;
  /** 关闭弹窗。 */ onClose(): void;
  /** 保存新的侧栏展示别名（空字符串代表恢复默认目录名）。 */ onSave(alias: string): Promise<void>;
}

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
      <Dialog.Overlay className="desktop-confirm-overlay" />
      <Dialog.Content className="desktop-confirm-dialog project-settings-dialog" data-project-settings-dialog>
        <Dialog.Title>项目设置</Dialog.Title>
        <Dialog.Description>查看工作区目录信息，或自定义该项目在侧栏中的显示名称。</Dialog.Description>
        <form className="project-settings-form" onSubmit={event => void handleSubmit(event)}>
          <div className="project-settings-field">
            <label htmlFor="projectAliasInput">侧栏显示名称</label>
            <div className="project-settings-input-row">
              <input
                id="projectAliasInput"
                type="text"
                className="project-settings-input"
                value={alias}
                placeholder={fallbackName}
                disabled={saving}
                onChange={event => setAlias(event.target.value)}
              />
              <button
                type="button"
                className="project-settings-reset"
                title="恢复默认目录名"
                disabled={saving || !canReset}
                onClick={() => setAlias(fallbackName)}
              >
                <RotateCcw size={13} aria-hidden="true" />
                <span>恢复默认</span>
              </button>
            </div>
            <span className="project-settings-hint">留空或点击「恢复默认」将显示原始目录名「{fallbackName}」。</span>
          </div>

          <dl className="project-settings-meta">
            <div className="project-settings-meta-row">
              <dt>工作区路径</dt>
              <dd className="project-settings-path-row">
                <code className="project-settings-path" title={project.cwd}>{project.cwd}</code>
                <button
                  type="button"
                  className="project-settings-copy"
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
            <div className="project-settings-meta-grid">
              <div className="project-settings-meta-row">
                <dt>默认目录名</dt>
                <dd>{fallbackName}</dd>
              </div>
              <div className="project-settings-meta-row">
                <dt>会话数量</dt>
                <dd>{sessionCount} 个会话</dd>
              </div>
              <div className="project-settings-meta-row">
                <dt>置顶状态</dt>
                <dd>{pinned ? '已置顶' : '未置顶'}</dd>
              </div>
            </div>
          </dl>

          <div className="desktop-confirm-actions">
            <button type="button" className="desktop-confirm-cancel" disabled={saving} onClick={onClose}>取消</button>
            <button type="submit" className="project-settings-save" data-project-settings-save disabled={saving}>
              {saving ? '正在保存…' : '保存'}
            </button>
          </div>
        </form>
        <Dialog.Close type="button" aria-label="关闭项目设置" className="desktop-copy-close" disabled={saving}>
          <X size={16} />
        </Dialog.Close>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
