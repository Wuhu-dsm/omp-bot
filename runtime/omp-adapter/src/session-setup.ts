import { modelControls } from "./selection.ts";
import { bindSession, resolveModels, settingsView, type ConfigurationAPI, type Domain, type Selection } from "./configuration.ts";
import type { DeliveryTask } from "./delivery.ts";
import { current, sessionPath, type Binding } from "./history.ts";
import { modelAccess, selectAccount, type AuthPool } from "./accounts.ts";
import { localMcp, type McpAPI } from "./project-mcp.ts";
import type { Init, Store, UI, SDK } from "./session-types.ts";
import type { Opened, RichSDK } from "./turn.ts";
import type { ContextMeter } from "./usage.ts";

export type Config = {
  inventoryChanged?: (conversation: string) => void;
  revision?: () => string;
  sdkRoot: string;
  workspace: string;
  agent: string;
  sessions: string;
  oauthDatabase?(): string | undefined;
  modelConfig?(): string | undefined;
  offsets: (sdk: string, hint: string) => void;
};

type Services = {
  sdk: SDK;
  init: Init;
  api: ConfigurationAPI;
  rich: RichSDK;
  meter: ContextMeter;
  mcp(): Promise<McpAPI>;
  authPool: AuthPool;
};
export type SessionSelection = Selection & Pick<DeliveryTask, "aside" | "chips" | "edit">;
type Attempt = {
  conversation: string;
  selected: string;
  revision?: string;
  selection: SessionSelection;
  reload: boolean;
  issued: boolean;
  owner(): Opened | undefined;
};

// Resolve one selection before opening a store. Return the created session
// before initialization so the adapter can dispose it even if activation fails.
export async function planSession(runtime: Services, config: Config, attempt: Attempt) {
  const { sdk, init, rich, meter, api, mcp } = runtime;
  const { sessions: dir, workspace: cwd, agent: agentDir } = config;
  const { conversation, selected, revision, selection, reload } = attempt;
  const domain: Domain = {
    workspace: cwd, agent: agentDir, oauthDatabase: config.oauthDatabase?.(), modelConfig: config.modelConfig?.(),
  };
  const viewSettings = await settingsView(api, domain);
  const { registry: modelRegistry, close: release } = await modelAccess(sdk, api, domain, viewSettings, runtime.authPool);
  let resolved: ReturnType<typeof resolveModels>;
  try {
    resolved = resolveModels(api, modelRegistry, viewSettings, selection);
    if (!resolved.model) throw Error("not_configured");
  } catch (error) {
    release();
    throw error;
  }
  const authorized = () => config.revision?.() === revision;

  async function create(store: Store, binding: Binding) {
    // The live SDK store is authoritative for the selected branch. A pending
    // session edit supersedes it, while a one-turn model never changes roles.
    if (!selection.aside && selection.edit?.model !== "") {
      const edit = selection.edit?.session;
      const preset = edit !== undefined ? edit : store.getModelPreset();
      if (preset !== undefined) {
        bindSession(viewSettings, preset);
        resolved = resolveModels(api, modelRegistry, viewSettings, selection);
      }
    }
    if (!resolved.model) throw Error("not_configured");
    const { model, effort } = resolved;
    const settings = viewSettings.settings;
    const acceptsImages = (id?: string) => resolved.choice.items.some(item => item.id === id && item.vision);
    if (selection.taskModel) {
      const item = resolved.choice.items.find(item => item.id === selection.taskModel);
      if (selection.aside || !item?.selector) throw Error("not_configured");
      const overrides = api.cfgTaskAgentModelOverrides;
      overrides.override(settings, { ...overrides.get(settings), task: item.selector });
    }
    const result = await sdk.createAgentSession({
      cwd,
      agentDir,
      sessionManager: store,
      modelRegistry,
      model,
      thinkingLevel: effort,
      agentRegistry: new sdk.AgentRegistry(),
      agentId: "v5-" + conversation,
      ...(selection.aside?.binding && { providerSessionId: selection.aside.binding.sdk }),
      hasUI: true, allowSessionModelFallback: true, settingsApproval: true, tuiTranscript: true,
      backgroundLifecycle: "interactive" as const, autoTitle: true, deferHintCompression: true,
      deferInteractiveStartupWork: true,
      settings,
    });
    const session = result.session;
    const external = result.mcpManager && !selection.aside
      ? localMcp(await mcp(), result.mcpManager, session, authorized, () => config.inventoryChanged?.(conversation))
      : undefined;

    async function activate() {
      await selectAccount(session, model.provider, selection.account);
      const item: Opened = {
        releaseModels: release,
        controls: !selection.aside ? modelControls(api, session, store, resolved, viewSettings, selection.edit) : undefined,
        selected, revision, session, rich, meter, mcp: external, inject: viewSettings.get("btw.inject") === true,
        scope: { cwd, agent: agentDir, git: viewSettings.get("git.enabled") !== false,
          admitImages: () => acceptsImages(session.model && resolved.modelId(session.model)),
          permitsModel: selector => !!api.resolveModelRoleValue(selector, resolved.available, { settings: viewSettings.active }).model,
          mcp: external, read: viewSettings.readWithoutApproval },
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
          if (!authorized()) return "deny";
          const choices = api.approvalChoiceLabels(prompt);
          const grants = prompt.grants?.map(({ label, alwaysLabel }) => ({
            label, decision: String(choices.indexOf(label)), alwaysLabel, alwaysDecision: String(choices.indexOf(alwaysLabel)),
          }));
          const response = await item.approve?.(prompt.full, options?.toolCallId, options?.signal, !!prompt.session, grants);
          if (options?.signal?.aborted || !authorized()) return "deny";
          const grant = grants?.find(row => response === row.decision || response === row.alwaysDecision);
          return grant ? api.approvalAnswerForChoice(prompt, choices[Number(response)]) :
            api.acceptedApprovalAnswer(prompt, response) ?? "deny";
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
      if (reload) await session.reloadContext(false);
      await store.flush();
      item.version = current(sessionPath(dir, binding));
      if (item.invalid) throw Error("unsafe_session");
      return item;
    }
    return { session, activate };
  }

  return { viewSettings, create, release };
}
