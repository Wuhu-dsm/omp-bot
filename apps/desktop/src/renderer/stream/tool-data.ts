/** 工具摘要只用脱敏后的短意图，原始执行参数留在单次详情。 */
import { diffLines, type Change } from 'diff';
import type { Snapshot, Tool } from '../model';
import { readTarget } from './read-target';

const labels = {
  read: ['正在读取', '已读取', '读取失败', ''],
  write: ['正在写入', '已写入', '写入失败', ''],
  edit: ['正在编辑', '已编辑', '编辑失败', ''],
  bash: ['正在运行', '', '运行失败', '终端命令'],
  eval: ['正在执行', '已执行', '执行失败', '代码'],
  grep: ['正在搜索', '已搜索', '搜索失败', '内容'],
  find: ['正在查找', '已查找', '查找失败', '文件'],
  ls: ['正在浏览', '已浏览', '浏览失败', '目录'],
  ask: ['正在提问', '已提问', '提问失败', '用户问答'],
  todo: ['正在更新', '已更新', '更新失败', '任务清单'],
  propose: ['正在提交', '已提交', '提交失败', '计划审阅'],
  goal: ['正在更新', '已更新', '更新失败', '目标状态'],
  generate_image: ['正在生成', '已生成', '生成失败', '图片'],
} as const;
const goalOpLabels: Record<string, readonly [string, string, string, string]> = {
  create: ['正在设定', '已设定', '设定失败', '目标'],
  complete: ['正在完成', '已完成', '完成失败', '目标'],
  pause: ['正在暂停', '已暂停', '暂停失败', '目标'],
  resume: ['正在恢复', '已恢复', '恢复失败', '目标'],
  drop: ['正在放弃', '已放弃', '放弃失败', '目标'],
  get: ['正在查看', '已查看', '查看失败', '目标状态'],
};
const fallback = ['正在执行', '已执行', '执行失败', '工具调用'] as const;
const intentKeys = ['i', 'summary', 'title', 'description'];

/** 从实际工具入参读取简短文本，不把缺失字段转换为空路径或伪输出。 */
export function arg(tool: Tool, ...keys: string[]) {
  for (const key of keys) {
    const value = tool.args[key];
    if (typeof value === 'string' && value) return value;
  }
  return '';
}

