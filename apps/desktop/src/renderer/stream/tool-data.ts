import { diffLines, type Change } from 'diff';
import type { Snapshot, Tool } from '../model';

const labels = {
  read: ['正在读取', '已读取', '读取失败'],
  write: ['正在写入', '已写入', '写入失败'],
  edit: ['正在编辑', '已编辑', '编辑失败'],
  bash: ['正在运行', '已运行', '运行失败'],
  eval: ['正在执行', '已执行', '执行失败'],
} as const;

/** 从实际工具入参读取简短文本，不把缺失字段转换为空路径或伪输出。 */
export function arg(tool: Tool, ...keys: string[]) {
  for (const key of keys) {
    const value = tool.args[key];
    if (typeof value === 'string' && value) return value;
  }
  return '';
}

/** 文件和命令使用同一组中文动作，保留未知工具的真实名称。 */
export function toolInfo(tool: Tool) {
  const name = tool.name.toLowerCase();
  const state = tool.status === 'success' && tool.exitCode !== undefined && tool.exitCode !== 0 ? 'error' : tool.status;
  const index = state === 'running' ? 0 : state === 'success' ? 1 : 2;
  const verb = Object.hasOwn(labels, name) ? labels[name as keyof typeof labels][index]
    : ['正在执行', '已执行', '执行失败'][index];
  const path = tool.snapshot?.path ?? arg(tool, 'path', 'file_path', 'filePath');
  const input = name === 'bash' ? arg(tool, 'command') : name === 'eval' ? arg(tool, 'code') : '';
  const detail = name === 'read' || name === 'write' || name === 'edit' ? path
    : arg(tool, 'summary', 'title', 'description') || input.split('\n', 1)[0];
  return { name, state, verb, path, input, detail: detail || tool.name };
}

/** 文件行、悬停说明和右侧预览共用同一份读取原因，不从文件名或当前磁盘反推。 */
export function readRangeHint(issue: Snapshot['rangeIssue']) {
  if (!issue) return;
  if (issue === 'summary') return { label: '仅摘要', detail: '本次只返回了摘要，无法定位原文行号。' };
  if (issue === 'unverified') return { label: '行号未核实', detail: '未能核对原文，无法定位行号。' };
  return { label: '超出快照上限', detail: `文件超过 ${issue.limitBytes / 1024} KiB，未保存全文，无法定位行号。` };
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
