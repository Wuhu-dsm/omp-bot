import type { ReactNode } from 'react';
import { ChevronRight, CircleAlert, FileMinus, FilePenLine, FilePlus2, type LucideIcon } from 'lucide-react';
import type { ToolChanges, ToolChangeFile } from '@omp-bot/protocol';
import type { OpenReview } from '../../review/open';
import type { Snapshot, Tool } from '../../model';
import { useWorkbench } from '../../store';
import { fileInfo } from '../../components/markdown/syntax';
import { Tooltip } from '../../components/ui';
import { FileMark } from '../file-mark';
import { openFilePreview } from '../preview-origin';
import { shortReadTarget } from '../read-target';
import { snapshotDiff } from '../tool-data';
import { ToolTarget } from '../tool-target';
import {
  TOOL_FILE_MUTATION_CLASS,
  TOOL_FILE_VERB_CLASS,
  TOOL_LEAD_ICON_CLASS,
  TOOL_PROBLEM_CLASS,
} from '../tool.styles';
import {
  CHANGE_DIFF_BTN_CLASS,
  FLAT_CHANGE_ROW_CLASS,
  SPECIALIZED_FILE_STATE_CLASS,
  SPECIALIZED_NOTE_CLASS,
  SPECIALIZED_REVIEW_BTN_CLASS,
  TOOL_ADD_CLASS,
  TOOL_REMOVE_CLASS,
} from './styles';

const fileStates: Record<ToolChangeFile['state'], string> = {
  created: '新增', updated: '修改', moved: '移动', deleted: '删除', failed: '失败', unverified: '未核验', proposed: '待应用',
};

const changeVerbs: Record<ToolChangeFile['state'], string> = {
  created: '已写入', updated: '已编辑', moved: '已移动', deleted: '已删除', failed: '修改失败', unverified: '已修改', proposed: '待应用',
};

const changeIcons: Record<ToolChangeFile['state'], LucideIcon> = {
  created: FilePlus2, updated: FilePenLine, moved: FilePenLine, deleted: FileMinus,
  failed: FilePenLine, unverified: FilePenLine, proposed: FilePenLine,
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
  return <button type="button" className={SPECIALIZED_REVIEW_BTN_CLASS} data-tool-review=""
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
  return <button type="button" className={CHANGE_DIFF_BTN_CLASS} aria-current={current || undefined}
    aria-label={diff ? `查看 ${path} 的差异，新增 ${diff.added} 行，删除 ${diff.removed} 行` : `查看 ${path} 的脱敏差异`}
    onClick={event => openFilePreview({ chatId, snapshot, diff: true }, event.currentTarget)}>
    {diff ? <><span className={TOOL_ADD_CLASS}>+{diff.added}</span><span className={TOOL_REMOVE_CLASS}>-{diff.removed}</span></> : '脱敏差异'}
  </button>;
}

interface DetailProps {
  /** 工具所属的审阅会话。 */
  chatId: string;
  /** 单次调用及已保存的快照。 */
  tool: Tool;
  /** 已核验及未核验的逐文件记录。 */
  result: ToolChanges;
  /** 同轮短名消歧映射表。 */
  names?: Map<string, string>;
  /** 工作区有权使用的审阅入口。 */
  review?: OpenReview;
  /** 待审批联动徽标，挂在首条文件行尾部。 */
  badge?: ReactNode;
}

/** 独立渲染时对同次多文件改动内的同名路径做最短父级消歧。 */
function localShortNames(files: ToolChangeFile[]) {
  const map = new Map<string, string>();
  const buckets = new Map<string, string[]>();
  for (const entry of files) {
    const short = shortReadTarget(entry.path, undefined, false);
    map.set(entry.path, short);
    const key = short.toLowerCase();
    const list = buckets.get(key);
    if (list) list.push(entry.path);
    else buckets.set(key, [entry.path]);
  }
  for (const paths of buckets.values()) {
    const unique = [...new Set(paths)];
    if (unique.length <= 1) continue;
    const unresolved = new Set(unique);
    for (let depth = 2; unresolved.size; depth++) {
      const suffixes = new Map<string, string[]>();
      for (const full of unresolved) {
        const parts = full.replaceAll('\\', '/').replace(/\/+$/, '').split('/');
        const suffix = parts.slice(-depth).join('/');
        const list = suffixes.get(suffix);
        if (list) list.push(full);
        else suffixes.set(suffix, [full]);
      }
      for (const [suffix, matched] of suffixes) {
        for (const full of matched) {
          if (matched.length > 1 && suffix !== full.replaceAll('\\', '/').replace(/\/+$/, '')) continue;
          map.set(full, suffix);
          unresolved.delete(full);
        }
      }
    }
  }
  return map;
}

