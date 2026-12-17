/** 审阅抽屉的快照差异视图：供「本轮改动」与「会话快照」两种只读模式复用。 */
import { useLayoutEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, Info } from 'lucide-react';
import { fileInfo } from '../components/markdown/syntax';
import { FileMark } from '../stream/file-mark';
import { PreviewCode } from '../stream/preview-code';
import type { ReviewCounts, ReviewFile, ReviewVersion, SessionReview } from './review-data';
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
  return <span className="rv-counts" data-review-counts={segment ? 'version' : 'total'}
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
    return <p className="rv-empty">{data.unlocated
      ? '会话记录未保留可核对的目标文件和快照。' : emptyMessage}</p>;
  }

  const { snapshot, counts } = version;
  const { name, language } = fileInfo(file.path);
  return <div className="rv-body">
    <nav className="rv-files" aria-label={scopeTitle}>
      <h3>{scopeTitle}</h3>
      <ul ref={list}>
        {files.map(entry => {
          const item = fileInfo(entry.path);
          return <li key={entry.key}>
            <button type="button" ref={entry.key === file.key ? selected : undefined}
              data-review-file={entry.path} aria-current={entry.key === file.key ? 'true' : undefined}
              title={entry.path} onClick={() => selectFile(entry.key)}>
              <FileMark language={item.language} />
              <span className="rv-file-path"><strong>{item.name}</strong><small dir="ltr">{item.directory}</small></span>
              {entry.counts
                ? <ReviewCountsView values={entry.counts} segment />
                : <small>{reviewDegradedLabel(entry)}</small>}
            </button>
          </li>;
        })}
      </ul>
    </nav>
    <section className="rv-detail" aria-label="历史文件差异">
      <div className="rv-file-head">
        <span className="rv-selected-path" title={file.path}>{name}</span>
        <div className="rv-file-step" role="group" aria-label="跨文件导航">
          <button type="button" className="rv-icon" aria-label="上一个文件" title="上一个文件" data-review-prev-file=""
            aria-disabled={!index || undefined} onClick={() => { if (index) selectFile(files[index - 1].key); }}>
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <span aria-label={`第 ${index + 1} 个文件，共 ${files.length} 个`}>{index + 1}/{files.length}</span>
          <button type="button" className="rv-icon" aria-label="下一个文件" title="下一个文件" data-review-next-file=""
            aria-disabled={index + 1 >= files.length || undefined} onClick={() => {
              if (index + 1 < files.length) selectFile(files[index + 1].key);
            }}>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      {file.versions.length >= 2 && <div className="rv-versions" role="group" aria-label="历史快照段">
        {file.versions.map((item, idx) => <button type="button" key={item.id} data-review-version={idx + 1}
          aria-pressed={version.id === item.id} title={item.counts ? undefined : '这段没有完整的前后快照'}
          onClick={() => selectVersion(item.id)}>第 {idx + 1} 段{!item.counts && ' · 无基线'}</button>)}
      </div>}

      {version.gap && <p className="rv-notice" data-review-version-gap={version.gap}>
        <Info size={14} aria-hidden="true" />{gaps[version.gap]}</p>}

      {snapshot ? <>
        {counts ? <div className="rv-evidence">
          <span>{version.operations === 1 ? '本次写入快照' : `连续 ${version.operations} 次写入的首尾快照`}</span>
          <ReviewCountsView values={counts} segment />
          {!counts.added && !counts.removed && <small>首尾无文本差异</small>}
        </div> : <p className="rv-notice" data-review-no-baseline="">
          <Info size={14} aria-hidden="true" />
          {file.redacted
            ? '文件内容包含敏感信息，已执行脱敏处理，不统计原始增删行数。'
            : '未留存改动前的版本，仅显示操作后的快照。'}
        </p>}
        <div className="rv-diff" data-review-diff={counts ? 'verified' : 'after'}>
          <PreviewCode snapshot={snapshot} diff={Boolean(counts)} name={name} language={language} wrap={false} />
        </div>
      </> : <p className="rv-empty" data-review-no-baseline="">{reviewDegradedNotice(file)}</p>}
    </section>
  </div>;
}
