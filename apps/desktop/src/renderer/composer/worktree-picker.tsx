/** 欢迎页的分支与工作树选择器。 */
import { Check, Folder, GitBranch, GitFork, Trash2 } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { Repository } from '../../shared/desktop';
import type { Project, Workbench } from '../model';
import { Down, Picker, type Menus } from './picker';
import { WorktreeRemove } from './worktree-remove';
import { cpChoiceSubtitleClass, cpDividerClass, cpIconClass, cpLabelClass, cpMenuLabelClass } from './composer.styles';
import {
  wtBranchBtnClass,
  wtCheckboxClass,
  wtCleanBtnClass,
  wtHeadingClass,
  wtMenuBodyClass,
  wtNewOptionBtnClass,
  wtNewOptionNoteClass,
  wtOpenBtnClass,
  wtOpenPathClass,
  wtPickerPanelClass,
  wtRefsListClass,
  wtRowClass,
  wtTickIconClass,
  wtTreesListClass,
  wtTriggerNoteClass,
} from './worktree.styles';

type Tree = Repository['trees'][number];

interface WorktreePickerProps {
  /** 由欢迎草稿指向的项目。 */ project: Project;
  /** 当前项目中实际存在的本地 Git 目标。 */ repo: Repository;
  /** 输入器的互斥弹层状态。 */ menus: Menus;
  /** 首次发送前暂存的建树意图。 */ worktree?: Workbench['worktree'];
  /** 首发或清理期间锁定工作树选择。 */ busy?: boolean;
  /** 更新建树意图；省略分支表示不建树。 */ plan: Workbench['planWorktree'];
  /** 打开已存在的工作树作为目标。 */ choose(tree: Tree): void;
  /** 经确认后请求进程清理工作树。 */ remove(tree: Tree): Promise<boolean>;
}

/** 显示当前项目中的分支和已有工作树。 */
export function WorktreePicker({ project, repo, menus, worktree, busy, plan, choose, remove }: WorktreePickerProps) {
  const [clean, setClean] = useState<Tree>();
  const [removing, setRemoving] = useState(false);
  const [restorePath, setRestorePath] = useState<string>();
  const branch = worktree?.base ?? repo.head;
  const hint = worktree ? `${branch} · 新工作树` : branch;
  const Icon = worktree ? GitFork : GitBranch;
  const locked = busy || removing;
  function back(path: string) {
    setRestorePath(path);
    setClean(undefined);
  }

  async function confirm() {
    if (!clean || locked) return;
    setRemoving(true);
    try {
      if (await remove(clean)) back('');
    } finally {
      setRemoving(false);
    }
  }

  return <Picker id="branchTrigger" label="选择分支与工作树" hint={hint} kind="branches" menus={menus}
    className={wtPickerPanelClass} onOpen={() => {
      setRestorePath(undefined);
      setClean(undefined);
    }} onEscape={event => {
      if (!clean) return;
      event.preventDefault();
      if (!locked) back(clean.cwd);
    }}
    triggerProps={{ 'data-worktree': worktree ? 'new' : undefined, disabled: locked, 'aria-description': hint }}
    trigger={<><Icon className={cpIconClass} aria-hidden="true" /><span className={cpLabelClass}>{branch}</span>
      {worktree && <span className={wtTriggerNoteClass}>· 新工作树</span>}<Down /></>}>
    {(close) => clean ? <WorktreeRemove tree={clean} busy={locked} onCancel={() => back(clean.cwd)} onConfirm={confirm} />
      : <WorktreeMenu project={project} repo={repo} worktree={worktree} busy={locked}
        plan={plan} choose={choose} onClean={setClean} close={close} restorePath={restorePath} />}
  </Picker>;
}

