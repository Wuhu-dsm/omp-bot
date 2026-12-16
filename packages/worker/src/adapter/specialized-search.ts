import type { AstGrepToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/ast-grep';
import type { GlobToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/glob';
import type { GrepToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/grep';
import type { ToolEventPayload } from '@omp-bot/protocol';

type SearchKind = 'grep' | 'glob' | 'ast_grep';
type SearchDetails = GrepToolDetails & GlobToolDetails & Partial<AstGrepToolDetails>;
const MAX_FILES = 20;

/** 专项标签不承载原文；换行及方向控制字符不能改写摘要的视觉顺序。 */
export function safeCaption(value: unknown, sanitize: (s: string) => string): string | undefined {
  if (typeof value !== 'string' || !value) return;
  const text = sanitize(value).replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim();
  return text.length > 512 ? `${text.slice(0, 511)}…` : text || undefined;
}

/** 原始输出含确切行号和片段，摘要仅使用原生路径列表和计数。 */
export function projectSearch(payload: ToolEventPayload, kind: SearchKind, raw: unknown, sanitize: (s: string) => string): boolean {
  const details = raw as SearchDetails | undefined;
  if (details?.error) return true;
  if (!details || (details.matchCount === undefined && details.fileCount === undefined)) return false;
  const counts = details.fileMatches?.length ? new Map(details.fileMatches.map(it => [it.path, it.count])) : undefined;
  const files = (details.files ?? []).slice(0, MAX_FILES).flatMap(path => {
    const caption = safeCaption(path, sanitize);
    return caption ? [{ path: caption, matches: counts?.get(path) }] : [];
  });
  const partial = details.truncated || details.truncation?.truncated || details.timedOut || details.limitReached ||
    details.linesTruncated || details.meta?.truncation || details.missingPaths?.length || details.binaryMatches?.length ||
    details.parseErrorsTotal || details.parseErrors?.length;
  payload.presentation = { kind, scope: safeCaption(details.scopePath, sanitize),
    matches: details.matchCount, fileCount: details.fileCount, files, partial: partial ? true : undefined };
  return false;
}
