/** 审阅抽屉的实时只读 Git 差异视图（未提交改动与对比分支模式共用）。 */
import { useLayoutEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, Info, RefreshCw } from 'lucide-react';
import type { GitDiffFileItem, GitDiffScope } from '../../shared/desktop';
import { fileInfo } from '../components/markdown/syntax';
import { LoadingState, Tooltip } from '../components/ui';
import { FileMark } from '../stream/file-mark';
import { PreviewCode } from '../stream/preview-code';
import {
  RV_BADGE_CLASS, RV_BASE_PICKER_CLASS, RV_BASE_SELECT_CLASS, RV_BODY_CLASS,
  RV_COUNTS_CLASS, RV_DETAIL_CLASS, RV_DIFF_CLASS, RV_EMPTY_CLASS, RV_FILES_CLASS,
  RV_FILES_HEADING_CLASS, RV_FILES_LIST_CLASS, RV_FILE_BTN_CLASS, RV_FILE_DIR_CLASS,
  RV_FILE_HEAD_CLASS, RV_FILE_PATH_CLASS, RV_FILE_STEP_CLASS, RV_GIT_CONTROLS_CLASS,
  RV_GIT_RECEIPT_CLASS, RV_ICON_BTN_CLASS, RV_NOTICE_CLASS, RV_RENAME_HINT_CLASS,
  RV_SELECTED_PATH_CLASS, RV_SMALL_CLASS, RV_SPIN_CLASS,
} from './styles';
import type { GitReviewController } from './use-git-review';

function statusBadge(item: GitDiffFileItem, scope: GitDiffScope): { label: string; tone?: string } {
  if (item.status === 'conflicted') return { label: '冲突', tone: 'error' };
  if (scope === 'uncommitted') {
    if (item.status === 'untracked') return { label: '新增', tone: 'add' };
    if (item.status === 'deleted') return { label: '已删除', tone: 'remove' };
    if (item.status === 'renamed') return { label: '重命名' };
    if (item.staging === 'staged') return { label: '已暂存', tone: 'staged' };
    if (item.staging === 'partial') return { label: '部分暂存', tone: 'warn' };
    return { label: '未暂存' };
  }
  if (item.status === 'added' || item.status === 'untracked') return { label: '新增', tone: 'add' };
  if (item.status === 'deleted') return { label: '已删除', tone: 'remove' };
  if (item.status === 'renamed') return { label: '重命名' };
  return { label: '已修改' };
}

function degradedMessage(reason: 'binary' | 'too_large' | 'missing'): string {
  if (reason === 'binary') return '二进制文件，暂不支持纯文本差异预览。';
  if (reason === 'too_large') return '文件超过 512 KiB，暂不展开全文差异预览。';
  return '文件不可读取或已移除，无法生成文本差异。';
}

