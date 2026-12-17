/** 搜索索引仅由已知会话、冷态正文命中及工具快照投影，不读取文件系统。 */
import { FileText, Folder, Layers, MessageSquare, Moon, PanelLeft, Settings, Sun, Terminal } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ColdSearchHit } from '../../shared/desktop';
import type { Chat, Preview, Project } from '../model';
import { bindings, directorySettings, preferenceKeys, preferences } from './settings-catalog';
import type { PreferenceKey } from './settings-catalog';

export const scopes = {
  all: ['全部', Layers, '搜索会话、文件或操作…'],
  sessions: ['会话', MessageSquare, '搜索会话标题或正文…'],
  actions: ['操作', Terminal, '搜索快捷操作…'],
  files: ['文件', FileText, '搜索文件名或路径…'],
  projects: ['项目', Folder, '搜索项目…'],
  settings: ['设置', Settings, '搜索设置…'],
} as const;

export type SearchScope = keyof typeof scopes;
export const scopeKeys = Object.keys(scopes) as SearchScope[];
type ResultKind = Exclude<SearchScope, 'all'>;
export type SearchAction = 'settings' | 'sidebar' | 'theme';

interface Row {
  /** 用于保持异步更新前后的选择。 */ id: string;
  /** 主标题。 */ title: string;
  /** 类型图标。 */ icon: LucideIcon;
  /** 目录、项目或选项。 */ detail?: string;
  /** 正文命中摘要。 */ snippet?: string;
  /** 行尾时间或统计。 */ tail?: string;
  /** 快捷键说明。 */ keys?: string;
}

export type SearchRow = Row & (
  | { /** 结果类型。 */ kind: 'sessions'; /** 会话标识。 */ chatId: string }
  | { /** 结果类型。 */ kind: 'files'; /** 原始文件工具快照。 */ preview: Preview; /** 规范化文件路径。 */ path: string }
  | { /** 结果类型。 */ kind: 'projects'; /** 项目筛选标识。 */ project: string }
  | { /** 结果类型。 */ kind: 'actions'; /** 操作标识。 */ action: SearchAction }
  | { /** 结果类型。 */ kind: 'settings'; /** 设置定位标识。 */ setting: PreferenceKey | keyof typeof directorySettings }
);

export interface SearchGroup {
  /** 分组结果类型。 */ kind: ResultKind;
  /** 分组标题。 */ title: string;
  /** 按默认页上限裁剪后的结果。 */ rows: SearchRow[];
}

interface SearchProject {
  /** 项目筛选键。 */ id: string;
  /** 项目显示名。 */ name: string;
  /** 完整目录。 */ cwd: string;
  /** 未隐藏会话数。 */ count: number;
}

interface FileRecord {
  /** 路径去重键。 */ id: string;
  /** 归属项目筛选键。 */ project: string;
  /** 项目名。 */ projectName: string;
  /** 工具调用时间。 */ time: number;
  /** 正斜杠路径，仅用于检索和展示。 */ path: string;
  /** 工具快照与归属会话。 */ preview: Preview;
}

interface SearchInput {
  /** 当前范围。 */ scope: SearchScope;
  /** 当前项目筛选键。 */ project: string;
  /** 已去空格并转小写的关键字。 */ query: string;
  /** 当前主题。 */ theme: 'dark' | 'light';
  /** 按最近活跃排序的会话。 */ chats: readonly Chat[];
  /** 已知项目及会话统计。 */ projects: readonly SearchProject[];
  /** 按工具调用时间排序的快照。 */ files: readonly FileRecord[];
  /** 当前关键词的冷读命中。 */ cold: readonly ColdSearchHit[];
}

const recent = { actions: '快捷操作', sessions: '最近会话', files: '最近文件' };
const limits = { actions: 2, sessions: 5, files: 2 };
const recentKinds = ['actions', 'sessions', 'files'] as const;
const searchableKinds = ['sessions', 'files', 'projects', 'actions', 'settings'] as const;
const settingsDirectories = Object.keys(directorySettings) as (keyof typeof directorySettings)[];
const date = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' });

