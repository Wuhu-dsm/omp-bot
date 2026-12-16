/** 桌面会话的创建、恢复和分支共用同一份受限配置，绝不覆写用户设置。 */
import * as path from "node:path";
import { statSync } from "node:fs";
import { lookup } from "@oh-my-pi/pi-coding-agent/config/registry";
import { enumeratePythonRuntimes, resolveExplicitPythonRuntime, settingsPythonEnv } from "@oh-my-pi/pi-coding-agent/eval/py/runtime";
import { ModelRegistry, SessionManager, Settings, createAgentSession, discoverAuthStorage } from "@oh-my-pi/pi-coding-agent";
import { cfgTitleRefreshAfterPrompts, cfgTitleRefreshOnReplan } from "@oh-my-pi/pi-coding-agent/utils/title-settings";
import { cfgAsyncWidgets, cfgLaunchEnabled, cfgSpeechgenEnabled } from "@oh-my-pi/pi-coding-agent/tools/settings";
import { cfgMemoryBackend } from "@oh-my-pi/pi-coding-agent/memory-backend/settings";
import type { SessionInitParams, SessionStateSnapshot } from "@omp-bot/protocol";
import { authorizeArchive } from "./archive-scope.ts";
import { branchSession } from "./desktop-history.ts";
import { openExistingSession } from "./session-entry-target.ts";
import { desktopImageTool } from "./image-generation.ts";
import type { AdapterConfig } from "./sdk-types.ts";
import { SessionToolPolicy } from "./session-tools.ts";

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
  const { cwd, agentDir, requireS15 = false } = config;
  process.env.PI_NO_PTY = "1";
  process.env.PI_NOTIFICATIONS = "off";
  const authStorage = await discoverAuthStorage(agentDir);
  const modelRegistry = new ModelRegistry(authStorage, agentDir && path.join(agentDir, "models.yml"));
  const deferRefresh = params.deferProviderRefresh !== false;
  await modelRegistry.refresh(deferRefresh ? "offline" : "online-if-uncached");
  const { provider, modelId } = params;
  let selectedModel = provider && modelId ? modelRegistry.find(provider, modelId) : undefined;
  if (provider && modelId && !selectedModel && deferRefresh) {
    await modelRegistry.refreshProvider(provider, "online-if-uncached");
    selectedModel = modelRegistry.find(provider, modelId);
  }
  if (provider && modelId && !selectedModel) throw new Error(`未在模型注册表中找到目标模型：${provider}/${modelId}`);

  let sessionManager: SessionManager;
  let migratedUsers: SessionStateSnapshot["migratedUsers"];
  if (params.sessionPath) ({ sessionManager, migratedUsers } = await openExistingSession(params.sessionPath));
  else if (params.ephemeral !== false) sessionManager = SessionManager.inMemory(cwd);
  else {
    const dir = await SessionManager.getDefaultSessionDirAsync(cwd, agentDir);
    sessionManager = params.fork ? await branchSession(params.fork, cwd, dir) : SessionManager.create(cwd, dir);
  }
  const defaults = await Settings.init({ cwd, agentDir });
  const settings = await defaults.cloneForCwd(cwd);
  cfgTitleRefreshOnReplan.override(settings, false);
  cfgTitleRefreshAfterPrompts.override(settings, 0);
  cfgAsyncWidgets.override(settings, false);
  cfgMemoryBackend.override(settings, "off");
  cfgSpeechgenEnabled.override(settings, false);
  if (!requireS15) cfgLaunchEnabled.override(settings, false);
  const missingPython = requireS15 && limitPython(settings, cwd);
  const archive = requireS15 && await authorizeArchive(agentDir, settings);
  const toolPolicy = new SessionToolPolicy(settings, requireS15, archive, missingPython);
  const created = await createAgentSession({
    cwd, agentDir, settings, authStorage, modelRegistry, model: selectedModel, sessionManager,
    autoTitle: !params.sessionPath && !params.fork,
    get appendSystemPrompt() { return toolPolicy.appendPrompt(params.appendSystemPrompt); },
    hasUI: true, enableMCP: false, restrictToolNames: true, disableExtensionDiscovery: true,
    spawns: "", backgroundLifecycle: "externalHost", waitShellJobs: requireS15, timedPromotion: true,
    ...toolPolicy.options(desktopImageTool(settings)),
    ...(archive && { allowedEvalPreludes: ["archive"] }),
    autoApprove: false, disableModelFallback: true, disableServerSideFallback: true, cacheWarming: "off",
  });
  const { session } = created;
  if (selectedModel && (selectedModel.provider !== session.model?.provider || selectedModel.id !== session.model.id)) {
    await session.dispose();
    throw new Error(`无法启用指定模型：${provider}/${modelId}`);
  }
  if (deferRefresh) modelRegistry.refreshInBackground("online-if-uncached");
  return { created, session, modelRegistry, toolPolicy, sessionManager, migratedUsers };
}
