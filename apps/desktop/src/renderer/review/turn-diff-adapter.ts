/** 将单轮 ChangeJournal 摘要适配为统一审阅数据结构，并在缺失时回退到工具快照聚合。 */
import type { TurnDiffFile } from '@omp-bot/protocol';
import type { Turn } from '../model';
import { fileKey, sessionReview, type ReviewCounts, type ReviewFile, type SessionReview } from './review-data';

function toCounts(file: TurnDiffFile): ReviewCounts | undefined {
  if (file.added === undefined || file.removed === undefined) return undefined;
  return { added: file.added, removed: file.removed };
}

/** 优先消费 Worker 推送/持久化的本轮全树改动摘要；无摘要时平滑回退到结构化工具快照。 */
export function turnReview(turn: Turn, cwd: string): SessionReview {
  const summary = turn.turnDiff;
  if (!summary) return sessionReview([turn], cwd);

  let verified = 0;
  const files: ReviewFile[] = summary.files.map((item, index) => {
    const key = fileKey(item.path, cwd);
    const counts = toCounts(item);
    const hasSnapshot = Boolean(item.snapshot);
    if (hasSnapshot) verified++;
    return {
      key,
      path: item.path,
      counts,
      verified: hasSnapshot,
      state: item.state,
      ...(item.redacted && { redacted: true }),
      ...(item.reason && { reason: item.reason }),
      ...(item.tools && { tools: item.tools }),
      versions: [{
        id: `${turn.id}:journal:${index}`,
        calls: [`turn:${turn.id}`],
        snapshot: item.snapshot,
        counts,
        operations: 1,
      }],
    };
  });

  return {
    files,
    totals: summary.totals,
    verified,
    partial: Boolean(summary.partial),
    unlocated: 0,
  };
}

/** 将文件缺失计数的退化原因转为简洁简体中文短标签。 */
export function reviewDegradedLabel(file: Pick<ReviewFile, 'verified' | 'redacted' | 'reason'>): string {
  if (file.redacted) return '已脱敏';
  if (file.reason === 'binary') return '二进制文件';
  if (file.reason === 'too_large') return '文件过大';
  if (file.reason === 'unverified') return '待核验';
  return file.verified ? '无基线' : '无快照';
}

/** 返回审阅详情区无正文快照时的简体中文说明。 */
export function reviewDegradedNotice(file: Pick<ReviewFile, 'redacted' | 'reason'>): string {
  if (file.reason === 'binary') return '二进制文件，暂不支持纯文本差异预览。';
  if (file.reason === 'too_large') return '文件超过快照体积上限，仅保留改动统计，不展开全文差异。';
  if (file.reason === 'unverified') return '该文件为二进制或超过日志快照上限，未留存可核对的文本快照。';
  if (file.redacted) return '文件内容包含敏感信息，已执行脱敏处理，不统计原始增删行数。';
  return '这次调用未留存文件快照，无法核验文件内容或增删。';
}