/** 单个平铺文件改动行：与普通写入/编辑行共享图标、动作词、文件名预览、差异与审阅交互。 */
function FlatChangeRow({ chatId, tool, entry, shortName, sourceShortName, review, badge }: {
  /** 所属会话。 */ chatId: string;
  /** 所属改动工具调用。 */ tool: Tool;
  /** 逐文件改动项。 */ entry: ToolChangeFile;
  /** 目标文件的消歧短名。 */ shortName: string;
  /** 移动前源路径的消歧短名。 */ sourceShortName?: string;
  /** 可选审阅面板入口。 */ review?: OpenReview;
  /** 首行附带的审批联动徽标。 */ badge?: ReactNode;
}) {
  const snapshot = verifiedSnapshot(tool, entry);
  const view = useWorkbench(s => snapshot && s.preview?.snapshot === snapshot && s.preview.chatId === chatId ? s.preview.diff : undefined);
  const fullPath = label(entry.path);
  const fromPath = entry.sourcePath ? label(entry.sourcePath) : undefined;
  const fullTitle = fromPath ? `${fromPath} → ${fullPath}` : fullPath;
  const displayName = sourceShortName ? `${sourceShortName} → ${shortName}` : shortName;
  const file = fileInfo(entry.path);
  const Icon = changeIcons[entry.state];
  const verb = changeVerbs[entry.state];

  return <div className={FLAT_CHANGE_ROW_CLASS} data-file-state={entry.state}>
    <Icon className={TOOL_LEAD_ICON_CLASS} size={15} aria-hidden="true" />
    <span className={TOOL_FILE_VERB_CLASS}>{verb}</span>
    <Tooltip text={fullTitle}>
      <button type="button" className={TOOL_FILE_MUTATION_CLASS} data-language={file.language}
        aria-label={snapshot ? `查看 ${fullTitle} 的本次版本` : fullTitle}
        aria-current={view === false || undefined}
        aria-disabled={!snapshot || undefined}
        onClick={event => { if (snapshot) openFilePreview({ chatId, snapshot, diff: false }, event.currentTarget); }}>
        <FileMark language={file.language} /><ToolTarget name={displayName} />
      </button>
    </Tooltip>
    {snapshot && <ChangeDiff chatId={chatId} snapshot={snapshot} redacted={entry.redacted} />}
    {entry.state === 'failed' && <span className={TOOL_PROBLEM_CLASS}><CircleAlert size={15} aria-hidden="true" /><span>失败</span></span>}
    {(entry.state === 'unverified' || entry.state === 'proposed') && <span className={SPECIALIZED_FILE_STATE_CLASS}>{fileStates[entry.state]}</span>}
    {entry.redacted && !snapshot && <span className={SPECIALIZED_FILE_STATE_CLASS}>内容已脱敏</span>}
    {snapshot && review && <ReviewButton review={review} id={tool.id} path={entry.path} />}
    {badge}
  </div>;
}

/** 将多文件或补丁改动直接平铺为同级文件行，不再折叠在父级汇总标题下。 */
export function FlatChangedFiles({ chatId, tool, result, names, review, badge }: DetailProps) {
  const fallbackNames = localShortNames(result.files);
  return <>
    {result.files.map((entry, index) => {
      const shortName = label(names?.get(`${tool.id}\0${entry.path}`) ?? fallbackNames.get(entry.path) ?? shortReadTarget(entry.path, undefined, false));
      const sourceShortName = entry.sourcePath
        ? label(names?.get(`${tool.id}\0src:${entry.sourcePath}`) ?? shortReadTarget(entry.sourcePath, undefined, false))
        : undefined;
      return <FlatChangeRow key={`${entry.path}:${index}`} chatId={chatId} tool={tool} entry={entry}
        shortName={shortName} sourceShortName={sourceShortName} review={review} badge={index === 0 ? badge : undefined} />;
    })}
    {result.total > result.files.length && <p className={SPECIALIZED_NOTE_CLASS}>仅列出前 {result.files.length} 项文件结果</p>}
  </>;
}
