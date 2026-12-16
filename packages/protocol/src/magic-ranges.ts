/** 桌面预览共用的魔法关键词范围；不读取设置或更改发送内容。 */
interface MagicRange {
  /** 原文的 UTF-16 起点（含）。 */
  from: number;
  /** 原文的 UTF-16 终点（不含）。 */
  to: number;
  /** 命中的目录原词。 */
  word: string;
}

const unicodeLetterOrNumber = /[\p{L}\p{N}]/u;
const asciiLetter = (code: number) => (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
const asciiDigit = (code: number) => code >= 48 && code <= 57;

function isCodePointBoundary(text: string, at: number): boolean {
  const code = text.charCodeAt(at);
  return !(code >= 0xdc00 && code <= 0xdfff && text.codePointAt(at - 1)! > 0xffff);
}

function identifier(code: number): boolean {
  return asciiLetter(code) || asciiDigit(code) || code === 95 || code === 45 ||
    (code >= 128 && unicodeLetterOrNumber.test(String.fromCodePoint(code)));
}

function isPathSeparator(code: number): boolean {
  return code === 47 || code === 92;
}

function standsAlone(text: string, from: number, to: number): boolean {
  if (!isCodePointBoundary(text, from) || !isCodePointBoundary(text, to)) return false;
  const previousAt = isCodePointBoundary(text, from - 1) ? from - 1 : from - 2;
  const previous = text.codePointAt(previousAt)!;
  const next = text.codePointAt(to)!;
  return !identifier(previous) && !isPathSeparator(previous) && previous !== 46 &&
    !(previous === 58 && text.charCodeAt(from - 2) === 58) &&
    !identifier(next) && !isPathSeparator(next) && next !== 40 &&
    !(next === 46 && identifier(text.codePointAt(to + 1)!));
}

type Span = readonly [from: number, to: number];

interface Tag {
  /** 左尖括号位置。 */
  from: number;
  /** 本标签结束处。 */
  to: number;
  /** 不区分 ASCII 大小写的标签名。 */
  name: string;
  /** 自闭合标签不参加同名配对。 */
  kind: "open" | "close" | "solo";
  /** 寻找结束标签时接下来会读到的标签。 */
  next: number;
  /** 跳到本标签的第一个反向分支。 */
  child: number;
  /** 同样跳到 next 的另一反向分支。 */
  sibling: number;
  /** 进入本分支前最近的同名结束标签，用于返回时恢复栈。 */
  saved?: Tag;
}

// 围栏先于标签和行内代码，允许原生识别的混合标记串。
function fencedRegions(text: string): Span[] {
  const regions: Span[] = [];
  let opened = -1;
  let marker = "";
  let width = 0;
  for (let from = 0; from < text.length;) {
    const lf = text.indexOf("\n", from);
    const to = lf < 0 ? text.length : lf;
    const next = lf < 0 ? to : to + 1;
    let start = from;
    while (start < from + 3 && text[start] === " ") start++;
    let end = start;
    while (text[end] === "`" || text[end] === "~") end++;
    const run = end - start;
    if (opened >= 0) {
      if (text[start] === marker && run >= width && !text.slice(end, to).trim()) {
        regions.push([opened, next]);
        opened = -1;
      }
    } else if (run >= 3) {
      const extraTick = text[start] === "`" ? text.indexOf("`", end) : -1;
      if (extraTick < 0 || extraTick >= to) {
        opened = from;
        marker = text[start];
        width = run;
      }
    }
    from = next;
  }
  if (opened >= 0) regions.push([opened, text.length]);
  return regions;
}

function tickPairs(text: string, fences: readonly Span[]): Map<number, number> {
  const previous = new Map<number, number>();
  const pairs = new Map<number, number>();
  let fence = 0;
  for (let at = text.indexOf("`"); at >= 0;) {
    while (fences[fence]?.[1] <= at) fence++;
    if (fences[fence]?.[0] <= at) {
      at = text.indexOf("`", fences[fence][1]);
      continue;
    }
    let to = at + 1;
    while (text[to] === "`") to++;
    const width = to - at;
    const opener = previous.get(width);
    if (opener !== undefined) pairs.set(opener, to);
    previous.set(width, at);
    at = text.indexOf("`", to);
  }
  return pairs;
}

// 从右往左记录三种引号状态下的终点。合法标签可能覆盖另一标签的
// 起点，故配对沿真正的后继走，而不是把所有标签放进一个线性栈。
function tagRegions(text: string, first: number, fences: readonly Span[]): Map<number, number> {
  const tags: Tag[] = [];
  const ends = [0, 0, 0];
  const successors = [-1, -1, -1];
  let root = -1;
  let fence = fences.length - 1;
  for (let at = text.length - 1; at >= first; at--) {
    const char = text[at];
    if (char === "'" || char === '"') {
      const slot = char === "'" ? 1 : 2;
      const end = ends[slot];
      const next = successors[slot];
      ends[slot] = ends[0];
      successors[slot] = successors[0];
      ends[0] = end;
      successors[0] = next;
    } else if (char === ">") {
      ends[0] = at + 1;
      successors[0] = tags.length - 1;
    } else if (char === "<") {
      while (fence >= 0 && fences[fence][0] > at) fence--;
      const to = ends[0];
      const closing = text[at + 1] === "/";
      const nameStart = at + (closing ? 2 : 1);
      if (to && (fence < 0 || at >= fences[fence][1]) && asciiLetter(text.charCodeAt(nameStart))) {
        let end = nameStart + 1;
        for (let code = text.charCodeAt(end); asciiLetter(code) || asciiDigit(code) || code === 45;) {
          code = text.charCodeAt(++end);
        }
        const next = successors[0];
        const owner = tags[next];
        const id = tags.length;
        tags.push({
          from: at, to, name: text.slice(nameStart, end).toLowerCase(),
          kind: closing ? "close" : text[to - 2] === "/" ? "solo" : "open",
          next, child: -1, sibling: owner ? owner.child : root,
        });
        if (owner) owner.child = id;
        else root = id;
      }
      ends[0] = 0;
    }
  }

  // 逐条反向分支维护同名栈，分支汇合时复用已走过的后继；不反复搜索未闭合标签。
  const result = new Map<number, number>();
  const closingTags = new Map<string, Tag>();
  for (let id = root; id >= 0;) {
    const tag = tags[id];
    const close = closingTags.get(tag.name);
    tag.saved = close;
    if (tag.kind === "close") closingTags.set(tag.name, tag);
    if (tag.kind === "open" && close) {
      if (close.saved) closingTags.set(tag.name, close.saved);
      else closingTags.delete(tag.name);
      result.set(tag.from, close.to);
    } else {
      result.set(tag.from, tag.to);
    }

    if (tag.child >= 0) {
      id = tag.child;
      continue;
    }
    while (id >= 0) {
      const finished = tags[id];
      if (finished.saved) closingTags.set(finished.name, finished.saved);
      else closingTags.delete(finished.name);
      if (finished.sibling >= 0) {
        id = finished.sibling;
        break;
      }
      id = finished.next;
    }
  }
  return result;
}

// 只在确实有非正文区域时构造等长视图，换行仍可作为原生匹配的边界。
function proseView(text: string): string | null {
  const hasTicks = text.includes("`");
  const firstTag = text.indexOf("<");
  const canFence = hasTicks || text.includes("~~~");
  if (!canFence && firstTag < 0) return null;

  const fences = canFence ? fencedRegions(text) : [];
  const ticks = hasTicks ? tickPairs(text, fences) : undefined;
  const tags = firstTag < 0 ? undefined : tagRegions(text, firstTag, fences);
  const parts: string[] = [];
  let fence = 0;
  let written = 0;
  for (let at = 0; at < text.length;) {
    while (fences[fence]?.[1] <= at) fence++;
    let to = at;
    if (fences[fence]?.[0] <= at) {
      to = fences[fence][1];
    } else if (text[at] === "`") {
      const close = ticks?.get(at);
      if (close === undefined) {
        do { at++; } while (text[at] === "`");
        continue;
      }
      to = close;
    } else if (text[at] === "<") {
      if (text.startsWith("<!--", at)) {
        const close = text.indexOf("-->", at + 4);
        to = close < 0 ? text.length : close + 3;
      } else {
        to = tags?.get(at) ?? at;
      }
    }
    if (to === at) {
      at++;
      continue;
    }

    if (written < at) parts.push(text.slice(written, at));
    let line = at;
    for (; at < to; at++) {
      if (text[at] === "\n") {
        parts.push(" ".repeat(at - line) + "\n");
        line = at + 1;
      }
    }
    if (line < to) parts.push(" ".repeat(to - line));
    written = to;
  }
  if (!written) return null;
  if (written < text.length) parts.push(text.slice(written));
  return parts.join("");
}

/** 在原文中定位与原生规则一致的独立魔法关键词，按起点排序。 */
export function magicKeywordRanges(text: string, words: readonly string[]): MagicRange[] {
  const ranges: MagicRange[] = [];
  let prose: string | null | undefined;
  for (const word of words) {
    const original = text.indexOf(word);
    if (original < 0) continue;
    if (prose === undefined) prose = proseView(text);
    const view = prose ?? text;
    let from = prose === null ? original : prose.indexOf(word);
    while (from >= 0) {
      const to = from + word.length;
      const matched = standsAlone(view, from, to);
      if (matched) ranges.push({ from, to, word });
      const next = matched && to > from ? to : from + 1;
      from = next <= view.length ? view.indexOf(word, next) : -1;
    }
  }
  if (ranges.length > 1) ranges.sort((a, b) => a.from - b.from);
  return ranges;
}
