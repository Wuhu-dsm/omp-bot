/** 评审进程内复用 /agents 与 /model；只有显式授权的草稿请求才启动生成会话。 */
import { parseAgentDraft, validNewAgentId } from '../subagent-draft.ts';
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const roles = ['smol', 'slow', 'task', 'advisor'];
const invalidInput = '设置请求无效。';
const duplicateAgent = '此范围内已有同名子代理，未覆盖原定义。';
const overrideKeys = {
  model: ['agentModelOverrides', 'overrideModel'],
  prewalk: ['agentPrewalk', 'prewalkOverride'],
  advisor: ['agentAdvisor', 'advisorOverride'],
};

class SettingsError extends Error {}

function text(value, message = invalidInput) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) throw new SettingsError(message);
  return value.trim();
}

function contains(root, path) {
  const rel = relative(root, path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`);
}

/** 不让 SDK 跟随越出所选根的设置文件、目录链接（包括尚无目标的链接）。 */
async function requireLocalPath(root, path) {
  for (let current = path; current !== root; current = dirname(current)) {
    let info;
    try {
      info = await lstat(current);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      continue;
    }
    if (info.isSymbolicLink()) {
      const actual = await realpath(current).catch(() => undefined);
      if (!actual || !contains(root, actual)) throw new SettingsError('配置链接指向所选范围之外或目标不存在。');
    }
  }
}

/** 原生发现在目录内会跟随 Markdown 链接；读取提示词前先核对其真实位置。 */
async function checkDefinitions(root, dir) {
  await requireLocalPath(root, dir);
  const entries = await readdir(dir, { withFileTypes: true }).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  for (const entry of entries) {
    if (entry.isSymbolicLink() && entry.name.endsWith('.md')) await requireLocalPath(root, join(dir, entry.name));
  }
  return entries;
}

function agentSummary(hub, agent) {
  const { name, description, systemPrompt, source, filePath, tools, disabled, model, thinkingLevel,
    overrideModel, prewalkOverride, advisorOverride } = agent;
  const patterns = hub.effectiveModelPatterns(agent);
  return { name, description, systemPrompt, source, filePath, tools, disabled, model, thinkingLevel,
    overrideModel, prewalkOverride, advisorOverride, patterns, resolved: hub.resolvePatterns(patterns),
    prewalk: hub.effectivePrewalkPattern(agent), advisor: hub.effectiveAdvisorPattern(agent) };
}

/** 在导入 SDK 前校验进程隔离；目录参数只由原型宿主提供，不可由页面指定。 */
export async function openSubagentSettings({ cwd, agentDir, allowGeneration = false }) {
  const env = process.env;
  if (![cwd, agentDir, env.HOME, env.USERPROFILE, env.PI_CODING_AGENT_DIR].every(path => path && isAbsolute(path)) ||
      relative(resolve(env.HOME), resolve(env.USERPROFILE)) || relative(resolve(env.HOME), homedir()) ||
      relative(resolve(agentDir), resolve(env.PI_CODING_AGENT_DIR)) || relative(resolve(cwd), process.cwd())) {
    throw new SettingsError('子代理设置必须在独立的原型进程和配置目录中打开。');
  }
  try {
    return await openNativeSettings(await realpath(cwd), await realpath(agentDir), allowGeneration);
  } catch (error) {
    if (error instanceof SettingsError) throw error;
    throw new SettingsError('无法打开原生子代理设置，请检查所选配置目录。');
  }
}

async function openNativeSettings(cwd, agentDir, allowGeneration) {
  const [dirs, sdk, authSdk, capability, config, configValues, agents, discovery, fields, selectors, browser,
    { modelSummary }, { createDefinitionStore, DefinitionError }, { refreshAgentDiscovery }] =
    await Promise.all([
      import('@oh-my-pi/pi-utils/dirs'),
      import('@oh-my-pi/pi-coding-agent'),
      import('@oh-my-pi/pi-ai/auth-storage'),
      import('@oh-my-pi/pi-coding-agent/capability'),
      import('@oh-my-pi/pi-coding-agent/config'),
      import('@oh-my-pi/pi-coding-agent/config/resolve-config-value'),
      import('@oh-my-pi/pi-coding-agent/modes/agents-hub-deps'),
      import('@oh-my-pi/pi-coding-agent/task/agents'),
      import('@oh-my-pi/pi-coding-agent/discovery/helpers'),
      import('@oh-my-pi/pi-coding-agent/config/model-resolver'),
      import('@oh-my-pi/pi-coding-agent/modes/view-model/overlays/model-browser'),
      import('../model-options.ts'),
      import('../subagent-definitions.ts'),
      import('@oh-my-pi/pi-coding-agent/task/index'),
    ]);
  dirs.setAgentDir(agentDir);
  configValues.setCommandConfigValuesEnabled(false);
  // 评审只发现原生项目、全局与内置代理，不查询外部插件市场。
  capability.setDisabledProviders(['omp-plugins', 'claude-plugins']);
  const extensionRoots = { mode: 'explicit-only', explicit: [], configured: [], configuredLevel: 'user' };
  const scope = { cwd, agentDir };
  const projectDir = dirs.getProjectAgentDir(cwd);
  const modelPath = join(agentDir, 'models.yml');
  const definitions = createDefinitionStore(cwd, agentDir);
  async function checkConfigPaths() {
    const projectAgents = config.findAllNearestProjectConfigDirs('agents', cwd)[0]?.path;
    await Promise.all([
      ...['config.yml', 'config.yaml', 'settings.json', 'agent.db', 'models.yml', 'models.yaml', 'models.db']
        .map(file => requireLocalPath(agentDir, join(agentDir, file))),
      ...['config.yml', 'settings.json', 'agents'].map(file => requireLocalPath(cwd, join(projectDir, file))),
      checkDefinitions(agentDir, join(agentDir, 'agents')),
      projectAgents && checkDefinitions(dirname(dirname(projectAgents)), projectAgents),
    ]);
  }

  // /agents 生成前会无参刷新。只读已配置的模型，不额外向其他供应商发探测请求。
  class ReviewModelRegistry extends sdk.ModelRegistry {
    refresh(_strategy, options) { return super.refresh('offline', options); }

    // 只有草稿会话会选定模型。未验证的思考档位由供应商自行决定，避免额外计费的探测。
    async refreshSelectedModelMetadata(model) {
      return model.thinking?.unverified || model.thinking?.dialectUnverified
        ? { ...model, thinking: undefined, reasoning: false } : model;
    }
  }

  let native;
  async function refresh() {
    await checkConfigPaths();
    if (!native) {
      // 先验证只读加载，避免首次评审时让持久实例迁移损坏的原文件。
      await sdk.Settings.loadReadOnly(scope);
      const settings = await sdk.Settings.loadIsolated(scope);
      // 显式走本地认证存储，不连接 SDK 可选的认证代理。
      const auth = await authSdk.AuthStorage.create(dirs.getAgentDbPath(agentDir));
      try {
        const registry = new ReviewModelRegistry(auth, modelPath, {
          settings, fetch: () => Promise.reject(new Error('评审禁止联网发现模型。')),
        });
        const hub = agents.createAgentsHubDeps(cwd, settings, registry, () => extensionRoots);
        native = { settings, auth, registry, hub };
      } catch (error) {
        auth.close();
        throw error;
      }
    } else {
      await native.settings.reloadFromDisk();
    }
    await native.auth.credentials.reload();
    await native.registry.refresh('offline');
    if (native.registry.getError()) throw new SettingsError('模型配置加载失败。');
    return native;
  }

  async function snapshot({ settings, registry, hub }, discovered) {
    const current = browser.buildSessionModelScope(hub.browserSource, registry, []);
    if (current.error) throw new SettingsError('模型配置加载失败。');
    return {
      agents: await Promise.all(discovered.map(async agent => ({
        ...agentSummary(hub, agent), definition: await definitions.describe(agent),
      }))),
      models: current.items.map(({ model }) => modelSummary(model, settings, registry.modelsDbPath)),
      roles: roles.map(id => {
        const assignment = current.roles[id];
        const level = assignment?.thinkingLevel;
        return {
          id,
          global: hub.browserSource.getGlobalModelRole(id),
          project: hub.browserSource.getProjectModelRole(id),
          source: hub.browserSource.getModelRoleSource(id),
          resolved: assignment && `${assignment.model.provider}/${assignment.model.id}${level && level !== 'inherit' ? `:${level}` : ''}`,
        };
      }),
    };
  }

  function validateOverride(state, property, value) {
    if (value === null) return undefined;
    const selection = text(value, '请填写模型选择表达式，或使用清除覆盖。');
    if (property !== 'model' && /^(?:on|off|true|false)$/i.test(selection)) return selection;
    const { settings, registry } = state;
    const available = registry.getAvailable();
    const candidates = selectors.resolveConfiguredModelPatterns(selection, settings);
    const result = selectors.resolveModelRoleValue(selection, available, { settings });
    if (!result.model || result.warning) throw new SettingsError('没有可用模型匹配该选择表达式。');
    const matched = candidates[result.matchedPatternIndex];
    const literal = available.some(model => `${model.provider}/${model.id}` === matched || model.id === matched);
    const level = literal ? undefined : selectors.extractExplicitThinkingSelector(matched, settings);
    if (level && level !== 'inherit' && level !== 'auto') {
      const summary = modelSummary(result.model, settings, registry.modelsDbPath);
      if (level === 'off' ? !summary.supportsOff : !summary.efforts.includes(level)) {
        throw new SettingsError('所选模型不支持该思考档位。');
      }
    }
    return selection;
  }

  async function create(hub, change) {
    if (change.scope !== 'project' && change.scope !== 'user') throw new SettingsError(invalidInput);
    const identifier = text(change.identifier, '请填写子代理标识。');
    if (!validNewAgentId(identifier)) {
      throw new SettingsError('子代理标识请用连字符连接 2 至 6 组小写字母或数字，最长 80 个字符。');
    }
    const whenToUse = text(change.whenToUse, '请填写适用场景。');
    const systemPrompt = text(change.systemPrompt, '请填写系统提示词。');
    if (!fields.parseAgentFields({ name: identifier, description: whenToUse })) {
      throw new SettingsError('该标识为原生保留名称，请使用其他标识。');
    }
    const { path } = config.getConfigDirs('agents', {
      cwd, project: change.scope === 'project', user: change.scope === 'user',
    })[0];
    const entries = await checkDefinitions(change.scope === 'project' ? cwd : agentDir, path);
    // SDK 的保存只拒绝同文件名；同层 YAML 声明的相同标识也不能新增。
    for (const entry of entries) {
      if (entry.name.toLowerCase() === `${identifier}.md`) throw new SettingsError(duplicateAgent);
      if (!entry.name.endsWith('.md') || (!entry.isFile() && !entry.isSymbolicLink())) continue;
      const file = join(path, entry.name);
      const body = await readFile(file, 'utf8');
      let definition;
      try { definition = discovery.parseAgent(file, body, change.scope); } catch { /* 无效定义不占用标识。 */ }
      if (definition?.name === identifier) throw new SettingsError(duplicateAgent);
    }
    try {
      await hub.saveAgent(change.scope, { identifier, whenToUse, systemPrompt });
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Agent file already exists:')) throw new SettingsError(duplicateAgent);
      throw new SettingsError('无法在所选范围新建子代理。');
    }
    return identifier;
  }

  async function persist(state, change, discovered) {
    const { settings, hub, registry } = state;
    let verify;
    if (change.type === 'toggle' || change.type === 'override') {
      if (typeof change.name !== 'string' || ['constructor', '__proto__', 'prototype'].includes(change.name) ||
          !discovered.some(agent => agent.name === change.name)) throw new SettingsError('未找到可修改的子代理。');
      if (change.type === 'toggle') {
        if (typeof change.disabled !== 'boolean') throw new SettingsError(invalidInput);
        hub.setAgentDisabled(change.name, { disabled: change.disabled });
        verify = layer => Boolean(layer?.task?.disabledAgents?.includes(change.name)) === change.disabled;
      } else {
        if (!Object.hasOwn(overrideKeys, change.property)) throw new SettingsError(invalidInput);
        const value = validateOverride(state, change.property, change.value);
        hub.setAgentOverride(change.property, change.name, value);
        const [key] = overrideKeys[change.property];
        verify = layer => layer?.task?.[key]?.[change.name] === value;
      }
    } else {
      const { role, scope, value } = change;
      if (!roles.includes(role) || (scope !== 'global' && scope !== 'project')) throw new SettingsError(invalidInput);
      if (value !== null && (typeof value !== 'string' || !registry.getAvailable().some(model =>
        `${model.provider}/${model.id}` === value && hub.browserSource.getRoleInfo(role).accepts(model)))) {
        throw new SettingsError('请选择该角色支持的可用模型。');
      }
      if (scope === 'global') settings.setModelRole(role, value ?? undefined);
      else if (value === null) settings.clearProjectModelRole(role);
      else settings.setProjectModelRole(role, value);
      // SDK 会同时同步 TUI 的运行时选择；这里没有会话，只从持久层解析。
      settings.clearModelRoleOverride(role);
    }
    try {
      await settings.flush();
      await settings.reloadFromDisk();
    } catch {
      settings.cancelPendingSaves();
      native = undefined;
      state.auth.close();
      throw new SettingsError('设置保存或回读失败，请检查所选配置目录。');
    }
    if (verify && !verify(settings.getPersistedGlobalSettings())) {
      throw new SettingsError('全局配置回读未匹配，无法确认保存。');
    }
    if (change.type === 'role') {
      const actual = change.scope === 'project'
        ? settings.getProjectModelRole(change.role) : settings.getGlobalModelRole(change.role);
      if (actual !== (change.value ?? undefined)) throw new SettingsError('角色配置回读未匹配，无法确认保存。');
    }
  }

  async function generate({ hub, settings }, change) {
    if (!allowGeneration) throw new SettingsError('未启用模型生成，请手动填写。');
    const description = text(change.description, '请先描述子代理的职责。');
    if (description.length > 8000) throw new SettingsError('职责描述过长，请精简至 8000 字以内。');
    // 特殊工具不受 toolNames 控制，仅在本次草稿会话关闭，不持久化到共享配置。
    const { cfgDevAutoqa } = await import('@oh-my-pi/pi-coding-agent/tools/settings');
    cfgDevAutoqa.override(settings, false);
    let raw;
    try {
      raw = await hub.generateAgent(description, () => {});
    } catch {
      throw new SettingsError('未能生成草稿，请检查可用模型与连接，或改为手动填写。');
    } finally {
      cfgDevAutoqa.clearOverride(settings);
    }
    const draft = parseAgentDraft(raw);
    if (!draft) throw new SettingsError('模型返回的草稿格式不符合要求，请重新生成或手动填写。');
    return { draft };
  }

  async function changeDefinition(state, change, discovered) {
    const selected = discovered.find(agent => agent.name === change.name);
    if (!selected) throw new SettingsError('原定义已变化，请重新发现配置。');
    await definitions.change(selected, change);
    let result;
    try {
      await refreshAgentDiscovery(cwd, extensionRoots);
      result = await snapshot(state, await state.hub.loadAgents());
    } catch {
      throw new SettingsError('原文件已变更，但重新发现失败。请关闭编辑并重新读取，不要重复提交。');
    }
    const current = result.agents.find(agent => agent.name === change.name);
    if (change.type === 'delete') {
      const source = { user: '全局', bundled: '内置', project: '项目' }[current?.source];
      result.notice = source ? `已删除原定义，当前使用同名${source}定义。` : `已删除 ${change.name}，不再注册。`;
    } else if (current?.filePath !== selected.filePath || current?.source !== selected.source) {
      result.notice = '已修改原文件，但该定义未生效，请重新发现配置。';
    }
    return result;
  }

  // 宿主逐项串行调用；始终重新发现，返回 SDK 真实读取的生效状态。
  async function apply(state, change, discovered) {
    if (change.type === 'generate') return generate(state, change);
    if (change.type === 'edit' || change.type === 'delete') return changeDefinition(state, change, discovered);
    let identifier;
    if (change.type === 'create') {
      identifier = await create(state.hub, change);
    } else if (change.type !== 'read') {
      await persist(state, change, discovered);
    }
    const result = await snapshot(state, change.type === 'read' ? discovered : await state.hub.loadAgents());
    if (change.type === 'create') {
      const created = result.agents.find(agent => agent.name === identifier);
      if (!created) throw new SettingsError('子代理已保存，但未能从原生发现结果中回读。');
      if (created.source !== change.scope) result.notice = '全局子代理已保存；当前项目同名定义优先生效。';
    } else if (change.type === 'toggle' || change.type === 'override') {
      const agent = result.agents.find(agent => agent.name === change.name);
      const effective = change.type === 'toggle' ? agent?.disabled : agent?.[overrideKeys[change.property][1]];
      const expected = change.type === 'toggle' ? change.disabled : change.value?.trim();
      if (effective !== expected) result.notice = '全局设置已保存；当前项目配置或原生默认值仍优先生效。';
    }
    return result;
  }

  return async function request(change) {
    if (!change || !['read', 'generate', 'create', 'edit', 'delete', 'toggle', 'override', 'role'].includes(change.type)) {
      throw new SettingsError(invalidInput);
    }
    let state, discovered;
    try {
      state = await refresh();
      discovered = await state.hub.loadAgents();
    } catch (error) {
      if (error instanceof SettingsError) throw error;
      throw new SettingsError('无法读取模型或子代理配置，请检查所选配置目录。');
    }
    try {
      return await apply(state, change, discovered);
    } catch (error) {
      if (error instanceof SettingsError || error instanceof DefinitionError) throw error;
      throw new SettingsError('无法完成设置操作，请检查所选配置目录。');
    }
  };
}
