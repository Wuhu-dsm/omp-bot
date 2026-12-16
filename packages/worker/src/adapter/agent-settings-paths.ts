/** 在原生加载前核对将读写的设置、缓存与定义目录。 */
import { lstat, mkdir, readdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { findAllNearestProjectConfigDirs } from '@oh-my-pi/pi-coding-agent/config';
import { isEnoent } from '@oh-my-pi/pi-utils';
import { getAgentDbPath, getLastChangelogVersionPath, getProjectAgentDir, getTaskAgentsCachePath } from '@oh-my-pi/pi-utils/dirs';

/** 可安全经设置回复返回的错误，不带 SDK 堆栈和配置原文。 */
export class AgentSettingsError extends Error {}

function contains(root: string, path: string) {
  const rel = relative(root, path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`);
}

/** 提示词字段从不参与路径解析或作为命令执行。 */
export function settingText(value: unknown, message: string) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) throw new AgentSettingsError(message);
  return value.trim();
}

/** 目录链接或文件硬链接不能把原生读取、SQLite 更新或配置写入转到别处。 */
async function requireLocalPath(root: string, path: string, writable = false) {
  const badLink = '配置链接指向所选范围之外、目标不存在或不能安全写入。';
  if (!contains(root, path)) throw new AgentSettingsError(badLink);
  for (let current = path; current !== root; current = dirname(current)) {
    const info = await lstat(current).catch(error => {
      if (!isEnoent(error)) throw error;
      return undefined;
    });
    if (info?.isSymbolicLink()) {
      const actual = await realpath(current).catch(() => undefined);
      if (writable || !actual || !contains(root, actual)) throw new AgentSettingsError(badLink);
      const target = await lstat(actual);
      if (target.isFile() && target.nlink !== 1) throw new AgentSettingsError(badLink);
    } else if (info?.isFile() && info.nlink !== 1) {
      throw new AgentSettingsError(badLink);
    }
  }
}

/** SDK 会跟随 Markdown 链接；必须在发现前检查，而非只在输出时丢弃。 */
export async function checkAgentDefinitions(root: string, directory: string, writable = false) {
  await requireLocalPath(root, directory, writable);
  const entries = await readdir(directory, { withFileTypes: true }).catch(error => {
    if (!isEnoent(error)) throw error;
    return [];
  });
  await Promise.all(entries.filter(entry => entry.name.endsWith('.md') && (entry.isFile() || entry.isSymbolicLink()))
    .map(entry => requireLocalPath(root, join(directory, entry.name))));
  return entries;
}

/** 根只来自宿主，不从请求读取；首次使用允许创建宿主选定的空全局目录。 */
export async function canonicalSettingsRoots(cwd: string, agentDir: string) {
  if (!isAbsolute(cwd) || !isAbsolute(agentDir)) throw new AgentSettingsError('设置目录无效。');
  const project = await realpath(cwd);
  await mkdir(agentDir, { recursive: true });
  return { cwd: project, agentDir: await realpath(agentDir) };
}

/** 配置写入以所选根为限；仅代理发现沿用原生最近祖先目录。 */
export async function checkAgentSettingsPaths(cwd: string, agentDir: string) {
  const project = getProjectAgentDir(cwd);
  const definitions = { user: join(agentDir, 'agents'), project: join(project, 'agents') };
  const nativeProjectAgents = findAllNearestProjectConfigDirs('agents', cwd)[0]?.path;
  const inherited = nativeProjectAgents && relative(definitions.project, nativeProjectAgents) ? nativeProjectAgents : undefined;
  const auth = getAgentDbPath(agentDir);
  await Promise.all([
    ...['config.yml', 'config.yaml', 'settings.json', 'settings.json.migrated', 'models.yml', 'models.yaml',
      'models.db', 'models.db-wal', 'models.db-shm'].map(file => requireLocalPath(agentDir, join(agentDir, file), true)),
    ...[auth, `${auth}-wal`, `${auth}-shm`, getLastChangelogVersionPath(agentDir), getTaskAgentsCachePath(agentDir)]
      .map(file => requireLocalPath(agentDir, file, true)),
    ...['config.yml', 'settings.json'].map(file => requireLocalPath(cwd, join(project, file), true)),
    checkAgentDefinitions(agentDir, definitions.user, true),
    checkAgentDefinitions(cwd, definitions.project, true),
    // 祖先定义只用于原生发现；目录与文件链接仍不得越出这层范围。
    inherited && checkAgentDefinitions(dirname(dirname(inherited)), inherited),
  ]);
  return definitions;
}
