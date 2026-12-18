/** 冷设置只编辑宿主选定范围的 SDK 文件，不创建或更新顾问运行时。 */
import { YAML } from 'bun';
import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { AdvisorSettingsChange, AdvisorSettingsDocument, AdvisorSettingsEntry, AdvisorSettingsLayer,
  AdvisorSettingsScope, AdvisorSettingsSnapshot } from '@omp-bot/protocol';
import { Settings } from '@oh-my-pi/pi-coding-agent';
import {
  ADVISOR_REVIEW_MODES, ADVISOR_SESSION_SCOPES, ADVISOR_SYNC_BACKLOG_MODES, loadWatchdogConfigFile,
  resolveAdvisorConfigEditPath, saveWatchdogConfigFile, serializeWatchdogConfig, slugifyAdvisorName,
} from '@oh-my-pi/pi-coding-agent/advisor/config';
import { cfgAdvisorEnabled } from '@oh-my-pi/pi-coding-agent/advisor/settings';
import * as vcs from '@oh-my-pi/pi-natives/vcs';
import { isEnoent, MAIN_CONFIG_FILENAMES } from '@oh-my-pi/pi-utils';
import { getAgentDbPath, getLastChangelogVersionPath, setAgentDir } from '@oh-my-pi/pi-utils/dirs';
import { isAlias, isMap, parseDocument, visit } from 'yaml';
import { AgentSettingsError, canonicalSettingsRoots } from './agent-settings-paths.ts';

const filenames = ['WATCHDOG.yml', 'WATCHDOG.yaml'];
const invalid = '顾问设置请求无效。';
const corrupt = '顾问名册格式无效，已设为只读。请修复原文件后重新读取。';
const lossy = '顾问名册包含无法无损保存的内容，已设为只读。请在原文件中编辑。';
const unsafe = '顾问名册无法安全读取或保存，已设为只读。请检查文件后重新读取。';
const stale = '顾问名册已在外部变更，请重新读取后再编辑。';
const reread = '顾问设置已保存，但回读未能确认结果。请重新读取，不要重复提交。';
const utf8 = new TextDecoder('utf-8', { fatal: true });

type SettingsRoots = {
  /** 宿主选定的会话目录。 */ cwd: string;
  /** 宿主选定的用户配置目录。 */ agentDir: string;
};

/** 与 TUI 顾问编辑器一致：仓库内编辑原生仓库根，否则编辑当前目录。 */
export function resolveAdvisorProjectDir(cwd: string): string {
  try {
    const root = vcs.repo(cwd)?.root();
    if (root) {
      const rel = relative(root, cwd);
      if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)) return root;
    }
  } catch { /* 无法定位仓库时沿用当前目录。 */ }
  return cwd;
}

