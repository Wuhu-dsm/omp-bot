/** 阅读终态只描述当次返回，不从扩展名、请求或当前磁盘猜测结果。 */
import type { ReadFacts, ReadResult, ReadSource } from '@omp-bot/protocol';
import type { Tool } from '../model';
import { legacyReadText, readTarget, shortFileTarget, shortReadTarget, withDirectorySlash } from './read-target';
import { readRangeHint, type ToolRowStatus } from './tool-data';

const resourceLabels: Partial<Record<ReadSource, string>> = {
  skill: '技能说明', memory: '记忆', agent: '智能体记录', local: '会话文件', vault: '资料', attachment: '附件',
  rule: '规则', history: '执行历史', session: '会话', cfg: '配置', security: '安全记录', git: '仓库信息',
  omp: '产品文档', help: '帮助', conflict: '冲突记录', proc: '进程信息', ssh: '远程资源',
  issue: '议题', pr: '拉取请求', mr: '合并请求', mcp: '外部资源',
};

type Result = ReadResult | 'running' | 'unfinished';
export interface ReadLabel {
  /** 安全目标前的动作。 */ before: string;
  /** 行内短目标。 */ name: string;
  /** 安全目标后的结果、范围或状态。 */ after: string;
  /** 不用于授权的完整目标身份。 */ target: string;
  /** SDK 提供的逻辑来源。 */ source?: ReadSource;
  /** 有证据的结果或当前执行状态。 */ result: Result;
  /** 使用完整目标的悬停和无障碍说明。 */ description: string;
}

function formatRanges(tool: Tool, read: ReadFacts | undefined): string | undefined {
  if (read) return read.ranges?.length ? read.ranges.map(({ start, end }) => start === end ? `${start}` : `${start}–${end}`).join('、') : undefined;
  const snap = tool.snapshot;
  if (snap?.rangeIssue || snap?.start === undefined) return;
  // 旧快照仅核对首末行，不能据此补出中间范围。
  return snap.end === undefined || snap.end === snap.start ? `${snap.start}` : `${snap.start}、${snap.end}`;
}

function legacyResult(tool: Tool, ranges: string | undefined): ReadResult {
  const snap = tool.snapshot;
  if (snap?.rangeIssue === 'summary') return 'structure';
  if (snap?.image) return 'image';
  if (ranges) return 'lines';
  if (snap?.rangeIssue || (snap && !snap.result)) return 'text';
  return 'unknown';
}

