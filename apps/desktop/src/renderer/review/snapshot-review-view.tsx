/** 审阅抽屉的快照差异视图：供「本轮改动」与「会话快照」两种只读模式复用。 */
import { useLayoutEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, Info } from 'lucide-react';
import { fileInfo } from '../components/markdown/syntax';
import { FileMark } from '../stream/file-mark';
import { PreviewCode } from '../stream/preview-code';
import type { ReviewCounts, ReviewFile, ReviewVersion, SessionReview } from './review-data';
import {
  RV_BODY_CLASS, RV_COUNTS_CLASS, RV_DETAIL_CLASS, RV_DIFF_CLASS, RV_EMPTY_CLASS,
  RV_EVIDENCE_CLASS, RV_FILES_CLASS, RV_FILES_HEADING_CLASS, RV_FILES_LIST_CLASS,
  RV_FILE_BTN_CLASS, RV_FILE_DIR_CLASS, RV_FILE_HEAD_CLASS, RV_FILE_PATH_CLASS,
  RV_FILE_STEP_CLASS, RV_ICON_BTN_CLASS, RV_NOTICE_CLASS, RV_SELECTED_PATH_CLASS,
  RV_SMALL_CLASS, RV_VERSIONS_CLASS, RV_VERSION_BTN_CLASS,
} from './styles';
import { reviewDegradedLabel, reviewDegradedNotice } from './turn-diff-adapter';

const gaps = {
  missing: '中间缺少完整的文件快照，不能合并这些差异。',
  different: '本段起始内容与上一段结束内容不同，段间变化不计入增删。',
  overlap: '记录不足以确认两段的写入先后，分别展示各自的差异。',
} as const;

/** 增删行数紧凑展示组件。 */
export function ReviewCountsView({ values, segment }: {
  /** 只展示已核验的增删行。 */ values: ReviewCounts;
  /** 标注当前文件段，而非总计。 */ segment?: boolean;
}) {
  return <span className={RV_COUNTS_CLASS} data-review-counts={segment ? 'version' : 'total'}
    data-added={values.added} data-removed={values.removed}
    aria-label={`新增 ${values.added} 行，删除 ${values.removed} 行`}>
    <span aria-hidden="true">+{values.added}</span>
    <span aria-hidden="true">−{values.removed}</span>
  </span>;
}

interface SnapshotReviewProps {
  /** 当前展示的快照汇总（单轮或全会话）。 */ data: SessionReview;
  /** 模式标题前缀（本轮改动 / 会话文件）。 */ scopeTitle: string;
  /** 空态说明。 */ emptyMessage: string;
  /** 当前选中的文件。 */ file?: ReviewFile;
  /** 当前文件序号。 */ index: number;
  /** 当前选中的版本段。 */ version?: ReviewVersion;
  /** 按完整路径身份切换文件。 */ selectFile(key: string): void;
  /** 按版本标识切换历史段。 */ selectVersion(id: string): void;
}