/** 渲染实时 Git 工具条、文件清单与单文件差异正文，不执行任何仓库写操作。 */
export function GitReviewView({ git }: {
  /** 实时只读 Git 差异控制器。 */ git: GitReviewController;
}) {
  const { summary, selectedPath, detail, detailLoading, detailError } = git;
  const files = summary?.files ?? [];
  const index = Math.max(0, files.findIndex(item => item.path === selectedPath));
  const current = files[index];
  const selectedBtn = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useLayoutEffect(() => {
    const item = selectedBtn.current;
    const view = listRef.current;
    if (!item || !view) return;
    const row = item.getBoundingClientRect();
    const viewport = view.getBoundingClientRect();
    if (row.top < viewport.top) view.scrollTop += row.top - viewport.top;
    else if (row.bottom > viewport.bottom) view.scrollTop += row.bottom - viewport.bottom;
  }, [current?.path]);

  const scopeLabel = git.scope === 'branch'
    ? (summary?.baseRef ? `对比 ${summary.baseRef}` : '对比分支')
    : (summary?.head ? `分支 ${summary.head}` : '未提交改动');

  return <>
    <div className={RV_GIT_RECEIPT_CLASS} data-git-scope-active={git.scope}>
      <span>{scopeLabel}{files.length > 0 ? ` · ${files.length} 个文件` : ''}</span>
      {summary && files.length > 0 && <span className={RV_COUNTS_CLASS} data-review-counts="total"
        data-added={summary.totals.added} data-removed={summary.totals.removed}
        aria-label={`新增 ${summary.totals.added} 行，删除 ${summary.totals.removed} 行`}>
        <span aria-hidden="true">+{summary.totals.added}</span>
        <span aria-hidden="true">−{summary.totals.removed}</span>
      </span>}
      <div className={RV_GIT_CONTROLS_CLASS}>
        {git.scope === 'branch' && (summary?.baseCandidates.length ?? 0) > 0 && (
          <label className={RV_BASE_PICKER_CLASS}>
            <span>基线</span>
            <select className={RV_BASE_SELECT_CLASS} data-git-base="" aria-label="选择对比基线分支" value={git.baseRef ?? ''}
              onChange={event => git.setBaseRef(event.target.value)}>
              {summary!.baseCandidates.map(ref => <option key={ref} value={ref}>{ref}</option>)}
            </select>
          </label>
        )}
        <small className={RV_SMALL_CLASS}>实时只读</small>
        <Tooltip text="刷新改动">
          <button type="button" className={RV_ICON_BTN_CLASS} data-git-refresh="" aria-label="刷新改动"
            aria-busy={git.loading || undefined} onClick={git.refresh}>
            <RefreshCw size={14} className={git.loading ? RV_SPIN_CLASS : undefined} aria-hidden="true" />
          </button>
        </Tooltip>
      </div>
    </div>

    {git.error && <p className={RV_NOTICE_CLASS}><Info size={14} aria-hidden="true" />{git.error}</p>}

    {!current ? (
      git.loading ? (
        <div className={RV_EMPTY_CLASS} data-git-empty="">
          <LoadingState variant="panel" label="正在读取工作区 Git 改动…" />
        </div>
      ) : (
        <p className={RV_EMPTY_CLASS} data-git-empty="">
          {git.scope === 'branch'
            ? (summary?.unborn || !summary?.baseCandidates.length
              ? '当前仓库尚未找到可供对比的基线分支。'
              : `相对 ${summary.baseRef ?? '基线分支'} 暂无改动。`)
            : '当前工作区干净，暂无未提交改动。'}
        </p>
      )
    ) : (
      <div className={RV_BODY_CLASS}>
        <nav className={RV_FILES_CLASS} aria-label="工作区改动文件">
          <h3 className={RV_FILES_HEADING_CLASS}>{git.scope === 'branch' ? '分支改动文件' : '未提交文件'}</h3>
          <ul ref={listRef} className={RV_FILES_LIST_CLASS}>
            {files.map(entry => {
              const info = fileInfo(entry.path);
              const badge = statusBadge(entry, git.scope);
              const isSelected = entry.path === current.path;
              const tooltip = entry.oldPath ? `${entry.oldPath} → ${entry.path}` : entry.path;
              return <li key={entry.path}>
                <button type="button" className={RV_FILE_BTN_CLASS} ref={isSelected ? selectedBtn : undefined}
                  data-review-file={entry.path} data-git-file={entry.path}
                  aria-current={isSelected ? 'true' : undefined} title={tooltip}
                  onClick={() => git.selectPath(entry.path)}>
                  <FileMark language={info.language} />
                  <span className={RV_FILE_PATH_CLASS}>
                    <strong>{info.name}</strong>
                    <small className={RV_FILE_DIR_CLASS} dir="ltr">{info.directory || '.'}</small>
                  </span>
                  <span className={RV_BADGE_CLASS} data-tone={badge.tone}>{badge.label}</span>
                  {entry.binary
                    ? <small className={RV_SMALL_CLASS}>二进制</small>
                    : entry.added !== undefined && entry.removed !== undefined
                      ? <span className={RV_COUNTS_CLASS} data-review-counts="version"
                        data-added={entry.added} data-removed={entry.removed}
                        aria-label={`新增 ${entry.added} 行，删除 ${entry.removed} 行`}>
                        <span aria-hidden="true">+{entry.added}</span>
                        <span aria-hidden="true">−{entry.removed}</span>
                      </span>
                      : <small className={RV_SMALL_CLASS}>待统计</small>}
                </button>
              </li>;
            })}
          </ul>
        </nav>

        <section className={RV_DETAIL_CLASS} aria-label="实时文件差异">
          <div className={RV_FILE_HEAD_CLASS}>
            <span className={RV_SELECTED_PATH_CLASS} title={current.oldPath ? `${current.oldPath} → ${current.path}` : current.path}>
              {fileInfo(current.path).name}
              {current.oldPath && <small className={RV_RENAME_HINT_CLASS}> ← {current.oldPath}</small>}
            </span>
            <div className={RV_FILE_STEP_CLASS} role="group" aria-label="跨文件导航">
              <button type="button" className={RV_ICON_BTN_CLASS} aria-label="上一个文件" title="上一个文件" data-review-prev-file=""
                aria-disabled={!index || undefined} onClick={() => { if (index) git.selectPath(files[index - 1].path); }}>
                <ChevronLeft size={16} aria-hidden="true" />
              </button>
              <span aria-label={`第 ${index + 1} 个文件，共 ${files.length} 个`}>{index + 1}/{files.length}</span>
              <button type="button" className={RV_ICON_BTN_CLASS} aria-label="下一个文件" title="下一个文件" data-review-next-file=""
                aria-disabled={index + 1 >= files.length || undefined} onClick={() => {
                  if (index + 1 < files.length) git.selectPath(files[index + 1].path);
                }}>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </div>
          </div>

          {detailLoading ? (
            <LoadingState variant="panel" className={RV_EMPTY_CLASS} label="正在读取文件差异…" />
          ) : detailError ? (
            <p className={RV_NOTICE_CLASS}><Info size={14} aria-hidden="true" />{detailError}</p>
          ) : detail?.reason ? (
            <p className={RV_EMPTY_CLASS} data-review-degraded={detail.reason}>{degradedMessage(detail.reason)}</p>
          ) : detail && detail.before !== undefined && detail.text !== undefined ? (
            <div className={RV_DIFF_CLASS} data-review-diff="verified">
              <PreviewCode snapshot={{ path: detail.path, before: detail.before, text: detail.text }}
                diff name={fileInfo(detail.path).name} language={fileInfo(detail.path).language} wrap={false} />
            </div>
          ) : (
            <p className={RV_EMPTY_CLASS}>暂无可显示的文本差异。</p>
          )}
        </section>
      </div>
    )}
  </>;
}