function describe(result: Result, target: string, read: ReadFacts | undefined, ranges: string | undefined,
  member: string | undefined): [string, string] {
  const of = (topic: string, verb = '查看了'): [string, string] => target ? [verb, `的${topic}`] : [`${verb}${topic}`, ''];
  const withTarget = (before: string, after: string, alone: string): [string, string] => target ? [before, after] : [alone, ''];
  switch (result) {
    case 'running': return withTarget('正在读取', '', '正在读取');
    case 'unfinished': return withTarget('读取', '未完成', '读取未完成');
    case 'error': return withTarget('读取', '失败', '读取失败');
    case 'batch': return ['批量读取', read?.targets ? `，共 ${read.targets.length} 个目标` : ''];
    case 'directory': return withTarget('浏览了目录', '', '浏览了目录');
    case 'full': return withTarget('读取了', read?.lines === undefined ? '全文' : `全文（${read.lines} 行）`, '读取了全文');
    case 'lines': return ranges ? of(`第 ${ranges} 行`, '读取了') : of('内容');
    case 'text': return read?.truncated ? of('部分内容', '读取了') : of('内容');
    case 'partial': return of('部分内容', '读取了');
    case 'empty': return withTarget('', '是空文件', '读到一个空文件');
    case 'structure': return of('结构', '浏览了');
    case 'code': return of('代码结构', '浏览了');
    case 'conflicts': {
      const count = read?.conflicts;
      const finding = count === undefined ? '' : count === 0 ? '，未发现冲突' : `，发现 ${count} 处`;
      return of(`合并冲突${finding}`, '检查了');
    }
    case 'page': return of('网页');
    case 'html': return of('网页源码');
    case 'filter': return withTarget('筛选了', member ? `中 ${member} 的数据` : '中的数据', '筛选了数据');
    case 'tables': return of('表清单', '浏览了');
    case 'query': return read?.table ? withTarget('查询了', `中的 ${read.table} 表`, `查询了 ${read.table} 表`) : of('查询结果');
    case 'archive': return member
      ? withTarget('浏览了', `中的目录 ${withDirectorySlash(member)}`, `浏览了目录 ${withDirectorySlash(member)}`)
      : of('目录', '浏览了');
    case 'member': return member ? withTarget('查看了', `中的 ${member}`, `查看了 ${member}`) : of('归档成员');
    case 'document': return of(member ? `成员 ${member} 的提取结果` : '提取结果');
    case 'cells': return of('单元格');
    case 'json': return of('原始 JSON');
    case 'analysis': return of('分析结果');
    case 'image': return member ? withTarget('查看了', `中的图片 ${member}`, `查看了图片 ${member}`) : withTarget('查看了', '', '查看了图片');
    case 'imageInfo': return of('图片信息');
    case 'answer': return of('问答结果', '获取了');
    case 'screenshot': {
      const screenshot = read?.page === undefined ? '截图' : `第 ${read.page} 页截图`;
      return of(member ? `成员 ${member} 的${screenshot}` : screenshot);
    }
    case 'audio': return of('音频信息');
    case 'video': return of('视频信息');
    case 'frame': return read?.frame !== undefined ? of(`第 ${read.frame} 帧`)
      : read?.timestamp ? withTarget('查看了', `在 ${read.timestamp} 处的画面`, `查看了 ${read.timestamp} 处的画面`)
        : of('视频画面');
    case 'metadata': return of('文件信息');
    case 'notice': return withTarget('读取', '时返回了提示', '读取时返回了提示');
    case 'none': return withTarget('读取', '时没有返回内容', '读取时没有返回内容');
    case 'resource': return of(read?.source === 'git' && /^git:\/\/status\/?$/i.test(read.target ?? '') ? '仓库状态'
      : (read && resourceLabels[read.source]) ?? '资源内容');
    case 'unknown': return of('读取结果');
  }
}

function explanation(tool: Tool, result: Result, read: ReadFacts | undefined): string {
  if (result === 'error' || result === 'notice') {
    const text = tool.snapshot?.text || tool.output;
    const first = text.trimStart().split('\n', 1)[0].trim();
    const safe = read ? first : legacyReadText(first);
    const excerpt = safe.length > 180 ? `${safe.slice(0, 180)}…` : safe;
    if (excerpt) return excerpt;
    if (result === 'error') return '未返回错误详情。';
  }
  return readRangeHint(tool.snapshot?.rangeIssue, read)?.detail ?? '';
}

/** 短名只影响可见句子；悬停和可访问名称使用同一句完整的安全说明。 */
export function readLabel(tool: Tool, status: ToolRowStatus, shortName?: string): ReadLabel {
  const read = tool.read ?? tool.snapshot?.read;
  const ranges = status === 'done' ? formatRanges(tool, read) : undefined;
  const result = status === 'done' ? read?.result ?? legacyResult(tool, ranges) : status;
  const directory = result === 'directory';
  const target = result === 'batch' ? '' : readTarget(tool);
  const fullName = directory && target ? withDirectorySlash(target) : target;
  const name = target && shortName ? directory ? withDirectorySlash(shortName) : shortName : shortReadTarget(target, read?.source, directory);
  const member = read?.member ? shortFileTarget(read.member) : undefined;
  const [before, after] = describe(result, name, read, ranges, member);
  const reason = explanation(tool, result, read);
  const fullSuffix = member !== read?.member ? describe(result, fullName, read, ranges, read?.member)[1] : after;
  const sentence = fullName ? `${before && `${before} `}${fullName}${fullSuffix && ` ${fullSuffix}`}` : before + fullSuffix;
  return { before, name, after, target, source: read?.source, result, description: reason ? `${sentence} · ${reason}` : sentence };
}