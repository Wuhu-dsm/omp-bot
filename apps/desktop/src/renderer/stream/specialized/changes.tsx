import { ChevronRight } from 'lucide-react';
import type { ToolChanges, ToolChangeFile } from '@omp-bot/protocol';
import type { OpenReview } from '../../review/open';
import type { Snapshot, Tool } from '../../model';
import { useWorkbench } from '../../store';
import { fileInfo } from '../../components/markdown/syntax';
import { FileMark } from '../file-mark';
import { openFilePreview } from '../preview-origin';
import { snapshotDiff } from '../tool-data';

const fileStates: Record<ToolChangeFile['state'], string> = {
  created: '新增', updated: '修改', moved: '移动', deleted: '删除', failed: '失败', unverified: '未核验', proposed: '待应用',
};

/** 文件身份通过原值定位；行内标签移除可伪装成其他文件身份的控制字符。 */
export function label(value: string) {
  return value.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim();
}

/** 将同次操作的文件结果关联到确实留存且可比较的版本。 */
export function verifiedSnapshot(tool: Tool, file: ToolChangeFile) {
  if (tool.status !== 'success' || file.snapshot === undefined) return;
  const snapshot = tool.snapshots ? tool.snapshots[file.snapshot] : file.snapshot === 0 ? tool.snapshot : undefined;
  if (snapshot?.path === file.path && snapshot.before !== undefined && !snapshot.failed) return snapshot;
}

/** 只有实际留存的同一文件版本才能进入审阅；缺项不计算为零行。 */
export function changeTotals(tool: Tool, result: ToolChanges) {
  let added = 0, removed = 0, checked = 0, failed = 0, redacted = false;
  for (const entry of result.files) {
    if (entry.state === 'failed') failed++;
    const snapshot = verifiedSnapshot(tool, entry);
    if (!snapshot) continue;
    checked++;
    if (entry.redacted) {
      redacted = true;
      continue;
    }
    const diff = snapshotDiff(snapshot);
    added += diff.added;
    removed += diff.removed;
  }
  return { checked, failed, added, removed, redacted, complete: !redacted && checked > 0 && checked === result.total };
}

interface ReviewProps {
  /** 工作区审阅入口；只读嵌套时间线可能不提供。 */
  review: OpenReview;
  /** 本次已留存的工具调用。 */
  id: string;
  /** 有快照的具体文件；省略时由审阅入口选择此调用中的文件。 */
  path?: string;
}

/** 打开现有审阅面板，由工作区恢复关闭后的焦点。 */
export function ReviewButton({ review, id, path }: ReviewProps) {
  return <button type="button" className="specialized-review" data-tool-review=""
    aria-label={path ? `审阅 ${label(path)}` : '审阅本次改动'}
    onClick={event => review(event.currentTarget, id, path)}>审阅<ChevronRight size={13} aria-hidden="true" /></button>;
}

/** 文件的原有差异按钮，无法确认行数时仍可读脱敏版本。 */
export function ChangeDiff({ chatId, snapshot, redacted }: {
  /** 预览所属会话。 */ chatId: string;
  /** 已保留的确切版本。 */ snapshot: Snapshot;
  /** 秘密内容被缩减，不声称真实差异行数。 */ redacted?: boolean;
}) {
  const current = useWorkbench(s => s.preview?.chatId === chatId && s.preview.snapshot === snapshot && !!s.preview.diff);
  const path = label(snapshot.path);
  const diff = redacted ? undefined : snapshotDiff(snapshot);
  return <button type="button" className="tool-changes" aria-current={current || undefined}
    aria-label={diff ? `查看 ${path} 的差异，新增 ${diff.added} 行，删除 ${diff.removed} 行` : `查看 ${path} 的脱敏差异`}
    onClick={event => openFilePreview({ chatId, snapshot, diff: true }, event.currentTarget)}>
    {diff ? <><span className="tool-add">+{diff.added}</span><span className="tool-remove">-{diff.removed}</span></> : '脱敏差异'}
  </button>;
}

interface DetailProps {
  /** 工具所属的审阅会话。 */
  chatId: string;
  /** 单次调用及已保存的快照。 */
  tool: Tool;
  /** 已核验及未核验的逐文件记录。 */
  result: ToolChanges;
  /** 工作区有权使用的审阅入口。 */
  review?: OpenReview;
}

/** 每个文件保留原版本、差异预览和可选的审阅入口。 */
export function ChangedFiles({ chatId, tool, result, review }: DetailProps) {
  return <>
    {result.files.length > 0 && <ul className="specialized-list" aria-label="逐文件结果">
      {result.files.map((entry, index) => {
        const snapshot = verifiedSnapshot(tool, entry);
        const path = label(entry.path);
        const from = entry.sourcePath && label(entry.sourcePath);
        const name = <><FileMark language={fileInfo(entry.path).language} /><bdi>{from ? `${from} → ${path}` : path}</bdi></>;
        return <li key={index} className="specialized-file" data-file-state={entry.state}>
          {snapshot ? <button type="button" className="tool-file tool-mutation specialized-file-target" title={path}
            aria-label={`查看 ${path} 的本次版本`}
            onClick={event => openFilePreview({ chatId, snapshot, diff: false }, event.currentTarget)}>{name}</button>
            : <span className="specialized-file-target" title={path}>{name}</span>}
          <span className="specialized-file-state">{fileStates[entry.state]}</span>
          {snapshot && result.total > 1 && <ChangeDiff chatId={chatId} snapshot={snapshot} redacted={entry.redacted} />}
          {snapshot && review && <ReviewButton review={review} id={tool.id} path={entry.path} />}
        </li>;
      })}
    </ul>}
    {result.total > result.files.length && <p className="specialized-note">仅列出前 {result.files.length} 项文件结果</p>}
  </>;
}
