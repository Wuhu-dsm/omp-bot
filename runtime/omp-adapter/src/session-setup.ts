import { turnFallbacks } from "./fallbacks.ts";
import { advisorControl } from "./advisor.ts";
import { modelControls } from "./selection.ts";
import { bindSession, resolveModels, settingsView, type ConfigurationAPI, type Domain, type Permission, type Selection } from "./configuration.ts";
import type { DeliveryTask } from "./delivery.ts";
import { current, sessionPath, type Binding } from "./history.ts";
import { configuredRoute, modelAccess, oauthAccountId, storedDispatchKey, selectAccount, type PersonalAuthPool } from "./accounts.ts";
import { bindPrediction, bindProvider, privateChat, projectTransport, type ModelTarget } from "./model.ts";
import { copilotLogin } from "./sign-in.ts";
import type { LanguageAPI } from "./project-diagnostics.ts";
import { localMcp, type McpAPI } from "./project-mcp.ts";
import type { ReadSDK } from "./project-tools.ts";
import review from "./review-hook.ts";
import { providerProjection, type AsideView } from "./rich-input.ts";
import type { Init, Store, UI, SDK } from "./session-types.ts";
import type { Opened, RichSDK } from "./turn.ts";
import type { ContextMeter } from "./usage.ts";

// Previews and sign-in sessions never load extensions, tools, or project prompts.
// User sessions keep the SDK defaults for discovery, instructions and tools.
export function isolatedSessionOptions(project = false) {
  return {
    ...!project && { skills: [], contextFiles: [], promptTemplates: [], slashCommands: [] },
    bindProcessState: false, cacheWarming: "off" as const, disableExtensionDiscovery: true,
    enableMCP: false, enableLsp: false, skipPythonPreflight: true, spawns: "",
    customTools: [], toolNames: [], restrictToolNames: true,
  };
}

export type Config = {
  project?: boolean;
  authorization?: () => Permission;
  diagnosticRunner?: string;
  inventoryChanged?: (conversation: string) => void;
  revision?: () => string;
  sdkRoot: string;
  workspace: string;
  agent: string;
  sessions: string;
  model: ModelTarget;
  offsets: (sdk: string, hint: string) => void;
};

type Services = {
  sdk: SDK;
  init: Init;
  api: ConfigurationAPI;
  rich: RichSDK;
  meter: ContextMeter;
  makeManager(cwd: string): Promise<object>;
  read(): Promise<ReadSDK>;
  mcp(): Promise<McpAPI>;
  language(): Promise<LanguageAPI>;
  personalAuth: PersonalAuthPool;
};
export type SessionSelection = Selection & Pick<DeliveryTask, "aside" | "chips" | "edit">;
type Attempt = {
  conversation: string;
  selected: string;
  revision?: string;
  selection: SessionSelection;
  guarded: boolean;
  reload: boolean;
  issued: boolean;
  installDiscovery(release: () => void): void;
  owner(): Opened | undefined;
  legacyTool?: object;
  approvedCommand: string;
};

