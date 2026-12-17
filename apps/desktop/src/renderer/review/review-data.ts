/** 从可见会话分支聚合只读快照，从不查询工作区现状。 */
import type { Block, Snapshot, Tool, Turn } from '../model';
import { arg, snapshotDiff } from '../stream/tool-data';

export interface ReviewCounts {
  /** 可核验的新增行数。 */ added: number;
  /** 可核验的删除行数。 */ removed: number;
}

export interface ReviewVersion {
  /** 合并前包含的实际调用，用于从工具卡返回该版本段。 */ calls: readonly string[];
  /** 同一文件内首条调用的稳定位置。 */ id: string;
  /** 连续快照的首尾，或只记录了操作后的内容。 */ snapshot?: Snapshot;
  /** 只有同时留存前后版本才计算。 */ counts?: ReviewCounts;
  /** 该段覆盖的成功工具调用数。 */ operations: number;
  /** 与上一段不能合并的已知原因。 */ gap?: 'missing' | 'different' | 'overlap';
}

export interface ReviewFile {
  /** 完整路径身份；不以文件短名去重。 */ key: string;
  /** 原始记录路径，优先用实际快照。 */ path: string;
  /** 各段按工具完成顺序排列。 */ versions: ReviewVersion[];
  /** 合计独立可核验段，不包含段与段之间的差异。 */ counts?: ReviewCounts;
  /** 至少一次实际操作的文件快照已留存。 */ verified: boolean;
  /** 可选净变动状态（来自 OMP 原生 ChangeJournal）。 */ state?: 'created' | 'updated' | 'deleted' | 'unverified';
  /** 内容经过脱敏处理，不宣称未脱敏前的真实行数。 */ redacted?: true;
  /** 缺失完整纯文本快照时的明确退化原因。 */ reason?: 'binary' | 'too_large' | 'unverified';
  /** 参与修改该文件的工具类别。 */ tools?: string[];
}

export interface SessionReview {
  /** 已知文件目标，包含无法取得快照的调用。 */ files: ReviewFile[];
  /** 会话中各连续快照段的可核验增删合计。 */ totals?: ReviewCounts;
  /** 留存了实际文件快照的文件数。 */ verified: number;
  /** 合计不代表整体首尾净差异。 */ partial: boolean;
  /** 无法定位目标文件的成功写调用数。 */ unlocated: number;
}

interface Segment {
  /** 此段所属的所有真实操作。 */ calls: string[];
  /** 同一文件内首条调用的稳定位置。 */ id: string;
  /** 首个操作的快照，可能缺失。 */ first?: Snapshot;
  /** 最后一次操作的快照，可能缺失。 */ last?: Snapshot;
  /** 最后一次操作的结束时间。 */ ended?: number;
  /** 当时累计无法定位文件的写操作数。 */ unknown: number;
  /** 该段已核验或独立保留的调用数。 */ operations: number;
  /** 与上一段不能合并的已知原因。 */ gap?: ReviewVersion['gap'];
}

interface FileHistory {
  /** 原始路径，优先保留首次有快照的路径。 */ path: string;
  /** 已知记录按时间拆成可核验的段。 */ segments: Segment[];
  /** 至少一次实际操作的文件快照已留存。 */ verified: boolean;
}

const turnWrites = new WeakMap<Block[], Tool[]>();
const ranges = new WeakMap<Snapshot, WeakMap<Snapshot, Snapshot>>();

function writes(blocks: Block[]) {
  const existing = turnWrites.get(blocks);
  if (existing) return existing;
  const ready: Tool[] = [];
  for (const block of blocks) {
    if (block.kind !== 'tool') continue;
    const tool = block.tool;
    const name = tool.name.toLowerCase();
    if ((name === 'write' || name === 'edit' || name === 'apply_patch') && tool.status === 'success' && !tool.snapshot?.failed &&
        (tool.exitCode === undefined || tool.exitCode === 0)) ready.push(tool);
  }
  // 对话保留开始顺序；审阅按实际完成顺序串联版本。
  ready.sort((a, b) => a.completion !== undefined && b.completion !== undefined
    ? a.completion - b.completion : (a.ended ?? a.started) - (b.ended ?? b.started));
  turnWrites.set(blocks, ready);
  return ready;
}

