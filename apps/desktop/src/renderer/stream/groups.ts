/** 只从可见回复派生执行段。分支和回执继续引用原块位置，工具顺序永远是开始顺序。 */
import type { Block, Tool, Turn } from '../model';
import { safeIntent, toolInfo } from './tool-data';
import { shortReadTarget, withDirectorySlash } from './read-target';

export interface Group {
  /** 一组连续执行的工具。 */ kind: 'group';
  /** 首条实际调用的标识。 */ id: string;
  /** 与前导实时等待/思考阶段共享的稳定槽位键，避免首条工具到达时卸载重挂。 */ slotKey: string;
  /** 同一段内的全部调用。 */ tools: Tool[];
  /** 末项生图的展示位置独立于执行记录的开合。 */ image?: Tool;
}
export interface Reply {
  /** 助手正文、顾问意见、插话和回执。 */ kind: 'reply';
  /** 原始块，不拆开一份回执。 */ block: Exclude<Block, { kind: 'tool' }>;
  /** 分支、投票、复制的原始位置。 */ index: number;
}
export type Segment = Group | Reply;

/** 关联审批和异步子级消息不打断工具组，其余非工具块都会结算当前工具组。 */
export function isGroupBreakingReply(block: Exclude<Block, { kind: 'tool' }>): boolean {
  return block.kind !== 'subagent-event' && (block.kind !== 'answers' || (!block.origin && !block.toolCallId));
}

/** 按开始顺序直接平铺本组全部工具调用，不再将连续读取二次折叠为嵌套段。 */
export function toolEntries(tools: Tool[]): Tool[] {
  return tools.slice();
}

/** 空白和子轮边界不产生段落。 */
export function segments(blocks: Block[]): Segment[] {
  const parts: Segment[] = [];
  let group: Group | undefined;
  let boundary = 'start';
  for (const [index, block] of blocks.entries()) {
    if (block.kind === 'text' && !/\S/.test(block.text)) continue;
    if (block.kind === 'subagent-event') {
      const event = block.event;
      if ((event.kind !== 'message' && event.kind !== 'start') || !event.text || (event.parentId && event.from !== 'user')) continue;
    }
    if (block.kind !== 'tool') {
      parts.push({ kind: 'reply', block, index });
      // 关联审批和异步子级消息允许连续检索、读取、写入与补丁继续留在同一工具组。
      if (isGroupBreakingReply(block)) {
        group = undefined;
        boundary = `after:${index}`;
      }
      continue;
    }
    // 生图调用归入前组，结果占位留在组后；后续工具不能穿过这张图。
    if (!group || group.image) {
      if (group?.image) boundary = `after-img:${group.image.id}`;
      group = { kind: 'group', id: block.tool.id, slotKey: `process:${boundary}`, tools: [] };
      parts.push(group);
    }
    group.tools.push(block.tool);
    if (block.tool.name === 'generate_image') group.image = block.tool;
  }
  return parts;
}

/** 解析当前活动工具组及尾部实时过程槽位：思考与等待始终归属统一过程组，不因审批回执或子代理消息外置跳变。 */
export function resolveLiveProcess(parts: Segment[], options: {
  /** 本轮是否已结束。 */ finished: boolean;
  /** 本轮是否发生错误。 */ hasError: boolean;
  /** 是否存在待用户处理的交互请求。 */ pending: boolean;
  /** 当前实时进展。 */ progress?: Turn['progress'];
}): {
  /** 仍在承接实时进展的活动工具组。 */ activeGroup?: Group;
  /** 无活动工具组但需要展示实时等待/思考时，与下一工具组共享同一槽位键的空过程段。 */ pendingSlotKey?: string;
} {
  if (options.finished || options.hasError) return {};
  const last = parts.at(-1);
  // 向前回溯跳过不打断工具组的关联审批与子代理消息，定位真正开放的尾部工具组。
  let tail: Segment | undefined;
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (part.kind === 'reply' && !isGroupBreakingReply(part.block)) continue;
    tail = part;
    break;
  }
  // 兼容不带 toolCallId 的审批回执：若紧跟运行中的生图组，该组仍为活动组。
  if (!tail || (tail.kind === 'reply' && tail.block.kind === 'answers')) {
    const beforeAnswers = last?.kind === 'reply' && last.block.kind === 'answers' ? parts.at(-2) : undefined;
    if (beforeAnswers?.kind === 'group' && beforeAnswers.image?.status === 'running') {
      return { activeGroup: beforeAnswers };
    }
  }
  if (tail?.kind === 'group' && (!tail.image || tail.image.status === 'running')) {
    return { activeGroup: tail };
  }
  const needPending = options.pending || !last ||
    Boolean(options.progress && (last.kind === 'reply' || options.progress.kind !== 'waiting'));
  if (!needPending) return {};
  let boundary = 'start';
  for (const part of parts) {
    if (part.kind === 'reply' && isGroupBreakingReply(part.block)) boundary = `after:${part.index}`;
    else if (part.kind === 'group' && part.image) boundary = `after-img:${part.image.id}`;
  }
  return { pendingSlotKey: `process:${boundary}` };
}