/** 渲染单轮改动或会话快照的左栏文件表与右侧差异正文。 */
export function SnapshotReviewView({
  data, scopeTitle, emptyMessage, file, index, version, selectFile, selectVersion,
}: SnapshotReviewProps) {
  const { files } = data;
  const selected = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);

  useLayoutEffect(() => {
    const item = selected.current;
    const view = list.current;
    if (!item || !view) return;
    const row = item.getBoundingClientRect();
    const viewport = view.getBoundingClientRect();
    if (row.top < viewport.top) view.scrollTop += row.top - viewport.top;
    else if (row.bottom > viewport.bottom) view.scrollTop += row.bottom - viewport.bottom;
  }, [file?.key]);

  if (!file || !version) {
    return <p className={RV_EMPTY_CLASS}>{data.unlocated
      ? '会话记录未保留可核对的目标文件和快照。' : emptyMessage}</p>;
  }

  const { snapshot, counts } = version;
  const { name, language } = fileInfo(file.path);
  return <div className={RV_BODY_CLASS}>
    <nav className={RV_FILES_CLASS} aria-label={scopeTitle}>
      <h3 className={RV_FILES_HEADING_CLASS}>{scopeTitle}</h3>
      <ul ref={list} className={RV_FILES_LIST_CLASS}>
        {files.map(entry => {
          const item = fileInfo(entry.path);
          return <li key={entry.key}>
            <button type="button" className={RV_FILE_BTN_CLASS} ref={entry.key === file.key ? selected : undefined}
              data-review-file={entry.path} aria-current={entry.key === file.key ? 'true' : undefined}
              title={entry.path} onClick={() => selectFile(entry.key)}>
              <FileMark language={item.language} />
              <span className={RV_FILE_PATH_CLASS}>
                <strong>{item.name}</strong>
                <small className={RV_FILE_DIR_CLASS} dir="ltr">{item.directory}</small>
              </span>
              {entry.counts
                ? <ReviewCountsView values={entry.counts} segment />
                : <small className={RV_SMALL_CLASS}>{reviewDegradedLabel(entry)}</small>}
            </button>
          </li>;
        })}
      </ul>
    </nav>
    <section className={RV_DETAIL_CLASS} aria-label="历史文件差异">
      <div className={RV_FILE_HEAD_CLASS}>
        <span className={RV_SELECTED_PATH_CLASS} title={file.path}>{name}</span>
        <div className={RV_FILE_STEP_CLASS} role="group" aria-label="跨文件导航">
          <button type="button" className={RV_ICON_BTN_CLASS} aria-label="上一个文件" title="上一个文件" data-review-prev-file=""
            aria-disabled={!index || undefined} onClick={() => { if (index) selectFile(files[index - 1].key); }}>
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <span aria-label={`第 ${index + 1} 个文件，共 ${files.length} 个`}>{index + 1}/{files.length}</span>
          <button type="button" className={RV_ICON_BTN_CLASS} aria-label="下一个文件" title="下一个文件" data-review-next-file=""
            aria-disabled={index + 1 >= files.length || undefined} onClick={() => {
              if (index + 1 < files.length) selectFile(files[index + 1].key);
            }}>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      {file.versions.length >= 2 && <div className={RV_VERSIONS_CLASS} role="group" aria-label="历史快照段">
        {file.versions.map((item, idx) => <button type="button" className={RV_VERSION_BTN_CLASS} key={item.id} data-review-version={idx + 1}
          aria-pressed={version.id === item.id} title={item.counts ? undefined : '这段没有完整的前后快照'}
          onClick={() => selectVersion(item.id)}>第 {idx + 1} 段{!item.counts && ' · 无基线'}</button>)}
      </div>}

      {version.gap && <p className={RV_NOTICE_CLASS} data-review-version-gap={version.gap}>
        <Info size={14} aria-hidden="true" />{gaps[version.gap]}</p>}

      {snapshot ? <>
        {counts ? <div className={RV_EVIDENCE_CLASS}>
          <span>{version.operations === 1 ? '本次写入快照' : `连续 ${version.operations} 次写入的首尾快照`}</span>
          <ReviewCountsView values={counts} segment />
          {!counts.added && !counts.removed && <small className={RV_SMALL_CLASS}>首尾无文本差异</small>}
        </div> : <p className={RV_NOTICE_CLASS} data-review-no-baseline="">
          <Info size={14} aria-hidden="true" />
          {file.redacted
            ? '文件内容包含敏感信息，已执行脱敏处理，不统计原始增删行数。'
            : '未留存改动前的版本，仅显示操作后的快照。'}
        </p>}
        <div className={RV_DIFF_CLASS} data-review-diff={counts ? 'verified' : 'after'}>
          <PreviewCode snapshot={snapshot} diff={Boolean(counts)} name={name} language={language} wrap={false} />
        </div>
      </> : <p className={RV_EMPTY_CLASS} data-review-no-baseline="">{reviewDegradedNotice(file)}</p>}
    </section>
  </div>;
}
