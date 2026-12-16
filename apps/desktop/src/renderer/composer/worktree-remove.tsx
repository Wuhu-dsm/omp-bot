/** 在当前分支弹层内复核具体工作树，默认把焦点放在取消。 */
import { Trash2 } from 'lucide-react';
import { useId, useLayoutEffect, useRef } from 'react';
import type { Repository } from '../../shared/desktop';

interface WorktreeRemoveProps {
  /** 用户已选定的受管工作树。 */ tree: Repository['trees'][number];
  /** 已将确认提交给宿主，尚未收到回执。 */ busy: boolean;
  /** 取消清理并返回列表。 */ onCancel(): void;
  /** 清理当前显示的完整目标。 */ onConfirm(): Promise<void>;
}

/** 完整展示分支和目录，明确区分清理目录与删除分支。 */
export function WorktreeRemove({ tree, busy, onCancel, onConfirm }: WorktreeRemoveProps) {
  const id = useId();
  const targetId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!busy) cancel.current?.focus();
  }, [busy]);

  return <section className="worktree-remove" aria-labelledby={id}>
    <header className="worktree-remove-heading">
      <span className="worktree-remove-mark"><Trash2 className="cp-icon" aria-hidden="true" /></span>
      <div><h2 id={id}>清理工作树？</h2><p>只移除工作树目录，保留分支。</p></div>
    </header>
    <dl className="worktree-remove-target" id={targetId}>
      <dt>分支</dt><dd>{tree.name}</dd>
      <dt>目录</dt><dd>{tree.cwd}</dd>
    </dl>
    <div className="worktree-remove-actions">
      <button ref={cancel} type="button" data-cancel-tree-remove disabled={busy} onClick={onCancel}>取消</button>
      <button type="button" data-confirm-tree-remove disabled={busy} aria-describedby={targetId}
        onClick={() => void onConfirm()}>
        {busy ? '正在清理…' : '确认清理'}
      </button>
    </div>
  </section>;
}