/** 意图不按语言或字数过滤；地址、控制字符和执行参数不能成为常显标题。 */
export function safeIntent(tool: Tool): string | undefined {
  function eligible(value: string | undefined) {
    const text = value?.trim();
    if (!text || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>\\|`$=;{}]|:\/\/|(?:^|\s)(?:\.{0,2}|~)\/\S/u.test(text)) return;
    for (const key in tool.args) {
      const argument = tool.args[key];
      if (intentKeys.includes(key) || typeof argument !== 'string') continue;
      if (key === 'command' || key === 'code' ? argument.includes(text) : argument.trim() === text) return;
    }
    return text;
  }
  const intent = eligible(tool.intent);
  if (intent) return intent;
  for (const key of intentKeys) {
    const intent = eligible(arg(tool, key));
    if (intent) return intent;
  }
}

/** 同时反映调用结果与整轮是否仍在运行。 */
export type ToolRowStatus = 'running' | 'unfinished' | 'error' | 'done';

export interface ToolInfo {
  /** 规范化的工具名。 */ name: string;
  /** 当次调用状态，不含轮次信息。 */ state: Tool['status'];
  /** 对应状态的中文动作。 */ verb: string;
  /** 当次调用留存的目标路径。 */ path: string;
  /** 当次调用留存的命令或代码，只在详情显示。 */ input: string;
  /** 安全意图或中文工具标题。 */ detail: string;
  /** 当前操作行是否直接展示安全意图。 */ hasIntent: boolean;
}

/** 保留单次调用的真实入参、状态和安全标题，退出码非零也属于失败。 */
export function toolInfo(tool: Tool): ToolInfo {
  const name = tool.name.toLowerCase();
  const invalid = tool.snapshot?.failed || (tool.read ?? tool.snapshot?.read)?.result === 'error'
    || (tool.exitCode !== undefined && tool.exitCode !== 0);
  const state = tool.status === 'success' && invalid ? 'error' : tool.status;
  const index = state === 'running' ? 0 : state === 'success' ? 1 : 2;
  const goalOp = name === 'goal' ? arg(tool, 'op').toLowerCase() : '';
  const words = name === 'goal' && Object.hasOwn(goalOpLabels, goalOp)
    ? goalOpLabels[goalOp]!
    : Object.hasOwn(labels, name) ? labels[name as keyof typeof labels] : fallback;
  const path = name === 'read' ? readTarget(tool) : tool.snapshot?.path ?? arg(tool, 'path', 'file_path', 'filePath');
  const input = name === 'bash' ? arg(tool, 'command') : name === 'eval' ? arg(tool, 'code') : '';
  const intent = name === 'read' || name === 'write' || name === 'edit' ? undefined : safeIntent(tool);
  const goalObjective = name === 'goal' ? arg(tool, 'objective').replace(/\s+/g, ' ').trim() : '';
  const detail = name === 'read' || name === 'write' || name === 'edit' ? path || '文件'
    : goalObjective ? `目标 · ${goalObjective.slice(0, 72)}${goalObjective.length > 72 ? '…' : ''}`
    : intent ?? words[3];
  return { name, state, verb: words[index], path, input, detail, hasIntent: Boolean(intent && !goalObjective) };
}

/** 文件行、悬停说明和右侧预览共用同一份读取原因，不从文件名或当前磁盘反推。 */
export function readRangeHint(issue: Snapshot['rangeIssue'], read?: Snapshot['read']): { /** 本次返回的说明。 */ detail: string } | undefined {
  const truncated = read?.truncated ? '本次返回的内容已截断。' : '';
  if (issue === 'summary' || read?.result === 'structure' || read?.result === 'code') {
    const segments = read?.elidedSpans;
    const lines = read?.elidedLines;
    const omitted = segments !== undefined && lines !== undefined ? `，省略了 ${segments} 段，共 ${lines} 行`
      : segments !== undefined ? `，省略了 ${segments} 段`
      : lines !== undefined ? `，省略了 ${lines} 行` : '';
    return { detail: `本次返回结构概览${omitted}。${truncated}` };
  }
  if (issue === 'unverified') return { detail: `未能核对原文，无法定位行号。${truncated}` };
  if (issue) return { detail: `文件超过 ${issue.limitBytes / 1024} KiB，未保存全文，无法定位行号。${truncated}` };
  if (truncated) return { detail: truncated };
}

/** 活动标题和轮次结算按自然单位显示，工具明细另保留秒级精度。 */
export function durationLabel(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
  if (minutes) return `${minutes} 分 ${String(seconds % 60).padStart(2, '0')} 秒`;
  return seconds ? `${seconds} 秒` : '不足 1 秒';
}

/** 计时始终由事件真实时间戳计算。 */
export function elapsed(start: number, end: number) {
  return `${(Math.max(0, end - start) / 1000).toFixed(1)} 秒`;
}

const diffs = new WeakMap<Snapshot, SnapshotDiff>();
interface SnapshotDiff {
  /** 与行数及预览共用的原始变更分段。 */ changes: Change[];
  /** 新增行数。 */ added: number;
  /** 删除行数。 */ removed: number;
}

/** 计数和预览共用同一份单次差异，不读取磁盘。 */
export function snapshotDiff(snapshot: Snapshot) {
  let result = diffs.get(snapshot);
  if (result) return result;
  const changes = diffLines(snapshot.before ?? '', snapshot.text, { stripTrailingCr: true });
  let added = 0;
  let removed = 0;
  for (const change of changes) {
    if (change.added) added += change.count;
    if (change.removed) removed += change.count;
  }
  result = { changes, added, removed };
  diffs.set(snapshot, result);
  return result;
}