async function localFile(path: string) {
  const info = await lstat(path).catch(error => {
    if (!isEnoent(error)) throw error;
    return undefined;
  });
  if (info && (!info.isFile() || info.nlink !== 1)) {
    throw new AgentSettingsError('顾问设置文件使用了不安全的文件类型或链接。');
  }
  return info;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function positiveInteger(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function inValues<T extends string>(value: unknown, values: readonly T[]): value is T {
  return typeof value === 'string' && values.includes(value as T);
}

function validateEntry(entry: AdvisorSettingsEntry): boolean {
  return record(entry) && typeof entry.name === 'string' && !!entry.name.trim()
    && (entry.model === undefined || typeof entry.model === 'string')
    && (entry.instructions === undefined || typeof entry.instructions === 'string')
    && (entry.tools === undefined || Array.isArray(entry.tools) && entry.tools.every(tool => typeof tool === 'string'))
    && (entry.enabled === undefined || typeof entry.enabled === 'boolean')
    && (entry.reviewMode === undefined || inValues(entry.reviewMode, ADVISOR_REVIEW_MODES))
    && (entry.reviewInterval === undefined || positiveInteger(entry.reviewInterval))
    && (entry.syncBacklog === undefined || inValues(entry.syncBacklog, ADVISOR_SYNC_BACKLOG_MODES))
    && (entry.maxNotesPerUpdate === undefined || positiveInteger(entry.maxNotesPerUpdate))
    && (entry.scope === undefined || inValues(entry.scope, ADVISOR_SESSION_SCOPES))
    && (entry.includeReasoning === undefined || typeof entry.includeReasoning === 'boolean');
}

function duplicateNames(doc: AdvisorSettingsDocument): boolean {
  const seen = new Set<string>();
  for (const { name } of doc.advisors) {
    const slug = slugifyAdvisorName(name);
    if (seen.has(slug)) return true;
    seen.add(slug);
  }
  return false;
}

// 对比语义而非排版。SDK 接受数字形式的积压档，桌面以原生规范化后的字符串展示。
function rawDocument(source: string): unknown {
  if (!source) return { advisors: [] };
  const raw: unknown = YAML.parse(source);
  if (!record(raw)) return raw;
  if (!Object.hasOwn(raw, 'advisors')) raw.advisors = [];
  if (Array.isArray(raw.advisors)) for (const entry of raw.advisors) {
    if (record(entry) && (entry.syncBacklog === 1 || entry.syncBacklog === 3 || entry.syncBacklog === 5)) {
      entry.syncBacklog = String(entry.syncBacklog);
    }
  }
  return raw;
}

function canSerialize(doc: AdvisorSettingsDocument): boolean {
  try { return isDeepStrictEqual(rawDocument(serializeWatchdogConfig(doc)), doc); }
  catch { return false; }
}

function revision(path: string, text?: Buffer): string {
  const hash = createHash('sha256').update(path).update(text === undefined ? '\0missing' : '\0present');
  return (text === undefined ? hash : hash.update(text)).digest('hex');
}

async function inspectLayer(path: string): Promise<AdvisorSettingsLayer> {
  let bytes: Buffer | undefined;
  try { if (await localFile(path)) bytes = await readFile(path); }
  catch { return { revision: revision(path), document: { advisors: [] }, blocked: unsafe }; }
  const version = revision(path, bytes);
  if (bytes === undefined) return { revision: version, document: { advisors: [] } };
  const blocked = (message: string) => ({ revision: version, document: { advisors: [] }, blocked: message });
  try {
    const source = utf8.decode(bytes);
    const parsed = parseDocument(source);
    if (parsed.errors.length || !isMap(parsed.contents)) return blocked(corrupt);
    let unsupported = !!parsed.warnings.length || /^%/m.test(source);
    let comments = parsed.comment != null || parsed.commentBefore != null;
    visit(parsed, {
      Alias() { unsupported = true; },
      Node(_key, node) {
        if (isAlias(node)) return;
        if (node.tag || ('anchor' in node && node.anchor)) unsupported = true;
        if (node.comment != null || node.commentBefore != null) comments = true;
      },
    });
    // 不把别名、标签等求值后再写回，避免丢掉原来的结构和含义。
    if (unsupported) return blocked(lossy);
    const { warnings, ...document } = await loadWatchdogConfigFile(path);
    const issue = warnings?.length ? corrupt
      : comments || duplicateNames(document) || !isDeepStrictEqual(rawDocument(source), document) || !canSerialize(document)
        ? lossy : undefined;
    return { revision: version, document, ...(issue && { blocked: issue }) };
  } catch { return blocked(corrupt); }
}

async function editLayer(scope: AdvisorSettingsScope, dirs: { projectDir: string; agentDir: string }) {
  const path = await resolveAdvisorConfigEditPath(scope, dirs);
  return { path, layer: await inspectLayer(path) };
}

function persistedEnabled(settings: Settings): boolean | undefined {
  const value = settings.getPersistedGlobalSettings()?.advisor;
  return record(value) && typeof value.enabled === 'boolean' ? value.enabled : undefined;
}

async function readGlobalSettings(agentDir: string): Promise<Settings> {
  for (const name of MAIN_CONFIG_FILENAMES) await localFile(join(agentDir, name));
  // 不让工作区设置混进总开关的读取或用户级迁移。
  return Settings.loadReadOnly({ cwd: agentDir, agentDir });
}

async function setGlobalEnabled(agentDir: string, enabled: boolean): Promise<boolean> {
  const db = getAgentDbPath(agentDir);
  for (const path of [db, `${db}-wal`, `${db}-shm`, join(agentDir, 'settings.json'), getLastChangelogVersionPath(agentDir)]) {
    await localFile(path);
  }
  const settings = await Settings.loadIsolated({ cwd: agentDir, agentDir });
  try {
    cfgAdvisorEnabled.set(settings, enabled);
    await settings.flush();
  } catch {
    settings.cancelPendingSaves();
    throw new AgentSettingsError('无法保存顾问总开关，请检查用户配置。');
  }
  try {
    const saved = persistedEnabled(await readGlobalSettings(agentDir));
    if (saved === enabled) return saved;
  } catch { /* 写入已完成，统一报告回读失败。 */ }
  throw new AgentSettingsError(reread);
}

// 采用 SDK 候选顺序：先用户，再从仓库根到当前目录；同一位置先 .omp 再直属。
// 不调用会向仓库外漫游、并无条件展开 @import 的运行时发现入口。
async function boundedDiscovery(cwd: string, projectDir: string, agentDir: string, editable: Map<string, AdvisorSettingsLayer>) {
  const effective = new Map<string, AdvisorSettingsSnapshot['effective'][number]>();
  const parts: string[] = [];
  let canPreview = true;
  const seen = new Set<string>();
  async function visitCandidate(path: string, source: AdvisorSettingsScope) {
    if (seen.has(path)) return;
    seen.add(path);
    const { document } = editable.get(path) ?? await inspectLayer(path);
    const instructions = document.instructions?.trim();
    if (instructions) {
      // 只预览未展开的纯文本，不把可引用的任意本机文件内容带到渲染层。
      if (/(^|[ \t])@[./~A-Za-z0-9_-]/m.test(instructions)) canPreview = false;
      else parts.push(instructions);
    }
    for (const advisor of document.advisors) {
      const model = advisor.model?.trim();
      effective.set(slugifyAdvisorName(advisor.name), { name: advisor.name, source, ...(model && { model }) });
    }
  }
  for (const name of filenames) await visitCandidate(join(agentDir, name), 'user');
  const projectDirs = [cwd];
  for (let dir = cwd; relative(projectDir, dir) !== '';) {
    dir = dirname(dir);
    projectDirs.push(dir);
  }
  for (const dir of projectDirs.reverse()) {
    const config = join(dir, '.omp');
    const configDir = await lstat(config).catch(() => undefined);
    for (const name of filenames) {
      if (configDir?.isDirectory()) await visitCandidate(join(config, name), 'project');
      if (!basename(dir).startsWith('.')) await visitCandidate(join(dir, name), 'project');
    }
  }
  return { effective: [...effective.values()], ...(canPreview && parts.length && { sharedInstructions: parts.join('\n\n') }) };
}

async function saveLayer(scope: AdvisorSettingsScope, dirs: { projectDir: string; agentDir: string },
  expected: string, document: AdvisorSettingsDocument) {
  if (!record(document) || !Array.isArray(document.advisors) || !document.advisors.every(validateEntry)
    || (document.instructions !== undefined && typeof document.instructions !== 'string')
    || (document.maxNotesPerUpdate !== undefined && !positiveInteger(document.maxNotesPerUpdate))) {
    throw new AgentSettingsError(invalid);
  }
  if (duplicateNames(document)) throw new AgentSettingsError('同一名册中已有等同名称的顾问，请使用不同名称。');
  if (!canSerialize(document)) throw new AgentSettingsError('顾问名册包含无法无损保存的内容，未写入。');
  const { path, layer } = await editLayer(scope, dirs);
  if (layer.blocked) throw new AgentSettingsError(layer.blocked);
  if (layer.revision !== expected) throw new AgentSettingsError(stale);
  try { await saveWatchdogConfigFile(path, document); }
  catch { throw new AgentSettingsError('无法保存顾问名册，请检查所选范围。'); }
  const saved = await inspectLayer(path);
  if (saved.blocked || !isDeepStrictEqual(saved.document, document)) throw new AgentSettingsError(reread);
}

/** 执行读取、用户级总开关保存或单层名册保存，并回读原生文件。 */
export async function requestAdvisorSettings(scope: SettingsRoots, input: unknown): Promise<AdvisorSettingsSnapshot> {
  const change = input as AdvisorSettingsChange | undefined;
  if (!change || (change.type !== 'advisor_read' && change.type !== 'advisor_toggle' && change.type !== 'advisor_save')
    || (change.type === 'advisor_toggle' && typeof change.enabled !== 'boolean')
    || (change.type === 'advisor_save' && ((change.scope !== 'user' && change.scope !== 'project') || typeof change.revision !== 'string'))) {
    throw new AgentSettingsError(invalid);
  }
  try {
    const { cwd, agentDir } = await canonicalSettingsRoots(scope.cwd, scope.agentDir);
    setAgentDir(agentDir);
    const projectDir = resolveAdvisorProjectDir(cwd);
    const dirs = { projectDir, agentDir };
    let enabled = persistedEnabled(await readGlobalSettings(agentDir)) ?? cfgAdvisorEnabled.default;
    if (change.type === 'advisor_toggle') enabled = await setGlobalEnabled(agentDir, change.enabled);
    if (change.type === 'advisor_save') await saveLayer(change.scope, dirs, change.revision, change.document);
    try {
      const [user, project] = await Promise.all([editLayer('user', dirs), editLayer('project', dirs)]);
      const layers = { user: user.layer, project: project.layer };
      const editable = new Map([[user.path, user.layer], [project.path, project.layer]]);
      return { enabled, layers, ...await boundedDiscovery(cwd, projectDir, agentDir, editable) };
    } catch (error) {
      if (change.type !== 'advisor_read') throw new AgentSettingsError(reread);
      throw error;
    }
  } catch (error) {
    if (error instanceof AgentSettingsError) throw error;
    throw new AgentSettingsError('无法读取顾问设置，请检查所选配置目录。');
  }
}
