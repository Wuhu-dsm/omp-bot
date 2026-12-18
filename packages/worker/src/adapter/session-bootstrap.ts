/** 桌面会话的创建、恢复和分支共用同一份受限配置，绝不覆写用户设置。 */
import { statSync } from "node:fs";
import { lookup } from "@oh-my-pi/pi-coding-agent/config/registry";
import { enumeratePythonRuntimes, resolveExplicitPythonRuntime, settingsPythonEnv } from "@oh-my-pi/pi-coding-agent/eval/py/runtime";
import { SessionManager, Settings, createAgentSession } from "@oh-my-pi/pi-coding-agent";
import { resolveSessionModelSelector } from "@oh-my-pi/pi-coding-agent/config/model-resolver";
import { MAX_THINKING_SUFFIX_OPTIONS, parseModelString } from "@oh-my-pi/pi-coding-agent/config/model-selector";
import { EPHEMERAL_MODEL_CHANGE_ROLE } from "@oh-my-pi/pi-coding-agent/session/session-entries";
import { modelKind } from "@oh-my-pi/pi-catalog/types";
import { getAgentDir } from "@oh-my-pi/pi-utils/dirs";
import { cfgTitleRefreshAfterPrompts, cfgTitleRefreshOnReplan } from "@oh-my-pi/pi-coding-agent/utils/title-settings";
import { cfgAsyncWidgets, cfgDevAutoqa, cfgLaunchEnabled, cfgSpeechgenEnabled } from "@oh-my-pi/pi-coding-agent/tools/settings";
import { cfgMemoryBackend } from "@oh-my-pi/pi-coding-agent/memory-backend/settings";
import { cfgEvalToolsEnabled } from "@oh-my-pi/pi-coding-agent/eval/settings";
import { cfgTaskIsolationEnabled, cfgTaskSpeculativeLaunch } from "@oh-my-pi/pi-coding-agent/task/settings";
import type { SessionInitParams, SessionStateSnapshot } from "@omp-bot/protocol";
import { authorizeArchive } from "./archive-scope.ts";
import { branchSession } from "./desktop-history.ts";
import { openExistingSession } from "./session-entry-target.ts";
import { desktopImageTool } from "./image-generation.ts";
import { createDesktopModelRegistry } from "./model-options.ts";
import { SessionModelRegistry } from "./session-models.ts";
import { bindNativeJobs } from "./native-jobs.ts";
import { registerProviderExtensions } from "./provider-extensions.ts";
import { alignSessionAutomaticStickies } from "./provider-priority.ts";
import type { AdapterConfig } from "./sdk-types.ts";
import { SessionToolPolicy } from "./session-tools.ts";
import { advisorToolPolicy } from "./advisor-approval.ts";

/** 不在审批前执行项目提供的 Python。只用原生路径发现排除已知不存在的后端。 */
function limitPython(settings: Settings, cwd: string): boolean {
  const py = lookup("eval.py")!;
  if (!py.get(settings)) return false;
  const interpreter = lookup("python.interpreter")!.get(settings);
  const explicit = typeof interpreter === "string" && interpreter.trim();
  const env = settingsPythonEnv(settings);
  const available = explicit
    ? statSync(resolveExplicitPythonRuntime(explicit, cwd, env).pythonPath, { throwIfNoEntry: false })?.isFile()
    : enumeratePythonRuntimes(cwd, env).length > 0;
  if (!available) py.override(settings, false);
  return !available;
}

