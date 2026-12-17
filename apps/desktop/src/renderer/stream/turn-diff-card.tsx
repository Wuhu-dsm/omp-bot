/** 本轮底部文件改动汇总卡：只聚合当前轮已核验快照，展开后与右侧改动审阅抽屉联动。 */
import { useId, useState } from 'react';
import { ChevronRight, FileDiff } from 'lucide-react';
import { fileInfo } from '../components/markdown/syntax';
import { useOpenReview } from '../review/open';
import type { ReviewCounts, ReviewFile, SessionReview } from '../review/review-data';
import { FileMark } from './file-mark';
import { label } from './specialized/changes';
import type { TurnViewState } from './tool-group';
import './turn-diff-card.css';

interface Props {
  /** 当前轮次的文件改动汇总事实。 */
  review: SessionReview;
  /** 本轮视图记忆，跨虚拟列表卸载和切会话保留展开态。 */
  memory: TurnViewState;
}

/** 剥离路径中的控制字符和末尾分隔符，用于左侧省略目录展示。 */
function formatDir(directory: string) {
  return label(directory).replaceAll('\\', '/').replace(/\/+$/, '');
}

/** 取该文件本轮最近一次写入的调用标识，用于在审阅抽屉中精准定位版本段。 */
function latestCall(file: ReviewFile | undefined) {
  return file?.versions.at(-1)?.calls.at(-1);
}

function DiffCounts({ values }: {
  /** 可核验的增删行数。 */ values: ReviewCounts;
}) {
  return <span className="turn-diff-counts" data-turn-diff-counts=""
    data-added={values.added} data-removed={values.removed}
    aria-label={`新增 ${values.added} 行，删除 ${values.removed} 行`}>
    <span className="turn-diff-add" aria-hidden="true">+{values.added}</span>
    <span className="turn-diff-remove" aria-hidden="true">-{values.removed}</span>
  </span>;
}

/** 在本轮最终正文下方提供折叠汇总与逐文件快速跳转。 */
export function TurnDiffCard({ review, memory }: Props) {
  const openReview = useOpenReview();
  const [open, setOpen] = useState(() => Boolean(memory.diffOpen));
  const listId = useId();
  if (!review.files.length) return null;

  const first = review.files[0];
  const firstCall = latestCall(first);
  const toggle = () => {
    const next = !open;
    memory.diffOpen = next;
    setOpen(next);
  };

  return <section className="turn-diff-card" data-turn-diff="" data-open={open ? 'true' : undefined} aria-label="本轮文件改动">
    <div className="turn-diff-head">
      <button type="button" className="turn-diff-toggle" data-turn-diff-toggle=""
        aria-expanded={open} aria-controls={listId} onClick={toggle}>
        <span className="turn-diff-summary">{review.files.length} 个文件已改动</span>
        {review.totals ? <DiffCounts values={review.totals} />
          : <span className="turn-diff-meta" title="本轮写入调用未留存完整的前后快照">待核验</span>}
        <ChevronRight size={14} className="turn-diff-chevron" aria-hidden="true" />
      </button>
      {openReview && firstCall && <button type="button" className="turn-diff-review-btn" data-turn-diff-review=""
        aria-label="审阅本轮改动" onClick={event => openReview(event.currentTarget, firstCall, first.path)}>
        <FileDiff size={14} aria-hidden="true" />
        <span>审阅</span>
      </button>}
    </div>
    {open && <div className="turn-diff-body" id={listId}>
      <ul className="turn-diff-list" aria-label="本轮改动文件列表">
        {review.files.map(file => {
          const cleanPath = label(file.path);
          const info = fileInfo(file.path);
          const name = label(info.name) || cleanPath;
          const dir = formatDir(info.directory);
          const call = latestCall(file);
          const detail = file.counts ? `，新增 ${file.counts.added} 行，删除 ${file.counts.removed} 行`
            : file.verified ? '，无基线' : '，无快照';
          const row = <>
            <FileMark language={info.language} />
            <span className="turn-diff-name">{name}</span>
            {dir && <span className="turn-diff-dir" title={cleanPath}><bdi dir="ltr">{dir}</bdi></span>}
            {file.counts ? <DiffCounts values={file.counts} />
              : <span className="turn-diff-meta">{file.verified ? '无基线' : '无快照'}</span>}
          </>;
          return <li key={file.key}>
            {openReview && call ? <button type="button" className="turn-diff-row" data-turn-diff-file={file.path}
              data-language={info.language || undefined} title={cleanPath} aria-label={`审阅 ${name}${detail}`}
              onClick={event => openReview(event.currentTarget, call, file.path)}>{row}</button>
              : <div className="turn-diff-row" data-turn-diff-file={file.path} data-language={info.language || undefined}
                title={cleanPath}>{row}</div>}
          </li>;
        })}
      </ul>
    </div>}
  </section>;
}