/** 展示可选择的分支、建树意图与已有工作树。 */
export function WorktreeMenu({ project, repo, worktree, busy, plan, choose, close, onClean, restorePath }:
Omit<WorktreePickerProps, 'menus' | 'remove'> & {
  /** 打开对应工作树的清理确认。 */ onClean(tree: Tree): void;
  /** 已选定目标后收起菜单。 */ close(): void;
  /** 取消确认时恢复清理入口；空字符串表示恢复分支选项。 */ restorePath?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const projectId = useId();
  const treesId = useId();
  const noteId = useId();
  const branch = worktree?.base ?? repo.head;
  const checked = Boolean(worktree);
  const branches = repo.branches[0] === repo.head ? repo.branches : [repo.head, ...repo.branches.filter(ref => ref !== repo.head)];

  useLayoutEffect(() => {
    const menu = root.current;
    if (!menu) return;
    const selected = menu.querySelector<HTMLButtonElement>('[data-cp-autofocus]');
    const restore = restorePath
      ? menu.querySelector<HTMLButtonElement>(`[data-remove-tree="${CSS.escape(restorePath)}"]`)
      : undefined;
    const target = restore || selected;
    if (!target) return;
    const scroller = target.closest<HTMLElement>('.cp-refs, .cp-trees, .cp-worktree-picker');
    if (scroller) {
      const box = target.getBoundingClientRect();
      const frame = scroller.getBoundingClientRect();
      if (box.top < frame.top) scroller.scrollTop -= frame.top - box.top;
      else if (box.bottom > frame.bottom) scroller.scrollTop += box.bottom - frame.bottom;
    }
    if (restorePath !== undefined) target.focus({ preventScroll: true });
  }, [restorePath]);

  return <div className={wtMenuBodyClass} ref={root}>
    <div className={wtHeadingClass} id={projectId}>
      <Folder className={cpIconClass} aria-hidden="true" /><span className={cpLabelClass} title={project.name}>{project.name}</span>
    </div>
    <div className={wtRefsListClass} role="group" aria-labelledby={projectId}>
      {branches.map(ref => <button key={ref} type="button" className={wtBranchBtnClass} data-choice={ref} data-branch={ref} disabled={busy}
        data-cp-autofocus={ref === branch && !busy ? '' : undefined} aria-pressed={ref === branch}
        onClick={() => {
          plan(checked || ref !== repo.head ? ref : undefined, worktree?.branch);
          close();
        }}>
        <GitBranch className={cpIconClass} aria-hidden="true" />
        <span className={cpMenuLabelClass} title={ref}>{ref}{repo.unborn && <small className={cpChoiceSubtitleClass}>尚无提交</small>}</span>
        {ref === branch && <Check className={wtTickIconClass} aria-hidden="true" />}
      </button>)}
    </div>
    {!repo.unborn && <>
      <div className={cpDividerClass} />
      <button type="button" role="checkbox" aria-label="使用新工作树" aria-checked={checked} aria-describedby={noteId}
        className={wtNewOptionBtnClass} data-choice="new" data-value="new" disabled={busy}
        onClick={() => plan(checked ? undefined : repo.head)}>
        <GitFork className={cpIconClass} aria-hidden="true" />
        <span className={cpMenuLabelClass}>使用新工作树<small className={wtNewOptionNoteClass} id={noteId}>
          {branch === repo.head ? '首次发送时创建，带上当前目录的改动' : '首次发送时创建，不带当前目录的改动'}
        </small></span>
        <span className={wtCheckboxClass} aria-hidden="true">{checked && <Check />}</span>
      </button>
    </>}
    {repo.trees.length > 0 && <>
      <div className={cpDividerClass} /><div className={wtHeadingClass} id={treesId}>已有工作树</div>
      <div className={wtTreesListClass} role="group" aria-labelledby={treesId}>
        {repo.trees.map(tree => <div key={tree.cwd} className={wtRowClass}>
          <button type="button" className={wtOpenBtnClass} data-choice={tree.cwd} data-tree-path={tree.cwd}
            aria-pressed={tree.cwd === project.cwd} disabled={busy} onClick={() => {
              close();
              choose(tree);
            }}>
            <GitFork className={cpIconClass} aria-hidden="true" />
            <span className={cpMenuLabelClass} title={tree.name}>{tree.name}<small className={wtOpenPathClass} title={tree.cwd}>{tree.cwd}</small></span>
            {tree.cwd === project.cwd && <Check className={wtTickIconClass} aria-hidden="true" />}
          </button>
          {tree.managed && <button type="button" className={wtCleanBtnClass} title="清理工作树"
            aria-label={`清理工作树 ${tree.name}`} data-remove-tree={tree.cwd} disabled={busy}
            onClick={event => {
              event.stopPropagation();
              onClean(tree);
            }}><Trash2 className={cpIconClass} aria-hidden="true" /></button>}
        </div>)}
      </div>
    </>}
  </div>;
}