/** 只解析目标供应商，不以其他模型静默替代用户选择。 */
export async function openDesktopSession(config: AdapterConfig, params: SessionInitParams) {
  const { cwd, agentDir, requireS2 = false } = config;
  const requireS15 = requireS2 || config.requireS15 === true;
  process.env.PI_NO_PTY = "1";
  process.env.PI_NOTIFICATIONS = "off";
  const defaults = await Settings.init({ cwd, agentDir });
  const settings = await defaults.cloneForCwd(cwd);
  const modelRegistry = await createDesktopModelRegistry(settings, agentDir, undefined, SessionModelRegistry) as SessionModelRegistry;
  modelRegistry.localOnly = Boolean(params.localOnly);
  if (params.trustedProviders?.length) {
    await registerProviderExtensions(modelRegistry, settings, cwd, agentDir ?? getAgentDir(), params.trustedProviders);
  }
  const deferRefresh = params.localOnly || params.deferProviderRefresh !== false;
  await modelRegistry.refresh(deferRefresh ? "offline" : "online-if-uncached");
  const { provider, modelId } = params;
  const restoring = !!(params.sessionPath || (params.ephemeral === false && params.fork));
  let selectedModel;
  let unavailableModel: { provider: string; modelId: string } | undefined;
  let unavailableSelector: string | undefined;
  if (provider && modelId) {
    let candidate = modelRegistry.find(provider, modelId);
    if (!candidate && deferRefresh && !params.localOnly) {
      await modelRegistry.refreshProvider(provider, "online-if-uncached");
      candidate = modelRegistry.find(provider, modelId);
    }
    const kind = candidate && modelKind(candidate);
    if (candidate && (kind === "chat" || kind === "tiny") && modelRegistry.hasConfiguredAuth(candidate)) {
      selectedModel = candidate;
    } else if (restoring) {
      unavailableModel = { provider, modelId };
      unavailableSelector = `${provider}/${modelId}`;
    } else {
      const reason = candidate ? "所选模型不可用" : "未在模型注册表中找到目标模型";
      throw new Error(`${reason}：${provider}/${modelId}，请重新选择`);
    }
  }

  let sessionManager: SessionManager;
  let migratedUsers: SessionStateSnapshot["migratedUsers"];
  if (params.sessionPath) ({ sessionManager, migratedUsers } = await openExistingSession(params.sessionPath));
  else if (params.ephemeral !== false) sessionManager = SessionManager.inMemory(cwd);
  else {
    const dir = await SessionManager.getDefaultSessionDirAsync(cwd, agentDir);
    sessionManager = params.fork ? await branchSession(params.fork, cwd, dir) : SessionManager.create(cwd, dir);
  }
  if (restoring && !selectedModel && !unavailableModel) {
    const entry = sessionManager.getModelBranchView().findLast(entry =>
      entry.type === "model_change" && entry.role !== EPHEMERAL_MODEL_CHANGE_ROLE);
    if (entry?.type === "model_change" && !resolveSessionModelSelector(modelRegistry, entry.model)) {
      const parsed = parseModelString(entry.model, {
        ...MAX_THINKING_SUFFIX_OPTIONS,
        isLiteralModelId: (provider, id) => modelRegistry.find(provider, id) !== undefined,
      });
      if (parsed) {
        const discoverable = !params.localOnly && deferRefresh && modelRegistry.getDiscoveryProviderId(parsed.provider);
        if (discoverable) await modelRegistry.refreshProvider(discoverable, "online-if-uncached");
        if (!discoverable || !resolveSessionModelSelector(modelRegistry, entry.model)) {
          unavailableModel = { provider: parsed.provider, modelId: parsed.id };
          unavailableSelector = entry.model;
        }
      }
    }
  }
  cfgTitleRefreshOnReplan.override(settings, false);
  cfgTitleRefreshAfterPrompts.override(settings, 0);
  if (!requireS2) cfgAsyncWidgets.override(settings, false);
  cfgMemoryBackend.override(settings, "off");
  cfgSpeechgenEnabled.override(settings, false);
  if (!requireS15) cfgLaunchEnabled.override(settings, false);
  const missingPython = requireS15 && limitPython(settings, cwd);
  const archive = requireS15 && await authorizeArchive(agentDir, settings);
  if (requireS2) {
    cfgDevAutoqa.override(settings, false);
    cfgEvalToolsEnabled.override(settings, false);
    cfgTaskIsolationEnabled.override(settings, false);
    cfgTaskSpeculativeLaunch.override(settings, false);
  }
  const toolPolicy = new SessionToolPolicy(settings, requireS15, archive, missingPython, requireS2 ? cwd : undefined, params.computer);
  const created = await createAgentSession({
    cwd, agentDir, settings, authStorage: modelRegistry.authStorage, modelRegistry, model: selectedModel, sessionManager,
    // SDK 不对未命中的显式选择填入首个可用模型；由适配器保留旧选择并拦住请求。
    modelPattern: unavailableSelector, deferInteractiveStartupWork: unavailableSelector !== undefined,
    autoTitle: !params.sessionPath && !params.fork,
    get appendSystemPrompt() { return toolPolicy.appendPrompt(params.appendSystemPrompt); },
    hasUI: true, enableMCP: false, restrictToolNames: true, disableExtensionDiscovery: true,
    advisorToolPolicy: advisorToolPolicy(config.onUiRequest, () => session),
    backgroundLifecycle: "externalHost", waitShellJobs: requireS15, timedPromotion: true,
    ...toolPolicy.options(desktopImageTool(settings)),
    // SDK 每次从原对象读取准入名单，运行中撤权不重建会话。
    get allowedEvalPreludes() { return toolPolicy.evalPreludes; },
    autoApprove: false, disableModelFallback: true, disableServerSideFallback: true,
    cacheWarming: requireS2 ? "streaming" : "off",
  });
  const { session } = created;
  alignSessionAutomaticStickies(modelRegistry.authStorage, settings, session.sessionId);
  if (selectedModel && (selectedModel.provider !== session.model?.provider || selectedModel.id !== session.model.id)) {
    await session.dispose();
    throw new Error(`无法启用指定模型：${provider}/${modelId}`);
  }
  if (requireS2) bindNativeJobs(session);
  if (deferRefresh && !params.localOnly) modelRegistry.refreshInBackground("online-if-uncached");
  return { created, session, modelRegistry, toolPolicy, sessionManager, migratedUsers, unavailableModel };
}