function normalize(path: string) {
  const value = path.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '') || path;
  return /^[a-z]:\//i.test(value) ? value.toLowerCase() : value;
}

/** 短名按本轮已知身份消歧。相同完整路径的多次读取与改动不增加父级，多文件改动与嵌套子工具共用同一规则。 */
export function shortNames(blocks: Block[]) {
  const names = new Map<string, string>();
  const buckets = new Map<string, Map<string, string[]>>();
  const register = (id: string, path: string, source?: NonNullable<Tool['read']>['source'], folder = false) => {
    const short = shortReadTarget(path, source, folder);
    names.set(id, short);
    const key = normalize(short) + (folder ? '/' : '');
    let bucket = buckets.get(key);
    if (!bucket) buckets.set(key, bucket = new Map());
    const target = path.replaceAll('\\', '/').replace(/\/+$/, '');
    const ids = bucket.get(target);
    if (ids) ids.push(id);
    else bucket.set(target, [id]);
  };
  const visit = (tool: Tool) => {
    const lower = tool.name.toLowerCase();
    if (['read', 'ls', 'write', 'edit'].includes(lower)) {
      const { path } = toolInfo(tool);
      if (path) {
        const folder = lower === 'ls' || tool.read?.source === 'directory' || tool.read?.result === 'directory';
        register(tool.id, path, tool.read?.source, folder);
      }
    }
    if (tool.presentation?.kind === 'changes') {
      for (const entry of tool.presentation.files) {
        if (entry.path) register(`${tool.id}\0${entry.path}`, entry.path);
        if (entry.sourcePath) register(`${tool.id}\0src:${entry.sourcePath}`, entry.sourcePath);
      }
    }
    if (tool.nested?.length) {
      for (const child of tool.nested) visit(child);
    }
  };
  for (const block of blocks) {
    if (block.kind === 'tool') visit(block.tool);
  }
  for (const [key, targets] of buckets) {
    if (targets.size === 1) continue;
    const unresolved = new Set(targets.keys());
    for (let depth = 2; unresolved.size; depth++) {
      const suffixes = new Map<string, string[]>();
      for (const path of unresolved) {
        const prefix = path.match(/^[a-z][\w.-]*:\/\/[^/]+\//i)?.[0] ?? '';
        const parts = path.slice(prefix.length).split('/');
        const suffix = prefix + parts.slice(-depth).join('/');
        const matches = suffixes.get(suffix);
        if (matches) matches.push(path);
        else suffixes.set(suffix, [path]);
      }
      for (const [suffix, paths] of suffixes) {
        for (const path of paths) {
          if (paths.length > 1 && suffix !== path) continue;
          for (const id of targets.get(path)!) names.set(id, key.endsWith('/') ? withDirectorySlash(suffix) : suffix);
          unresolved.delete(path);
        }
      }
    }
  }
  return names;
}

const counts = {
  directory: '浏览了 # 个目录', file: '读取了 # 个文件', change: '修改了 # 个文件', web: '查看了 # 个网页',
  resource: '查看了 # 个资源', search: '搜索了 # 次', bash: '执行了 # 条命令', eval: '执行了 # 次代码',
  ask: '发起了 # 次提问', batch: '批量读取 # 次', image: '生成图片 # 次',
  other: '调用了 # 次工具', unfinished: '# 次未完成', running: '# 次执行中',
};

type Category = keyof typeof counts;
const readCounts: Partial<Record<Category, string>> = {
  file: '已读取 # 个文件', other: '读取了 # 次', running: '# 次读取中', unfinished: '# 次读取未完成',
};

function category(tool: Tool, name: string, live: boolean): Category {
  if (tool.status === 'running') return live ? 'running' : 'unfinished';
  switch (name) {
    case 'read': {
      const read = tool.read ?? tool.snapshot?.read;
      const source = read?.source;
      if (source === 'batch') return 'batch';
      if (source === 'directory') return 'directory';
      if (source === 'web' && (read?.result === 'page' || read?.result === 'html')) return 'web';
      if (source && source !== 'file') return 'resource';
      return source || (tool.snapshot && !tool.snapshot.result) ? 'file' : 'other';
    }
    case 'ls': return 'directory';
    case 'generate_image': return 'image';
    case 'write': case 'edit': case 'apply_patch': case 'ast_edit': return 'change';
    case 'bash': case 'eval': case 'ask': return name;
    case 'grep': case 'find': case 'glob': case 'ast_grep': case 'web_search': return 'search';
    default: return 'other';
  }
}

/** 同一文件跨范围去重，不把失败或未完成计为已读；多文件改动按逐文件去重，批量只按调用计数。 */
export function groupSummary(tools: Tool[], live: boolean, readBundle = false) {
  const categories = new Map<Category, Set<string>>();
  let failures = 0;
  for (const tool of tools) {
    const { name, state, path } = toolInfo(tool);
    if (state === 'error') { failures++; continue; }
    let kind = category(tool, name, live);
    if (kind === 'change' && tool.presentation?.kind === 'changes') {
      const changedPaths = tool.presentation.files
        .filter(entry => entry.state !== 'failed' && Boolean(entry.path))
        .map(entry => `${normalize(entry.path)}\0`);
      if (changedPaths.length > 0) {
        let set = categories.get('change');
        if (!set) categories.set('change', set = new Set());
        for (const key of changedPaths) set.add(key);
        continue;
      }
    }
    const targeted = ['directory', 'file', 'web', 'resource', 'change'].includes(kind);
    if (targeted && !path) kind = 'other';
    let set = categories.get(kind);
    if (!set) categories.set(kind, set = new Set());
    const member = (tool.read ?? tool.snapshot?.read)?.member;
    set.add(targeted && path ? `${normalize(path)}\0${member ?? ''}` : tool.id);
  }
  const text = Array.from(categories, ([key, values]) =>
    ((readBundle ? readCounts[key] : undefined) ?? counts[key]).replace('#', String(values.size))).join('，');
  return { text: text || (readBundle ? '读取记录' : '执行记录'), failures };
}

/** 进行中的最后一项优先。终态按收到的顺序找最近两项，再恢复调用顺序。 */
export function activeTools(tools: Tool[]) {
  let running: Tool | undefined;
  let last: Tool | undefined;
  let previous: Tool | undefined;
  for (const tool of tools) {
    if (tool.status === 'running') running = tool;
    else if (!last || (tool.completion ?? tool.ended ?? 0) >= (last.completion ?? last.ended ?? 0)) {
      previous = last;
      last = tool;
    } else if (!previous || (tool.completion ?? tool.ended ?? 0) >= (previous.completion ?? previous.ended ?? 0)) previous = tool;
  }
  return { latest: running ?? last, recent: tools.filter(t => t === last || t === previous || t.status === 'running') };
}

/** 动作标题与详情分离，不从命令或代码拼装意图。 */
export function actionTitle(tool: Tool, short?: string) {
  const { name, state, verb, detail } = toolInfo(tool);
  if (name === 'generate_image') return state === 'error' ? '图片生成失败' : `${verb}图片`;
  if (name === 'read' || name === 'write' || name === 'edit' || name === 'ls') {
    const label = name === 'read' && tool.read?.source === 'directory' ? '已浏览目录'
      : name === 'read' && tool.read?.source === 'batch' ? '已批量读取' : verb;
    return short ? `${label} ${short}` : label;
  }
  if (name === 'bash' && state === 'success') return detail;
  const intent = safeIntent(tool);
  if (intent) return (state === 'running' ? '' : state === 'error' ? '执行失败：' : '已完成：') + intent;
  return `${verb}${detail}`;
}

/** 只在服务商明示摘要时提取普通首句；公开思考自带的独立标题不依赖该标记。 */
export function splitSummary(value: string, marked: boolean) {
  const text = value.trim();
  const title = /^(?:#{1,6}[ \t]+([^\r\n]+)|\*\*([^\r\n]+?)\*\*)(?:\s+|$)/.exec(text);
  if (title) return { heading: (title[1] ?? title[2]).trim(), body: text.slice(title[0].length).trim() };
  if (!marked || !text) return { heading: '', body: text ? value : '' };
  const first = /^[\s\S]*?(?:[。！？!?]|\.(?=\s|$)|\n|$)/.exec(text)![0];
  return { heading: first.trim(), body: text.slice(first.length).trim() };
}