/** 只有会话和文件具有可限定的项目归属。 */
export function supportsProject(scope: SearchScope) {
  return scope === 'all' || scope === 'sessions' || scope === 'files';
}

function pathKey(path: string) {
  const normalized = path.replaceAll('\\', '/').replace(/\/(?:\.\/)+/g, '/').replace(/\/$/, '');
  if (!normalized && path) return '/';
  return /^(?:[a-z]:|\/\/)/i.test(normalized) ? normalized.toLowerCase() : normalized;
}

/** 归并已添加项目与历史会话中的项目，使用完整路径而非显示名筛选。 */
export function indexProjects(projects: readonly Project[], chats: readonly Chat[]): SearchProject[] {
  const indexed = new Map<string, SearchProject>();
  for (const project of projects) {
    const id = pathKey(project.cwd);
    if (id) indexed.set(id, { id, ...project, count: 0 });
  }
  for (const chat of chats) {
    const id = pathKey(chat.cwd);
    if (!id) continue;
    const project = indexed.get(id);
    if (project) project.count++;
    else indexed.set(id, { id, cwd: chat.cwd, name: chat.name, count: 1 });
  }
  return [...indexed.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN') || a.cwd.localeCompare(b.cwd));
}

/** 工具快照按最近调用排序，去重推迟到项目筛选后。 */
export function indexFiles(chats: readonly Chat[]): FileRecord[] {
  const files: FileRecord[] = [];
  for (const chat of chats) {
    const project = pathKey(chat.cwd);
    for (const turn of chat.turns ?? []) {
      for (const block of turn.blocks) {
        if (block.kind !== 'tool' || !block.tool.snapshot) continue;
        const snapshot = block.tool.snapshot;
        if (snapshot.failed || (snapshot.read && snapshot.read.source !== 'file')) continue;
        const path = snapshot.path.replaceAll('\\', '/');
        const absolute = /^(?:\/|[a-z]:)/i.test(path);
        const absolutePath = chat.cwd && !absolute ? `${chat.cwd.replace(/[\\/]$/, '')}/${path.replace(/^\.\//, '')}` : path;
        const id = pathKey(absolutePath);
        if (id) files.push({ id, project, projectName: chat.name, time: block.tool.started, path,
          preview: { chatId: chat.id, snapshot, diff: false } });
      }
    }
  }
  return files.sort((a, b) => b.time - a.time);
}

/** 保留命中点前后的上下文，避免前缀太长时高亮落在省略号外。 */
export function excerpt(text: string, query: string, context: number, after = 95) {
  if (!query) return text;
  const at = text.toLowerCase().indexOf(query);
  if (at < 0) return text;
  const start = Math.max(0, at - context);
  const end = at + query.length + after;
  return `${start ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

function bodyMatch(turns: Chat['turns'], query: string) {
  for (const turn of turns ?? []) {
    if (turn.user.toLowerCase().includes(query)) return excerpt(turn.user, query, 28);
    for (const block of turn.blocks) {
      if ((block.kind === 'text' || block.kind === 'user') && block.text.toLowerCase().includes(query)) {
        return excerpt(block.text, query, 28);
      }
      if (block.kind === 'answers') {
        for (const answer of block.rows) {
          if (answer.title.toLowerCase().includes(query)) return excerpt(answer.title, query, 28);
          if (answer.text.toLowerCase().includes(query)) return excerpt(answer.text, query, 28);
        }
      }
    }
  }
}

function timestamp(ms: number) {
  const minutes = Math.floor((Date.now() - ms) / 60_000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  if (hours < 48) return '一天前';
  return date.format(ms);
}

/** 统一生成结果顺序，默认视图限量，按范围浏览时展开完整记录。 */
export function searchGroups(input: SearchInput): SearchGroup[] {
  const { scope, query, project, chats, files, theme } = input;
  const found = (text?: string) => text?.toLowerCase().includes(query) ?? false;
  const defaultView = scope === 'all' && !query && !project;
  const cold = new Map(input.cold.filter(hit => hit.matchSource === 'transcript')
    .map(hit => [pathKey(hit.session.sessionPath), hit.snippet]));
  const items: Record<ResultKind, () => SearchRow[]> = {
    sessions() {
      const rows: SearchRow[] = [];
      for (const chat of chats) {
        if (project && pathKey(chat.cwd) !== project) continue;
        const snippet = query && (chat.turns ? bodyMatch(chat.turns, query) : chat.path && cold.get(pathKey(chat.path)));
        if (query && !found(chat.title) && !found(chat.name) && !found(chat.cwd) && !snippet) continue;
        const detail = !project ? (query && !found(chat.name) && found(chat.cwd) ? chat.cwd : chat.name) : undefined;
        rows.push({ kind: 'sessions', chatId: chat.id, id: `session:${chat.id}`, title: chat.title,
          icon: MessageSquare, detail, tail: timestamp(chat.updated), snippet: snippet || undefined });
        if (defaultView && rows.length === limits.sessions) break;
      }
      return rows;
    },
    files() {
      const rows: SearchRow[] = [];
      const seen = new Set<string>();
      const needle = query.replaceAll('\\', '/');
      for (const file of files) {
        if (seen.has(file.id) || (project && file.project !== project) || !file.path.toLowerCase().includes(needle)) continue;
        seen.add(file.id);
        const index = file.path.lastIndexOf('/');
        rows.push({ kind: 'files', id: `file:${file.id}`, path: file.path, title: file.path.slice(index + 1),
          icon: FileText, detail: file.path.slice(0, index + 1).replace(/\/$/, '') || file.projectName, preview: file.preview });
        if (defaultView && rows.length === limits.files) break;
      }
      return rows;
    },
    projects() {
      return input.projects.filter(item => found(item.name) || found(item.cwd)).map(item => ({
        kind: 'projects', project: item.id, id: `project:${item.id}`, title: item.name, icon: Folder,
        detail: query && !found(item.name) ? item.cwd : undefined, tail: `${item.count} 个会话`,
      }));
    },
    actions() {
      const light = theme === 'light';
      const rows: SearchRow[] = [
        { kind: 'actions', action: 'settings', id: 'action:settings', title: bindings.settings.label, icon: Settings, keys: bindings.settings.keys },
        { kind: 'actions', action: 'sidebar', id: 'action:sidebar', title: bindings.sidebar.label, icon: PanelLeft, keys: bindings.sidebar.keys },
        { kind: 'actions', action: 'theme', id: 'action:theme', title: light ? '切换到深色主题' : '切换到浅色主题', icon: light ? Moon : Sun },
      ];
      return defaultView ? rows.slice(0, limits.actions) : rows.filter(item => found(item.title) || found(item.keys));
    },
    settings() {
      const rows = preferenceKeys.flatMap<SearchRow>(setting => {
        const { label, hint, icon, choices } = preferences[setting];
        const detail = choices.map(choice => choice.label).join(' / ');
        return found(label) || found(detail) || found(hint) ? [{ kind: 'settings', setting,
          id: `setting:${setting}`, title: label, detail, icon }] : [];
      });
      for (const setting of settingsDirectories) {
        const { title, summary, keywords, icon } = directorySettings[setting];
        if (found(title) || found(summary) || keywords.some(found)) {
          rows.push({ kind: 'settings', setting, id: `setting:${setting}`, title, detail: summary, icon });
        }
      }
      return rows;
    },
  };
  const order = scope !== 'all' ? [scope] : defaultView ? recentKinds : project ? ['sessions', 'files'] as const : searchableKinds;
  return order.flatMap(kind => {
    const rows = items[kind]();
    return rows.length ? [{ kind, title: !query && kind in recent ? recent[kind as keyof typeof recent] : scopes[kind][0], rows }] : [];
  });
}
