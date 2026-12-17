/** 本轮底部文件改动汇总卡：聚合本轮全树改动（主代理/后台任务/递归子代理），展开后与右侧改动审阅抽屉联动。 */
import { useId, useState } from 'react';
import { ChevronRight, FileDiff } from 'lucide-react';
import { fileInfo } from '../components/markdown/syntax';
import { useOpenReview } from '../review/open';
import type { ReviewCounts, ReviewFile, SessionReview } from '../review/review-data';
import { reviewDegradedLabel } from '../review/turn-diff-adapter';
import { FileMark } from './file-mark';
import { label } from './specialized/changes';
import type { TurnViewState } from './tool-group';
import {
  TURN_DIFF_ADD_CLASS,
  TURN_DIFF_BODY_CLASS,
  TURN_DIFF_CARD_CLASS,
  TURN_DIFF_CHEVRON_CLASS,
  TURN_DIFF_COUNTS_CLASS,
  TURN_DIFF_DIR_CLASS,
  TURN_DIFF_HEAD_CLASS,
  TURN_DIFF_LIST_CLASS,
  TURN_DIFF_META_CLASS,
  TURN_DIFF_NAME_CLASS,
  TURN_DIFF_REMOVE_CLASS,
  TURN_DIFF_REVIEW_BTN_CLASS,
  TURN_DIFF_ROW_BUTTON_CLASS,
  TURN_DIFF_ROW_CLASS,
  TURN_DIFF_SUMMARY_CLASS,
  TURN_DIFF_TOGGLE_CLASS,
} from './turn-diff.styles';

interface Props {
  /** 所属轮次的稳定标识，供审阅抽屉定位到「本轮改动」视图。 */
  turnId: string;
  /** 当前轮次的文件改动汇总事实。 */
  review: SessionReview;
  /** 本轮视图记忆，跨虚拟列表卸载和切会话保留展开态。 */
  memory: TurnViewState;
}

/** 剥离路径中的控制字符和末尾分隔符，用于左侧省略目录展示。 */
function formatDir(directory: string) {
  return label(directory).replaceAll('\\', '/').replace(/\/+$/, '');
}

/** 取该文件本轮最近一次写入的调用标识，兼容无 openTurn 注入的快照回退测试。 */
function latestCall(file: ReviewFile | undefined) {
  return file?.versions.at(-1)?.calls.at(-1);
}

function DiffCounts({ values }: {
  /** 可核验的增删行数。 */ values: ReviewCounts;
}) {
  return <span className={TURN_DIFF_COUNTS_CLASS} data-turn-diff-counts=""
    data-added={values.added} data-removed={values.removed}
    aria-label={`新增 ${values.added} 行，删除 ${values.removed} 行`}>
    <span className={TURN_DIFF_ADD_CLASS} aria-hidden="true">+{values.added}</span>
    <span className={TURN_DIFF_REMOVE_CLASS} aria-hidden="true">-{values.removed}</span>
  </span>;
}

/** 在本轮最终正文下方提供折叠汇总与逐文件快速跳转。 */
export function TurnDiffCard({ turnId, review, memory }: Props) {
  const openReview = useOpenReview();
  const [open, setOpen] = useState(() => Boolean(memory.diffOpen));
  const listId = useId();
  if (!review.files.length) return null;

  const first = review.files[0];
  const canOpenFile = (file: ReviewFile | undefined) => Boolean(openReview && (openReview.openTurn || latestCall(file)));
  const launch = (source: HTMLElement, file: ReviewFile | undefined) => {
    if (!openReview || !file) return;
    if (openReview.openTurn) openReview.openTurn(source, turnId, file.path);
    else {
      const call = latestCall(file);
      if (call) openReview(source, call, file.path);
    }
  };
  const toggle = () => {
    const next = !open;
    memory.diffOpen = next;
    setOpen(next);
  };

  return <section className={TURN_DIFF_CARD_CLASS} data-turn-diff="" data-open={open ? 'true' : undefined} aria-label="本轮文件改动">
    <div className={TURN_DIFF_HEAD_CLASS}>
      <button type="button" className={TURN_DIFF_TOGGLE_CLASS} data-turn-diff-toggle=""
        aria-expanded={open} aria-controls={listId} onClick={toggle}>
        <span className={TURN_DIFF_SUMMARY_CLASS}>{review.files.length} 个文件已改动</span>
        {review.totals ? <DiffCounts values={review.totals} />
          : <span className={TURN_DIFF_META_CLASS} title="本轮存在脱敏、二进制、超大或缺少基线的改动">待核验</span>}
        <ChevronRight size={14} className={TURN_DIFF_CHEVRON_CLASS} aria-hidden="true" />
      </button>
      {canOpenFile(first) && <button type="button" className={TURN_DIFF_REVIEW_BTN_CLASS} data-turn-diff-review=""
        aria-label="审阅本轮改动" onClick={event => launch(event.currentTarget, first)}>
        <FileDiff size={14} aria-hidden="true" />
        <span>审阅</span>
      </button>}
    </div>
    {open && <div className={TURN_DIFF_BODY_CLASS} id={listId}>
      <ul className={TURN_DIFF_LIST_CLASS} aria-label="本轮改动文件列表">
        {review.files.map(file => {
          const cleanPath = label(file.path);
          const info = fileInfo(file.path);
          const name = label(info.name) || cleanPath;
          const dir = formatDir(info.directory);
          const metaLabel = reviewDegradedLabel(file);
          const detail = file.counts ? `，新增 ${file.counts.added} 行，删除 ${file.counts.removed} 行`
            : `，${metaLabel}`;
          const row = <>
            <FileMark language={info.language} />
            <span className={TURN_DIFF_NAME_CLASS}>{name}</span>
            {dir && <span className={TURN_DIFF_DIR_CLASS} title={cleanPath}><bdi dir="ltr">{dir}</bdi></span>}
            {file.counts ? <DiffCounts values={file.counts} />
              : <span className={TURN_DIFF_META_CLASS}>{metaLabel}</span>}
          </>;
          return <li key={file.key}>
            {canOpenFile(file) ? <button type="button" className={TURN_DIFF_ROW_BUTTON_CLASS} data-turn-diff-file={file.path}
              data-language={info.language || undefined} title={cleanPath} aria-label={`审阅 ${name}${detail}`}
              onClick={event => launch(event.currentTarget, file)}>{row}</button>
              : <div className={TURN_DIFF_ROW_CLASS} data-turn-diff-file={file.path} data-language={info.language || undefined}
                title={cleanPath}>{row}</div>}
          </li>;
        })}
      </ul>
    </div>}
  </section>;
}
