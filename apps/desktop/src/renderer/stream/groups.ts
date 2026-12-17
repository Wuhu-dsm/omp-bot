/** 只从可见回复派生执行段。分支和回执继续引用原块位置，工具顺序永远是开始顺序。 */
import type { Block, Tool } from '../model';
import { safeIntent, toolInfo } from './tool-data';
import { shortReadTarget, withDirectorySlash } from './read-target';

interface Group {
  /** 一组连续执行的工具。 */ kind: 'group';
  /** 首条实际调用的标识。 */ id: string;
  /** 同一段内的全部调用。 */ tools: Tool[];
  /** 末项生图的展示位置独立于执行记录的开合。 */ image?: Tool;
}
interface Reply {
  /** 助手正文、插话和回执。 */ kind: 'reply';
  /** 原始块，不拆开一份回执。 */ block: Exclude<Block, { kind: 'tool' }>;
  /** 分支、投票、复制的原始位置。 */ index: number;
}

function isRead(tool: Tool) {
  return tool.name.toLowerCase() === 'read';
}

/** 连续真实读取以首个调用为稳定身份，单次调用不伪装成批量。 */
export function toolEntries(tools: Tool[]): (Tool | Tool[])[] {
  const entries: (Tool | Tool[])[] = [];
  let run: Tool[] | undefined;
  for (const tool of tools) {
    if (!isRead(tool)) {
      run = undefined;
      entries.push(tool);
    } else if (run) run.push(tool);
    else {
      const previous = entries.at(-1);
      if (previous && !Array.isArray(previous) && isRead(previous)) {
        run = [previous, tool];
        entries[entries.length - 1] = run;
      } else entries.push(tool);
    }
  }
  return entries;
}

/** 空白和子轮边界不产生段落。 */
export function segments(blocks: Block[]) {
  const parts: (Group | Reply)[] = [];
  let group: Group | undefined;
  for (const [index, block] of blocks.entries()) {
    if (block.kind === 'text' && !/\S/.test(block.text)) continue;
    if (block.kind === 'subagent-event') {
      const event = block.event;
      if ((event.kind !== 'message' && event.kind !== 'start') || !event.text || (event.parentId && event.from !== 'user')) continue;
    }
    if (block.kind !== 'tool') {
      parts.push({ kind: 'reply', block, index });
      // 关联审批和异步子级消息允许普通工具继续成组，但读取段不得跨过可见回执。
      const previous = group?.tools.at(-1);
      if ((previous && isRead(previous)) ||
          (block.kind !== 'subagent-event' && (block.kind !== 'answers' || (!block.origin && !block.toolCallId)))) group = undefined;
      continue;
    }
    // 生图调用归入前组，结果占位留在组后；后续工具不能穿过这张图。
    if (!group || group.image) {
      group = { kind: 'group', id: block.tool.id, tools: [] };
      parts.push(group);
    }
    group.tools.push(block.tool);
    if (block.tool.name === 'generate_image') group.image = block.tool;
  }
  return parts;
}

function normalize(path: string) {
  const value = path.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '') || path;
  return /^[a-z]:\//i.test(value) ? value.toLowerCase() : value;
}

/** 短名按本轮已知身份消歧。相同完整路径的多次读取不增加父级，嵌套子工具共用同一规则。 */
export function shortNames(blocks: Block[]) {
  const names = new Map<string, string>();
  const buckets = new Map<string, Map<string, string[]>>();
  const visit = (tool: Tool) => {
    if (['read', 'ls', 'write', 'edit'].includes(tool.name)) {
      const { path } = toolInfo(tool);
      if (path) {
        const folder = tool.name === 'ls' || tool.read?.source === 'directory' || tool.read?.result === 'directory';
        const short = shortReadTarget(path, tool.read?.source, folder);
        names.set(tool.id, short);
        const key = normalize(short) + (folder ? '/' : '');
        let bucket = buckets.get(key);
        if (!bucket) buckets.set(key, bucket = new Map());
        const target = path.replaceAll('\\', '/').replace(/\/+$/, '');
        const ids = bucket.get(target);
        if (ids) ids.push(tool.id);
        else bucket.set(target, [tool.id]);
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
    case 'write': case 'edit': return 'change';
    case 'bash': case 'eval': case 'ask': return name;
    case 'grep': case 'find': return 'search';
    default: return 'other';
  }
}

/** 同一文件跨范围去重，不把失败或未完成计为已读；批量只按调用计数。 */
export function groupSummary(tools: Tool[], live: boolean, readBundle = false) {
  const categories = new Map<Category, Set<string>>();
  let failures = 0;
  for (const tool of tools) {
    const { name, state, path } = toolInfo(tool);
    if (state === 'error') { failures++; continue; }
    let kind = category(tool, name, live);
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
