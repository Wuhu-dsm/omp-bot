/** 通过锁定版 OMP 的设置、代理目录及解析器完成冷设置操作。 */
import { linkSync, unlinkSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import type {
  AgentOverrideProperty, AgentSettingsAgent, AgentSettingsChange, AgentSettingsResult, AgentSettingsSnapshot,
} from '@omp-bot/protocol';
import { AuthStorage } from '@oh-my-pi/pi-ai/auth-storage';
import { ModelRegistry, Settings } from '@oh-my-pi/pi-coding-agent';
import { setDisabledProviders } from '@oh-my-pi/pi-coding-agent/capability';
import type { EffectiveExtensionRoots } from '@oh-my-pi/pi-coding-agent/capability/types';
import { extractExplicitThinkingSelector, resolveConfiguredModelPatterns, resolveModelRoleValue } from '@oh-my-pi/pi-coding-agent/config/model-resolver';
import { setCommandConfigValuesEnabled } from '@oh-my-pi/pi-coding-agent/config/resolve-config-value';
import { parseAgentFields } from '@oh-my-pi/pi-coding-agent/discovery/helpers';
import { createAgentsHubDeps } from '@oh-my-pi/pi-coding-agent/modes/agents-hub-deps';
import { buildSessionModelScope } from '@oh-my-pi/pi-coding-agent/modes/view-model/overlays/model-browser';
import { refreshAgentDiscovery } from '@oh-my-pi/pi-coding-agent/task/index';
import { parseAgent } from '@oh-my-pi/pi-coding-agent/task/agents';
import type { AgentDefinition } from '@oh-my-pi/pi-coding-agent/task/types';
import type { AgentsHubDeps, HubAgent } from '@oh-my-pi/pi-coding-agent/ui/overlays/pickers/agents-hub';
import { getAgentDbPath, setAgentDir } from '@oh-my-pi/pi-utils/dirs';
import { generateSettingsDraft } from './agent-settings-draft.ts';
import { AgentSettingsError, canonicalSettingsRoots, checkAgentDefinitions, checkAgentSettingsPaths, settingText } from './agent-settings-paths.ts';
import { modelSummary } from './model-options.ts';
import { createDefinitionStore, DefinitionError } from './subagent-definitions.ts';
import { validNewAgentId } from './subagent-draft.ts';

/** 与 OMP /model 的 visibleRoleIds 同序，包含当前配置发现的自定义角色。 */
function visibleRoles({ browserSource }: AgentsHubDeps) {
  return browserSource.knownRoleIds.filter(id => !browserSource.getRoleInfo(id).hidden);
}
const invalidInput = '设置请求无效。';
const duplicateAgent = '此范围内已有同名子代理，未覆盖原定义。';
const overrideKeys = {
  model: ['agentModelOverrides', 'overrideModel'],
  prewalk: ['agentPrewalk', 'prewalkOverride'],
  advisor: ['agentAdvisor', 'advisorOverride'],
} as const;
const extensionRoots: EffectiveExtensionRoots = { mode: 'explicit-only', explicit: [], configured: [], configuredLevel: 'user' };

// 原生 loadAgents 会展开完整定义，但 TUI 的结构类型只声明其使用的字段。
type NativeAgent = HubAgent & Pick<AgentDefinition, 'tools' | 'thinkingLevel'>;

type PersistedTask = {
  /** 原生全局禁用清单。 */
  disabledAgents?: string[];
  /** 原生全局模型覆盖；早期配置也可存为多个候选。 */
  agentModelOverrides?: Record<string, string | string[]>;
  /** 原生全局预研覆盖。 */
  agentPrewalk?: Record<string, string>;
  /** 原生全局顾问覆盖。 */
  agentAdvisor?: Record<string, string>;
};

/** 仅用于专用设置进程的宿主范围与生成授权。 */
export interface AgentSettingsScope {
  /** 宿主登记项目根。 */
  cwd: string;
  /** 宿主选择的真实全局根。 */
  agentDir: string;
  /** 原型显式启用后才可生成；正式进程仅对生成请求启用。 */
  allowGeneration: boolean;
}

function taskLayer(settings: Settings) {
  return settings.getPersistedGlobalSettings()?.task as PersistedTask | undefined;
}

function summarizeAgent(hub: AgentsHubDeps, agent: NativeAgent, task: PersistedTask | undefined): AgentSettingsAgent {
  const { name, description, systemPrompt, source, filePath, tools, disabled, model, thinkingLevel,
    overrideModel, prewalkOverride, advisorOverride } = agent;
  const globalOverrides: NonNullable<AgentSettingsAgent['globalOverrides']> = {};
  for (const [property, [key]] of Object.entries(overrideKeys)) {
    const entries = task?.[key];
    const stored = entries && Object.hasOwn(entries, name) ? entries[name] : undefined;
    const value = typeof stored === 'string' ? stored.trim() : Array.isArray(stored) ? stored.join(',').trim() : undefined;
    if (value) globalOverrides[property as AgentOverrideProperty] = value;
  }
  const patterns = hub.effectiveModelPatterns(agent);
  return { name, description, systemPrompt, source, filePath, tools, disabled, model, thinkingLevel,
    overrideModel, prewalkOverride, advisorOverride, globalOverrides, globalDisabled: Boolean(task?.disabledAgents?.includes(name)),
    patterns, defaultPatterns: overrideModel === undefined ? patterns : hub.effectiveModelPatterns({ ...agent, overrideModel: undefined }),
    resolved: hub.resolvePatterns(patterns), prewalk: hub.effectivePrewalkPattern(agent), advisor: hub.effectiveAdvisorPattern(agent) };
}

function validateOverride(settings: Settings, registry: ModelRegistry, property: AgentOverrideProperty, value: string | null) {
  if (value === null) return undefined;
  const selection = settingText(value, '请填写模型选择表达式，或使用清除覆盖。');
  if (property !== 'model' && /^(?:on|off|true|false)$/i.test(selection)) return selection;
  const available = registry.getAvailable();
  const candidates = resolveConfiguredModelPatterns(selection, settings);
  const result = resolveModelRoleValue(selection, available, { settings });
  if (!result.model || result.warning) throw new AgentSettingsError('没有可用模型匹配该选择表达式。');
  const matched = result.matchedPatternIndex === undefined ? undefined : candidates[result.matchedPatternIndex];
  const literal = available.some(model => `${model.provider}/${model.id}` === matched || model.id === matched);
  const level = literal ? undefined : extractExplicitThinkingSelector(matched, settings);
  if (level && level !== 'inherit') {
    const summary = modelSummary(result.model, settings, registry.modelsDbPath);
    const supported = level === 'off' ? summary.supportsOff
      : level === 'auto' ? summary.efforts.length > 0 : summary.efforts.includes(level);
    if (!supported) {
      throw new AgentSettingsError('所选模型不支持该思考档位。');
    }
  }
  return selection;
}

async function saveOverrides(readOnly: Settings, registry: ModelRegistry, source: AgentsHubDeps, cwd: string, agentDir: string,
  discovered: NativeAgent[], change: Extract<AgentSettingsChange, { type: 'toggle' | 'override' | 'role' }>) {
  let selection: string | undefined;
  if (change.type === 'role') {
    const { role, scope, value } = change;
    if (!visibleRoles(source).includes(role) || (scope !== 'global' && scope !== 'project')) throw new AgentSettingsError(invalidInput);
    const info = source.browserSource.getRoleInfo(role);
    if (value !== null && (typeof value !== 'string' || !registry.getAvailable('all').some(model =>
      `${model.provider}/${model.id}` === value && info.accepts(model)))) {
      throw new AgentSettingsError('请选择该角色支持的可用模型。');
    }
  } else {
    const { name } = change;
    if (typeof name !== 'string' || ['constructor', '__proto__', 'prototype'].includes(name) ||
      !discovered.some(agent => agent.name === name)) throw new AgentSettingsError('未找到可修改的子代理。');
    if (change.type === 'toggle') {
      if (typeof change.disabled !== 'boolean') throw new AgentSettingsError(invalidInput);
    } else {
      if (!Object.hasOwn(overrideKeys, change.property)) throw new AgentSettingsError(invalidInput);
      selection = validateOverride(readOnly, registry, change.property, change.value);
    }
  }

  // 无效请求不得构建会迁移旧配置的持久设置实例。
  const settings = await Settings.loadIsolated({ cwd, agentDir });
  const hub = createAgentsHubDeps(cwd, settings, registry, () => extensionRoots);
  let verify: () => boolean;
  if (change.type === 'role') {
    const { role, scope, value } = change;
    if (scope === 'global') settings.setModelRole(role, value ?? undefined);
    else if (value === null) settings.clearProjectModelRole(role);
    else settings.setProjectModelRole(role, value);
    // API 同时设置 TUI 运行时选择；冷设置仅核对持久层。
    settings.clearModelRoleOverride(role);
    verify = () => (scope === 'project' ? settings.getProjectModelRole(role) : settings.getGlobalModelRole(role)) === (value ?? undefined);
  } else if (change.type === 'toggle') {
    hub.setAgentDisabled(change.name, { disabled: change.disabled });
    verify = () => Boolean(taskLayer(settings)?.disabledAgents?.includes(change.name)) === change.disabled;
  } else {
    hub.setAgentOverride(change.property, change.name, selection);
    const [key] = overrideKeys[change.property];
    verify = () => taskLayer(settings)?.[key]?.[change.name] === selection;
  }
  try { await settings.flush(); } catch {
    settings.cancelPendingSaves();
    throw new AgentSettingsError('设置保存失败，请检查所选配置目录。');
  }
  try { await settings.reloadFromDisk(); } catch {
    throw new AgentSettingsError('保存请求已经完成，但配置回读失败。请重新读取，不要重复提交。');
  }
  if (!verify()) throw new AgentSettingsError('保存值与原生配置回读不一致，无法确认写入。');
  return { settings, hub };
}

async function saveNewAgent(settings: Settings, registry: ModelRegistry, change: Extract<AgentSettingsChange, { type: 'create' }>,
  cwd: string, agentDir: string, paths: Record<'project' | 'user', string>) {
  const { scope } = change;
  if (scope !== 'project' && scope !== 'user') throw new AgentSettingsError(invalidInput);
  const identifier = settingText(change.identifier, '请填写子代理标识。');
  if (!validNewAgentId(identifier)) {
    throw new AgentSettingsError('子代理标识请用连字符连接 2 至 6 组小写字母或数字，最长 80 个字符。');
  }
  const whenToUse = settingText(change.whenToUse, '请填写适用场景。');
  const systemPrompt = settingText(change.systemPrompt, '请填写系统提示词。');
  if (!parseAgentFields({ name: identifier, description: whenToUse })) {
    throw new AgentSettingsError('该标识为原生保留名称，请使用其他标识。');
  }
  const path = paths[scope];
  const entries = await checkAgentDefinitions(scope === 'project' ? cwd : agentDir, path, true);
  // SDK 只拒绝同名文件；同层以不同文件名声明的标识也不可重复。
  for (const entry of entries) {
    if (entry.name.toLowerCase() === `${identifier}.md`) throw new AgentSettingsError(duplicateAgent);
    if (!entry.name.endsWith('.md') || (!entry.isFile() && !entry.isSymbolicLink())) continue;
    const file = join(path, entry.name);
    const body = await readFile(file, 'utf8');
    let definition;
    try { definition = parseAgent(file, body, scope); } catch { /* SDK 不注册无效定义。 */ }
    if (definition?.name === identifier) throw new AgentSettingsError(duplicateAgent);
  }
  let staging: string | undefined;
  let published = false;
  try {
    await mkdir(path, { recursive: true });
    staging = await mkdtemp(join(path, '.omp-create-'));
    // 原生保存负责生成文件格式；它的“先检查再写”不是排他的，因此在同卷暂存后原子发布。
    const candidate = await createAgentsHubDeps(staging, settings, registry, () => extensionRoots)
      .saveAgent('project', { identifier, whenToUse, systemPrompt });
    linkSync(candidate, join(path, `${identifier}.md`));
    published = true;
    unlinkSync(candidate);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new AgentSettingsError(duplicateAgent);
    if (published) throw new AgentSettingsError('子代理已保存，但暂存文件未能移除。请重新读取配置。');
    throw new AgentSettingsError('无法在所选范围新建子代理。');
  } finally {
    if (staging) await rm(staging, { recursive: true, force: true }).catch(() => {
      throw new AgentSettingsError(published ? '子代理已保存，但暂存文件未能移除。请重新读取配置。' : '未能清理新建代理的暂存目录。');
    });
  }
  return identifier;
}

/** 执行一次受限设置操作；不创建常驻会话，配置提交后通过原生发现回读。 */
export async function requestAgentSettings(scope: AgentSettingsScope, input: unknown): Promise<AgentSettingsResult> {
  const change = input as AgentSettingsChange | undefined;
  if (!change || !['read', 'generate', 'create', 'edit', 'delete', 'toggle', 'override', 'role'].includes(change.type)) {
    throw new AgentSettingsError(invalidInput);
  }
  if (change.type === 'generate' && !scope.allowGeneration) throw new AgentSettingsError('未启用模型生成，请手动填写。');
  const { cwd, agentDir } = await canonicalSettingsRoots(scope.cwd, scope.agentDir);
  setAgentDir(agentDir);
  setCommandConfigValuesEnabled(false);
  setDisabledProviders(['omp-plugins', 'claude-plugins']);
  const paths = await checkAgentSettingsPaths(cwd, agentDir);
  // 先加载只读设置，避免浏览或预检损坏配置时触发 SDK 迁移。
  let settings = await Settings.loadReadOnly({ cwd, agentDir });
  const auth = await AuthStorage.create(getAgentDbPath(agentDir));
  try {
    const registry = new ModelRegistry(auth, join(agentDir, 'models.yml'), {
      settings, fetch: () => Promise.reject(new Error('设置禁止联网发现模型。')),
    });
    await auth.credentials.reload();
    await registry.refresh('offline');
    if (registry.getError()) throw new AgentSettingsError('模型配置加载失败。');
    if (change.type === 'generate') {
      return { draft: await generateSettingsDraft(settings, registry, change.description) };
    }
    let hub = createAgentsHubDeps(cwd, settings, registry, () => extensionRoots);
    const definitions = createDefinitionStore(cwd, agentDir);
    const discovered = await hub.loadAgents();
    let selected: NativeAgent | undefined;
    let created: string | undefined;
    if (change.type === 'edit' || change.type === 'delete') {
      selected = discovered.find(agent => agent.name === change.name);
      if (!selected) throw new AgentSettingsError('原定义已变化，请重新发现配置。');
      await definitions.change(selected, change);
    } else if (change.type === 'create') {
      created = await saveNewAgent(settings, registry, change, cwd, agentDir, paths);
    } else if (change.type === 'toggle' || change.type === 'override' || change.type === 'role') {
      ({ settings, hub } = await saveOverrides(settings, registry, hub, cwd, agentDir, discovered, change));
    }
    let snapshot: AgentSettingsSnapshot;
    try {
      if (selected || created) await refreshAgentDiscovery(cwd, extensionRoots);
      const agents = change.type === 'read' ? discovered : await hub.loadAgents();
      const current = buildSessionModelScope(hub.browserSource, registry, []);
      if (current.error) throw new AgentSettingsError('模型配置加载失败。');
      const task = taskLayer(settings);
      const chatModels = new Set(current.items.map(item => item.model));
      snapshot = {
        agents: await Promise.all(agents.map(async agent => ({
          ...summarizeAgent(hub, agent, task),
          inherited: agent.source === 'project' && agent.filePath && relative(paths.project, dirname(agent.filePath)) ? true : undefined,
          definition: await definitions.describe(agent),
        }))),
        models: current.availableItems.map(item => ({
          ...modelSummary(item.model, settings, registry.modelsDbPath),
          roleOnly: !chatModels.has(item.model) || undefined,
        })),
        roles: visibleRoles(hub).map(id => {
          const assignment = current.roles[id];
          const level = assignment?.thinkingLevel;
          const info = hub.browserSource.getRoleInfo(id);
          return { id, ...(info.section === 'kind' && { kindOnly: true }), global: settings.getGlobalModelRole(id), project: settings.getProjectModelRole(id),
            source: settings.getModelRoleSource(id),
            allowedModels: current.availableItems.filter(({ model }) => info.accepts(model)).map(({ model }) => `${model.provider}/${model.id}`),
            resolved: assignment && `${assignment.model.provider}/${assignment.model.id}${level && level !== 'inherit' ? `:${level}` : ''}` };
        }),
        projectAgentsPath: paths.project, userAgentsPath: paths.user,
      };
    } catch (error) {
      if (change.type === 'read') throw error;
      const operation = selected ? '原文件已变更' : '配置已保存';
      throw new AgentSettingsError(`${operation}，但重新发现失败。请重新读取，不要重复提交。`);
    }
    if (change.type === 'delete') {
      const current = snapshot.agents.find(agent => agent.name === change.name);
      const source = current && { user: '全局', bundled: '内置', project: '项目' }[current.source];
      snapshot.notice = source ? `已删除原定义，当前使用同名${source}定义。` : `已删除 ${change.name}，不再注册。`;
    } else if (change.type === 'edit') {
      const current = snapshot.agents.find(agent => agent.name === change.name);
      if (!current || current.filePath !== selected?.filePath || current.source !== selected?.source) {
        snapshot.notice = '已修改原文件，但该定义未生效，请重新发现配置。';
      }
    } else if (change.type === 'create') {
      const current = snapshot.agents.find(agent => agent.name === created);
      if (!current) throw new AgentSettingsError('子代理已保存，但未能从原生发现结果中回读。');
      if (current.source !== change.scope) snapshot.notice = '全局子代理已保存；当前项目同名定义优先生效。';
    } else if (change.type === 'toggle' || change.type === 'override') {
      const current = snapshot.agents.find(agent => agent.name === change.name);
      const effective = change.type === 'toggle' ? current?.disabled : current?.[overrideKeys[change.property][1]];
      const expected = change.type === 'toggle' ? change.disabled : change.value?.trim();
      if (effective !== expected) snapshot.notice = '全局设置已保存；当前项目配置或原生默认值仍优先生效。';
    }
    return snapshot;
  } catch (error) {
    if (error instanceof AgentSettingsError || error instanceof DefinitionError) throw error;
    throw new AgentSettingsError('无法完成设置操作，请检查所选配置目录。');
  } finally {
    auth.close();
  }
}