/** 规范化路径身份用于跨调用去重与定位，Windows 大小写不敏感。 */
export function fileKey(path: string, cwd: string) {
  const windows = /^(?:[a-z]:[/\\]|\\\\|\/\/)/i;
  const local = windows.test(path) || windows.test(cwd);
  let key = local ? path.replaceAll('\\', '/') : path;
  if (cwd && !/^(?:\/|[a-z]:|~)/i.test(key)) {
    key = `${cwd.replace(/[/\\]+$/, '')}/${key.replace(/^(?:\.\/)+/, '')}`;
    if (local) key = key.replaceAll('\\', '/');
  }
  return local ? key.toLowerCase() : key;
}

/** 按已有操作找快照段；路径只用于批内消歧，不读磁盘也不跳到同名文件的其他版本。 */
export function reviewTarget(data: SessionReview, cwd: string, call: string, path?: string) {
  const key = path && fileKey(path, cwd);
  for (const file of data.files) {
    if (key && key !== file.key) continue;
    const version = file.versions.find(entry => entry.calls.includes(call));
    if (version) return { file: file.key, version: version.id };
  }
}

function requestedPath(tool: Tool) {
  const path = arg(tool, 'path', 'file_path', 'filePath');
  // 只有明确的文件入参才可展示为待核验目标；不解析批量补丁和内部地址。
  return /:\/\/|[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(path) ? '' : path;
}

function snapshotRange(first: Snapshot | undefined, last: Snapshot | undefined) {
  if (!first || !last || first === last) return last;
  let byEnd = ranges.get(first);
  if (!byEnd) ranges.set(first, byEnd = new WeakMap());
  let range = byEnd.get(last);
  if (!range) byEnd.set(last, range = { path: first.path, before: first.before, text: last.text });
  return range;
}

function addCounts(a: ReviewCounts | undefined, b: ReviewCounts | undefined) {
  if (!b) return a;
  if (!a) return b;
  return { added: a.added + b.added, removed: a.removed + b.removed };
}

/** 汇总当前分支的实际文件版本，缺证据的写操作不贡献增删行。 */
export function sessionReview(turns: readonly Turn[] | undefined, cwd: string): SessionReview {
  const histories = new Map<string, FileHistory>();
  let unlocated = 0;

  function observe(path: string, snapshot: Snapshot | undefined, tool: Tool, id: string) {
    const key = fileKey(path, cwd);
    let entry = histories.get(key);
    if (!entry) histories.set(key, entry = { path, segments: [], verified: Boolean(snapshot) });
    if (snapshot && !entry.verified) {
      entry.path = snapshot.path;
      entry.verified = true;
    }
    const previous = entry.segments.at(-1);
    let gap: ReviewVersion['gap'];
    if (previous) {
      if (previous.unknown !== unlocated || previous.last?.before === undefined || snapshot?.before === undefined) gap = 'missing';
      else if (previous.ended === undefined || previous.ended > tool.started) gap = 'overlap';
      else if (previous.last.text !== snapshot.before) gap = 'different';
      else {
        previous.last = snapshot;
        previous.ended = tool.ended;
        previous.operations++;
        previous.calls.push(tool.id);
        return;
      }
    }
    entry.segments.push({ id, calls: [tool.id], first: snapshot, last: snapshot, ended: tool.ended,
      unknown: unlocated, operations: 1, gap });
  }

  for (const turn of turns ?? []) {
    for (const tool of writes(turn.blocks)) {
      const id = `${turn.id}:${tool.id}`;
      if (tool.snapshots?.length) {
        for (const [index, snapshot] of tool.snapshots.entries()) {
          if (!snapshot.failed && snapshot.path) observe(snapshot.path, snapshot, tool, `${id}:${index}`);
        }
      } else if (tool.snapshot?.path) observe(tool.snapshot.path, tool.snapshot, tool, id);
      else {
        const path = requestedPath(tool);
        if (path) observe(path, undefined, tool, id);
        else unlocated++;
      }
    }
  }

  const files: ReviewFile[] = [];
  let totals: ReviewCounts | undefined;
  let verified = 0;
  let partial = unlocated > 0;
  for (const [key, { path, segments, verified: confirmed }] of histories) {
    let counts: ReviewCounts | undefined;
    const versions = segments.map<ReviewVersion>(({ id, calls, first, last, operations, gap }) => {
      const snapshot = snapshotRange(first, last);
      const delta = snapshot?.before !== undefined ? snapshotDiff(snapshot) : undefined;
      const known = delta && { added: delta.added, removed: delta.removed };
      counts = addCounts(counts, known);
      partial ||= !known || Boolean(gap);
      return { id, calls, snapshot, counts: known, operations, gap };
    });
    totals = addCounts(totals, counts);
    if (confirmed) verified++;
    files.push({ key, path, versions, counts, verified: confirmed });
  }
  return { files, totals, verified, partial, unlocated };
}
