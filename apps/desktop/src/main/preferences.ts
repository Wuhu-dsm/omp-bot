/** 只存工作台偏好，不改写 SDK 会话或持久化单次操作的确认。 */
import { isComputerPreferences } from '@omp-bot/protocol';
import { existsSync, readFileSync, renameSync } from 'node:fs';
import { DEFAULT_BACKGROUND_THEME, isBackgroundTheme, type Preferences } from '../shared/desktop';
import { atomicWriteFileSync } from './atomic-file';

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function stringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') result[key] = entry;
  }
  return result;
}

function readPreferencesFile(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    throw new Error('偏好文件根节点不是对象');
  } catch (error) {
    const reason = error instanceof Error ? error.name : 'Error';
    console.warn(`[preferences] 偏好文件已损坏，已备份并回退默认值（${reason}）`);
    try { renameSync(path, `${path}.corrupt.${Date.now()}`); } catch { /* 备份失败仍允许启动 */ }
    return {};
  }
}

/** 在主进程串行合并小型配置，原子替换避免关窗时留下半份 JSON，并容忍磁盘损坏。 */
export function openPreferences(path: string) {
  const raw = readPreferencesFile(path);
  const current: Preferences = {
    theme: raw.theme === 'light' ? 'light' : 'dark',
    background: isBackgroundTheme(raw.background) ? raw.background : DEFAULT_BACKGROUND_THEME,
    sendKey: raw.sendKey === 'ctrl_enter' ? 'ctrl_enter' : 'enter',
    mode: raw.mode === 'followUp' ? 'followUp' : 'steer',
    workspaces: stringArray(raw.workspaces),
    pinnedProjects: stringArray(raw.pinnedProjects),
    projectNames: stringRecord(raw.projectNames),
    hiddenProjects: stringArray(raw.hiddenProjects),
    titles: stringRecord(raw.titles),
    pinned: stringArray(raw.pinned),
    hidden: stringArray(raw.hidden),
    unread: stringArray(raw.unread),
  };
  if (typeof raw.recentProject === 'string' && raw.recentProject) current.recentProject = raw.recentProject;
  const dm = raw.defaultModel as { provider?: unknown; id?: unknown } | undefined;
  if (dm && typeof dm.provider === 'string' && typeof dm.id === 'string') {
    current.defaultModel = { provider: dm.provider, id: dm.id };
  }
  if (Array.isArray(raw.hiddenUsageProviders)) current.hiddenUsageProviders = stringArray(raw.hiddenUsageProviders);
  if (isComputerPreferences(raw.computer)) current.computer = raw.computer;

  function save(patch: Partial<Preferences>) {
    atomicWriteFileSync(path, JSON.stringify({ ...current, ...patch }), 0o600);
    Object.assign(current, patch);
  }
  return { current, save };
}

/** 校验并清洗渲染进程提交的偏好更新补丁，拒绝未登记目录和非法字段。 */
export function sanitizePreferencesPatch(
  patch: Partial<Preferences>,
  checkedDirectory: (cwd: string) => string,
): Partial<Preferences> {
  const clean: Partial<Preferences> = {};
  if (patch.recentProject) clean.recentProject = checkedDirectory(patch.recentProject);
  if (Array.isArray(patch.unread) && patch.unread.every(item => typeof item === 'string')) {
    clean.unread = [...new Set(patch.unread)];
  }
  const hidden = patch.hiddenUsageProviders;
  if (Array.isArray(hidden) && hidden.every(id => typeof id === 'string')) {
    clean.hiddenUsageProviders = [...new Set(hidden)];
  }
  const { defaultModel } = patch;
  if (typeof defaultModel?.provider === 'string' && typeof defaultModel.id === 'string') {
    clean.defaultModel = { provider: defaultModel.provider, id: defaultModel.id };
  }
  if (typeof patch.hideTodayToken === 'boolean') clean.hideTodayToken = patch.hideTodayToken;
  if (isBackgroundTheme(patch.background)) clean.background = patch.background;
  for (const key of ['theme', 'sendKey', 'mode', 'titles', 'hidden', 'pinned'] as const) {
    if (key in patch) Object.assign(clean, { [key]: patch[key] });
  }
  if (Array.isArray(patch.pinnedProjects) && patch.pinnedProjects.every(item => typeof item === 'string')) {
    clean.pinnedProjects = [...new Set(patch.pinnedProjects.map(checkedDirectory))];
  }
  if (patch.projectNames && typeof patch.projectNames === 'object' && !Array.isArray(patch.projectNames)) {
    const names: Record<string, string> = {};
    for (const [key, value] of Object.entries(patch.projectNames)) {
      if (typeof value !== 'string') continue;
      const trimmed = value.trim();
      if (trimmed) names[checkedDirectory(key)] = trimmed;
    }
    clean.projectNames = names;
  }
  if (patch.computer !== undefined) {
    if (!isComputerPreferences(patch.computer)) throw new Error('电脑操作设置无效');
    const { enabled, takeover } = patch.computer;
    clean.computer = { enabled, takeover };
  }
  return clean;
}
