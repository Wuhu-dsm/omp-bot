/** 在当前分支弹层内复核具体工作树，默认把焦点放在取消。 */
import { Trash2 } from 'lucide-react';
import { useId, useLayoutEffect, useRef } from 'react';
import type { Repository } from '../../shared/desktop';
import {
  wtIconClass,
  wtRemoveActionsClass,
  wtRemoveCancelBtnClass,
  wtRemoveClass,
  wtRemoveConfirmBtnClass,
  wtRemoveDescClass,
  wtRemoveHeadingClass,
  wtRemoveMarkClass,
  wtRemoveTargetClass,
  wtRemoveTitleClass,
} from './worktree.styles';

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

  return <section className={wtRemoveClass} aria-labelledby={id}>
    <header className={wtRemoveHeadingClass}>
      <span className={wtRemoveMarkClass}><Trash2 className={wtIconClass} aria-hidden="true" /></span>
      <div><h2 className={wtRemoveTitleClass} id={id}>清理工作树？</h2><p className={wtRemoveDescClass}>只移除工作树目录，保留分支。</p></div>
    </header>
    <dl className={wtRemoveTargetClass} id={targetId}>
      <dt>分支</dt><dd>{tree.name}</dd>
      <dt>目录</dt><dd>{tree.cwd}</dd>
    </dl>
    <div className={wtRemoveActionsClass}>
      <button ref={cancel} type="button" className={wtRemoveCancelBtnClass} data-cancel-tree-remove disabled={busy} onClick={onCancel}>取消</button>
      <button type="button" className={wtRemoveConfirmBtnClass} data-confirm-tree-remove disabled={busy} aria-describedby={targetId}
        onClick={() => void onConfirm()}>
        {busy ? '正在清理…' : '确认清理'}
      </button>
    </div>
  </section>;
}