// Resolve one selection before opening a store. Return the created session
// before initialization so the adapter can dispose it even if activation fails.
export async function planSession(runtime: Services, config: Config, attempt: Attempt) {
  const { sdk, init, rich, meter, api, mcp } = runtime;
  const { sessions: dir, workspace: cwd, agent: agentDir } = config;
  const { conversation, selected, revision, selection, guarded, reload, approvedCommand, legacyTool } = attempt;
  const target = config.model;
  const policy = config.authorization?.();
  const grant = guarded || selection.aside ? { ...policy, memory: false, reviewHook: false, advisor: undefined } : policy;
  const agent = !!(config.project || target.personal);
  const domain: Domain = {
    workspace: cwd, agent: agentDir, project: agent, grant,
    port: target.port, personal: target.personal, providers: target.providers, oauthDatabase: target.personal ? target.oauthDatabase?.() : undefined,
    modelConfig: target.personal ? target.modelConfig?.() : undefined,
  };
  const viewSettings = await settingsView(api, domain);
  if (agent) {
    // The Runner has a single workspace. Use the original provenance when
    // discovering context files so project names cannot select agent files.
    attempt.installDiscovery(api.initializeWithSettings(viewSettings.active));
  }
  const { registry: modelRegistry, auth, close: release } = await modelAccess(sdk, api, domain, viewSettings, runtime.personalAuth);
  let resolved: ReturnType<typeof resolveModels>;
  try {
    resolved = resolveModels(api, domain, modelRegistry, viewSettings, selection);
    if (!resolved.model || selection.account && !auth.oauth.accounts(resolved.model.provider)
        .some(account => (domain.oauthDatabase ? oauthAccountId(account) : account.accountId) === selection.account)) throw Error("not_configured");
  } catch (error) {
    release();
    throw error;
  }
  const project = !!(agent && (target.personal || resolved.permission));
  let serving: (() => string | undefined) | undefined;
  const authorized = () => config.revision?.() === revision &&
    (!selection.account || !serving || serving() === selection.account);

  async function create(store: Store, binding: Binding) {
    // The live SDK store is authoritative for the selected branch. A pending
    // session edit supersedes it, while a one-turn model never changes roles.
    if ((project || domain.personal) && !selection.aside && selection.edit?.model !== "") {
      const edit = selection.edit?.session;
      const preset = edit !== undefined ? edit : store.getModelPreset();
      if (preset !== undefined) {
        bindSession(viewSettings, preset);
        resolved = resolveModels(api, domain, modelRegistry, viewSettings, selection);
      }
    }
    if (!resolved.model) throw Error("not_configured");
    const { model, effort, permission } = resolved;
    const acceptsImages = (id?: string) => resolved.choice.items.some(item => item.id === id && item.vision);
    const recovery = project && !selection.aside ?
      turnFallbacks(api, modelRegistry, viewSettings, resolved, model, effort,
        selection.edit ? selection.edit.role : store.getLastModelChangeRole({ skipEphemeral: true })) : undefined;
    const settings = recovery?.settings ?? viewSettings.settings;
    if (project) {
      settings.overrideModelRoles({
        default: api.formatModelSelectorValue(api.formatModelString(model)),
      });
    }
    if (selection.taskModel) {
      const item = resolved.choice.items.find(item => item.id === selection.taskModel);
      if (!project || selection.aside || !item?.selector) throw Error("not_configured");
      const overrides = api.cfgTaskAgentModelOverrides;
      overrides.override(settings, { ...overrides.get(settings), task: item.selector });
    }
    const projectMode = target.project && permission ?
      projectTransport(model, permission.endpoint, target.port, authorized,
        recovery?.targets.map(item => item.model),
        !selection.aside && viewSettings.get("retry.enabled") === true) : undefined;
    const configured = configuredRoute(domain, modelRegistry, model.provider);
    const access = target.personal && (permission || domain.oauthDatabase || configured) ? privateChat(model, permission?.endpoint, async () => {
      if (!domain.oauthDatabase && !configured) return { key: await target.key(model) };
      if (config.revision?.() !== revision) throw Error("not_configured");
      const chosen = await storedDispatchKey(modelRegistry, model, binding.sdk, selection.account, configured);
      if (config.revision?.() !== revision) throw Error("not_configured");
      serving = () => chosen.account;
      return copilotLogin(api, model.provider) ? {
        key: chosen.key, baseUrl: api.resolveGitHubCopilotBaseUrl(model.baseUrl, chosen.key),
        redaction: api.parseGitHubCopilotApiKey(chosen.key).accessToken,
      } : { key: chosen.key };
    }, configured) : undefined;
    if (target.personal && !access) throw Error("not_configured");
    const reviewHook = !!project && grant?.reviewHook === true;
    const external = project && !selection.aside && grant?.mcp?.servers.length && config.diagnosticRunner ?
      localMcp(await mcp(), grant, viewSettings, cwd, config.sdkRoot, config.diagnosticRunner,
        () => config.revision?.() === revision, () => config.inventoryChanged?.(conversation)) : undefined;
    const result = await sdk.createAgentSession({
      cwd,
      agentDir,
      sessionManager: store,
      modelRegistry,
      model,
      ...access?.options,
      ...projectMode?.options,
      thinkingLevel: effort,
      agentRegistry: new sdk.AgentRegistry(),
      agentId: "v5-" + conversation,
      ...(project && selection.aside?.binding && { providerSessionId: selection.aside.binding.sdk }),
      ...project ? {
        hasUI: true, allowSessionModelFallback: true, settingsApproval: true, tuiTranscript: true,
        backgroundLifecycle: "interactive" as const, autoTitle: true, deferHintCompression: true,
        ...(grant?.system && { customSystemPrompt: grant.system }),
        ...(grant?.promptFiles && { promptFiles: grant.promptFiles }),
      } : isolatedSessionOptions(),
      settings,
      hasUI: true,
      // The restricted SDK surface only accepts prepared extension factories.
      // Bind this specific code per session. Never expose a path or runtime to a project.
      ...(reviewHook && { preloadedPreparedExtensions: [{
        path: "<inline-0>", resolvedPath: "<inline-0>", factory: review, error: null,
      }] }),
      ...(legacyTool && { allowRestrictedCustomTools: true, customTools: [legacyTool], toolNames: ["read", "bash"] }),
      ...external?.options,
    });
    const session = result.session;

    async function activate() {
      if (domain.oauthDatabase) await selectAccount(session, model.provider, selection.account, oauthAccountId);
      else if (grant?.accounts) {
        await selectAccount(session, model.provider, selection.account);
        serving = () => auth.oauth.identity(model.provider, session.sessionId)?.accountId;
      }
      const view: AsideView = {};
      const projectRequest = providerProjection(rich, store, view, !!project);
      if (!access) bindProvider(session, projectRequest, projectMode?.secure);
      const fallbackChains = api.cfgRetryFallbackChains;
      let originalChains: Record<string, string[]> | undefined;
      const item: Opened = {
        releaseModels: release, serving: () => serving?.(),
        pendingTiers: project ? api.cfgTiers.get(settings) : undefined,
        controls: (project || access) && !selection.aside ? modelControls(api, session, store, resolved, viewSettings, selection.edit) : undefined,
        recall: viewSettings.memory?.url,
        selected, revision, session, rich, meter, view, mcp: external, transport: projectMode, inject: viewSettings.get("btw.inject") === true,
        advisor: target.project && permission?.auxiliary && viewSettings.advisor ?
          advisorControl(api, session, resolved, viewSettings, grant, target.port, authorized) : undefined,
        summary: projectMode && permission?.auxiliary ? { ...projectMode.route, model: model.id } : undefined,
        classification: projectMode && grant?.classification && effort === api.AUTO_THINKING && permission?.auxiliary
          ? { ...projectMode.route, model: model.id, session: binding.sdk } : undefined,
        scope: project ? { cwd, agent: agentDir, reviewHook, git: viewSettings.get("git.enabled") !== false,
          admitImages() {
            if (!acceptsImages(session.model?.id)) return false;
            if (!originalChains && recovery?.targets.some(target => !acceptsImages(target.model))) {
              // TurnRecovery reads these settings again after a rate limit.
              // Keep every existing key, even if no image-capable target remains.
              originalChains = fallbackChains.get(session.settings);
              const filtered: Record<string, string[]> = Object.create(null);
              for (const [key, entries] of Object.entries(originalChains)) {
                filtered[key] = entries.filter(raw => acceptsImages(api.parseRetryFallbackSelector(raw, modelRegistry)?.id));
              }
              fallbackChains.override(session.settings, filtered);
              projectMode?.restrictFallbacks(acceptsImages);
            }
            return true;
          },
          restoreFallbacks() {
            if (originalChains) fallbackChains.override(session.settings, originalChains);
            originalChains = undefined;
          },
          permitsModel: selector => !!api.resolveModelRoleValue(selector, resolved.available, { settings: viewSettings.active }).model,
          mcp: external, read: session.getActiveToolNames().includes("read") &&
          !(viewSettings.get("tools.approval") as Record<string, unknown> | undefined)?.read } : undefined,
        chat: access?.bind(session, projectRequest),
        predict: bindPrediction(session, projectRequest, access?.prediction),
        store,
        binding,
        busy: false,
        invalid: false,
        issued: attempt.issued,
        version: "",
      };
      const invalidate = () => { item.invalid = true; };
      store.onPersistenceNotice(invalidate);
      store.onPersistenceError(invalidate);
      const ui: UI = {
        approve: async (prompt, options) => {
          if (item.project) {
            const id = options?.toolCallId;
            const request = id && item.project.approval(id);
            if (!id || !request || !item.approve || !await request.validate()) return "deny";
            const session = !!prompt.session && request.name === "bash";
            const response = await item.approve(prompt.full, id, options?.signal, session);
            if (response === "deny" || response === "session" && !session ||
                options?.signal?.aborted || !await request.validate()) return "deny";
            return response;
          }
          if (prompt.shellCommand !== undefined && prompt.shellCommand !== approvedCommand) return "deny";
          return item.approve?.(prompt.shellCommand ? "bash\n" + prompt.shellCommand : prompt.full) ?? "deny";
        },
        notify: () => {},
        // The SDK clears its built-in terminal widget during startup. Never
        // accept a widget factory, custom renderer, or another extension.
        setWidget(name, value) {
          if (name !== "autoresearch" || value !== undefined) throw Error("unsupported_widget");
        },
      };
      result.setToolUIContext(ui, true);
      await init.initializeExtensions(session, {
        reportSendError: invalidate,
        reportRuntimeError: invalidate,
        uiContext: ui,
      });
      if (project && reload) await session.reloadContext(false);
      await store.flush();
      item.version = current(sessionPath(dir, binding));
      if (item.invalid) throw Error("unsafe_session");
      external?.bind(session);
      return item;
    }
    return { session, activate };
  }

  return { viewSettings, projectMode: project, create, release };
}
