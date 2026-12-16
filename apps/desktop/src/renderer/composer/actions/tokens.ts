/** 补全仅替换光标所在行的提及，不改动其他正文或后续词语。 */
export interface FileCompletion {
  /** 原始 @ 的位置。 */ from: number;
  /** 替换结束（可能包含光标紧邻的闭合引号）。 */ to: number;
  /** 发送给宿主的相对路径筛选。 */ query: string;
  /** 用户已输入原生带引号的文件引用。 */ quoted: boolean;
}

/** 文本选区不自动补全；邮箱及已闭合的带引号引用不是新的提及。 */
export function fileCompletion(text: string, start: number, end: number): FileCompletion | undefined {
  if (start !== end || start < 1 || text.trimStart().startsWith('/')) return;
  const line = text.lastIndexOf('\n', start - 1) + 1;
  const beforeCaret = text.slice(line, start);
  let from = -1;
  let inQuotes = false;
  let quoted = false;
  for (let i = 0; i < beforeCaret.length; i++) {
    if (inQuotes) {
      if (beforeCaret[i] === '"') { inQuotes = false; from = -1; }
      continue;
    }
    if (beforeCaret[i] !== '@' || (i > 0 && !/[\s([{（【「，；：]/u.test(beforeCaret[i - 1]))) continue;
    from = i;
    quoted = beforeCaret[i + 1] === '"';
    if (quoted) { inQuotes = true; i++; }
  }
  if (from < 0) return;
  const query = beforeCaret.slice(from + (quoted ? 2 : 1));
  if (query.includes('"')) return;
  return { from: line + from, to: quoted && text[start] === '"' ? start + 1 : start, query, quoted };
}

interface Replacement {
  /** 补全后的完整正文。 */ text: string;
  /** 回到编辑器时的折叠光标。 */ caret: number;
}

/** 使用原生文件引用的引号书写，保留光标附近已有的分隔字符。 */
export function insertFile(text: string, token: FileCompletion, path: string): Replacement {
  const mention = token.quoted || /\s/u.test(path) ? `@"${path}"` : `@${path}`;
  const suffix = text.slice(token.to);
  const separator = suffix ? '' : ' ';
  return { text: text.slice(0, token.from) + mention + separator + suffix, caret: token.from + mention.length + separator.length };
}
