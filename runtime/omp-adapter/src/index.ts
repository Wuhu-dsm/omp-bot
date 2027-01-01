import { planSession, type Config, type SessionSelection } from "./session-setup.ts";
import type { McpAPI, McpCommand } from "./project-mcp.ts";
import { preferences, type PanelAPI, type PreferencesQuery } from "./preferences.ts";
import { commandList, type CommandAPI } from "./command-list.ts";
import { toolInventory } from "./project-tools.ts";
import { resolveModels, settingsView, type ConfigurationAPI, type Domain } from "./configuration.ts";
import type { MaintenanceAPI } from "./maintenance.ts";
import { runTurn, type TurnEvents, type Opened, type RichSDK } from "./turn.ts";
import { mentionProvider, type MentionSDK } from "./mentions.ts";
import { dashboard, type DashboardSDK } from "./dashboard.ts";
import type { DeliveryTask } from "./delivery.ts";
import { predictor, suggestion } from "./suggestion.ts";
import type { ContextMeter } from "./usage.ts";
import { canSelect } from "./entry.ts";
import { applyCurrent, modelCenter } from "./model-center.ts";
import { modelEdit, preview, type Commands, type EditAPI } from "./model-edits.ts";
import { editProviderConfiguration, providerConfiguration, type ProviderChange, type ProviderConfigAPI } from "./provider-config.ts";
import { signIn, type LoginScope, type SignInAPI } from "./sign-in.ts";
import { changeOAuthAccount, guardedOAuthRefresh, type OAuthGrant } from "./personal-oauth.ts";
import { modelAccess, localAuthOptions, type AccountStore, type AuthPool } from "./accounts.ts";
import type { PromptImage } from "./model.ts";
import { dlopen } from "bun:ffi";
import * as fs from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { project, sessionPath, current, type Binding } from "./history.ts";
import type { Agent, Init, Store, SDK } from "./session-types.ts";

// The signed application bundles these same locked exports once, next to
// the native addon. Development imports the corresponding source modules.
function sdkModules(sdkRoot: string) {
  const pkg = join(sdkRoot, "packages/coding-agent");
  const manifest = JSON.parse(fs.readFileSync(join(pkg, "package.json"), "utf8"));
  if (manifest.name !== "@oh-my-pi/pi-coding-agent" || manifest.version !== "19.8.14")
    throw Error("wrong_sdk_version");
  const bundle = join(sdkRoot, "packages/natives/native/sdk.js");
  const entry = fs.existsSync(bundle) ? pathToFileURL(bundle).href : undefined;
  return async <T extends object>(...paths: string[]): Promise<T> => {
    if (entry) return import(entry);
    const modules = await Promise.all(paths.map(path => {
      const file = path.endsWith(".tsx") || path.endsWith(".js") ? path : path + ".ts";
      return import(pathToFileURL(join(pkg, "src", file)).href);
    }));
    return modules.length === 1 ? modules[0] : Object.assign({}, ...modules);
  };
}

function configAPI(load: ReturnType<typeof sdkModules>, menus = false) {
  return load<ConfigurationAPI & Partial<CommandAPI>>(
    "index", "config/all-settings", "thinking/levels", "modes/view-model/overlays/model-picker",
    "config/model-resolver", "config/model-presets", "config/model-selector", "task/settings", "tools/approval",
    "../../ai/src/providers/vision-guard", "../../ai/src/providers/transform-messages", "session/auth-broker-config",
    "session/retry-fallback-chains", "session/settings", "capability/index", "config/resolve-config-value", "config/models-config", "../../catalog/src/models",
    "../../ai/src/providers/github-copilot-headers", "../../catalog/src/wire/github-copilot", "../../catalog/src/compat/auth",
    ...menus ? ["slash-commands/builtin-registry", "extensibility/slash-commands", "extensibility/skills",
      "extensibility/settings", "config/prompt-templates"] : [],
  );
}

async function loginSDK(root: string, quiet = false) {
  const sdk = await sdkModules(root)<SignInAPI>(
    "../../ai/src/registry/oauth/index", "../../catalog/src/compat/auth", "../../catalog/src/wire/github-copilot", "../../ai/src/registry/engine/common",
    "../../catalog/src/models", "../../ai/src/providers/transform-messages",
    "session/auth-storage", "config/settings", "config/model-settings", "config/model-resolver", "modes/view-model/overlays/model-browser",
    ...quiet ? ["config/model-registry", "../../utils/src/logger",
      "../../ai/src/auth/sqlite-credential-store", "session/auth-broker-config"] : [],
  );
  if (quiet) sdk.setTransports({ file: false, console: false });
  return sdk;
}

async function initialize(config: Config) {
  const load = sdkModules(config.sdkRoot);
  const { setInteractiveHost } = await load<{ setInteractiveHost(interactive: boolean): boolean }>("../../utils/src/env");
  setInteractiveHost(true);
  const sdk = await load<SDK>("index");
  const init = await load<Init>("modes/runtime-init");
  const meter = await load<ContextMeter>("session/context-usage-runtime", "session/context-view",
    "ui/overlays/panels/context-viewer.tsx");
  const rich = await load<RichSDK>(
    "atoms/index", "autocomplete/mentions/sources/vcs",
    "utils/file-mentions", "tools/path-utils", "modes/settings",
    "config/prompt-templates", "extensibility/slash-commands", "slash-commands/builtin-registry",
    "extensibility/skills", "modes/skill-command", "utils/image-resize",
    "session/btw-turn", "session/btw-history", "session/btw-inject",
    "session/session-context", "session/date-cwd-reminder",
  );
  const mcp = () => load<McpAPI>("mcp/tool-bridge", "mcp/prompt-args", "autocomplete/mentions/sources/integrations", "autocomplete/mentions/parse", "autocomplete/mentions/scopes");
  // Credential stores own SDK affinity and ranking state. Share one across
  // sessions while each session keeps its own registry and model.
  let pool: { path: string; auth: Promise<AccountStore> } | undefined;
  let oauthSdk: Promise<SignInAPI> | undefined;
  const createAuth = async (database: string, policies: Parameters<AuthPool>[1]) =>
    sdk.AuthStorage.create(database, { ...localAuthOptions(policies), ...guardedOAuthRefresh(
      await (oauthSdk ??= loginSDK(config.sdkRoot, true)), config.agent,
    ) });
  const authPool: AuthPool = async (database, policies) => {
    if (pool && pool.path !== database) throw Error("incompatible_domain");
    pool ??= { path: database, auth: createAuth(database, policies).catch(error => {
      pool = undefined;
      throw error;
    }) };
    const auth = await pool.auth;
    auth.setAccountPolicies(policies);
    return auth;
  };
  return {
    sdk, init, meter, rich, mcp, api: await configAPI(load), authPool,
    async closeAuth() { (await pool?.auth)?.close(); },
    maintenance: () => load<MaintenanceAPI>("session/compaction", "session/context-settings",
      "slash-commands/builtin-lifecycle", "slash-commands/builtin-modes"),
  };
}

const { flock } = dlopen("/usr/lib/libSystem.B.dylib", {
  flock: { args: ["i32", "i32"], returns: "i32" },
}).symbols;
const LOCK_EX = 2,
  LOCK_NB = 4;

export class OmpAdapter {
  static async modelFormatter(root: string) {
    return (await sdkModules(root)<Pick<ConfigurationAPI, "formatModelString">>("config/model-resolver")).formatModelString;
  }

  static async preferences(root: string, domain: Domain, input: PreferencesQuery) {
    const panel = await sdkModules(root)<PanelAPI>(
      "config/settings", "config/all-settings", "config/model-presets", "session/settings", "config/settings-ui", "config/settings-defs",
      "utils/fuzzy", "config/keybindings/key-id", "config/keybindings/keybindings", "tools/builtin-names", "tools/special-tools", "tools/approval",
    );
    const { scratch, ...query } = input;
    if (!scratch) return preferences(panel, domain, query);
    if (!query.edits?.length || query.query !== undefined || query.bindings) throw Error("read_only");
    return preferences(panel, domain, query, async apply => {
      const copy = await panel.Settings.loadIsolated({ agentDir: scratch, cwd: scratch });
      apply(copy);
      await copy.flush();
    });
  }

  static async catalog(root: string, domain: Domain, query?: Commands & { modelOwner?: string }) {
    const load = sdkModules(root);
    if (query?.modelOwner) {
      const { parseModelString } = await load<{ parseModelString(model: string): { provider: string } | undefined }>(
        "config/model-selector");
      return parseModelString(query.modelOwner)?.provider ?? null;
    }
    const sdk = await load<SDK>("index");
    const api = await configAPI(load, !query);
    const view = await settingsView(api, domain);
    const { registry, providers, close } = await modelAccess(sdk, api, domain, view);
    try {
      const repair = query?.change?.action === "assign" && query.change.role === "default";
      const resolved = resolveModels(api, registry, view, {}, repair || !query?.change && !query?.direction);
      if (query) {
        const browser = Object.assign({}, api, await load<EditAPI>(
          "modes/model-browser-source", "modes/view-model/overlays/model-browser",
          "modes/view-model/overlays/model-frontier", "../../catalog/src/types", "../../catalog/src/compat/auth",
          "session/model-controls", "session/model-mention-syntax", "config/model-settings", "../../ai/src/types", "ui/styles/panels/common",
        ));
        applyCurrent(browser, view, resolved, query.edit);
        if (query.selection) {
          // A role pick pins the SDK's resolved slot, including an implicit
          // default. A reset or preset assignment carries no role cursor.
          const cursor = query.edit?.role ? query.edit : undefined;
          return { ...resolveModels(api, registry, view, cursor, true).choice, providers };
        }
        if (query.change || query.direction || query.pick) {
          const result = await modelEdit(sdk, browser, domain, registry, resolved, view, query);
          return result && "items" in result ? { ...result, providers } : result ?? { invalid: true };
        }
        const available = query.preset !== undefined && await preview(sdk, browser, domain, registry, resolved, view,
          { ...query, change: { action: "use", preset: query.preset || undefined } });
        return modelCenter(browser, resolved, view, query, registry, !!available);
      }
      const { choice } = resolved;
      const commands = await commandList(api as CommandAPI, domain, view);
      return { ...choice, providers, commands, automatic: view.automatic, settings: view.inventory,
        preset: view.preset?.preset, roleSource: view.active.getModelRoleProvenance("default") };
    } finally { close(); }
  }

  static async customProviders(root: string, domain: Domain, file: string, change?: ProviderChange, staged?: string) {
    const load = sdkModules(root);
    const api = await load<ProviderConfigAPI>("config/models-config", "config/provider-endpoint-type",
      "utils/atomic-file", "config/model-resolver", "../../ai/src/providers/transform-messages", "../../utils/src/logger");
    api.setTransports({ file: false, console: false });
    if (!change || !staged) return providerConfiguration(api, file);
    const parse = api.parseDocument ?? (await import(pathToFileURL(
      Bun.resolveSync("yaml", join(root, "packages/coding-agent"))).href) as Required<Pick<ProviderConfigAPI, "parseDocument">>).parseDocument;
    const selected = await editProviderConfiguration(api, parse, file, staged, change);
    if (selected.length) {
      const sdk = await load<SDK>("index");
      const config = await configAPI(load);
      const candidate = { ...domain, modelConfig: staged };
      const view = await settingsView(config, candidate);
      const { registry, close } = await modelAccess(sdk, config, candidate, view);
      try {
        const ids = new Set(resolveModels(config, registry, view, {}, true).choice.items.map(model => model.id));
        if (selected.some(id => !ids.has(id))) throw Error("invalid_query");
      } finally { close(); }
    }
    return providerConfiguration(api, staged);
  }

  static async signIn(root: string, scope: LoginScope) {
    return signIn(await loginSDK(root), scope);
  }

  static async changeOAuthAccount(root: string, grant: OAuthGrant,
    store: { database: string; agent: string; workspace: string },
    operation: Parameters<typeof changeOAuthAccount>[3]) {
    const sdk = await loginSDK(root, true);
    return changeOAuthAccount(sdk, grant, { ...store, openCredentials: () => sdk.SqliteAuthCredentialStore.open(store.database) },
      operation);
  }

  static async dashboard(root: string, directory: string, sources: Binding[],
    oauth?: Parameters<typeof dashboard>[3]) {
    const sdk = await sdkModules(root)<DashboardSDK>(
      "ui/overlays/panels/usage-dashboard-model", "session/composer-prediction", "../../stats/src/parser",
      "advisor/transcript-names",
      ...oauth ? ["session/auth-storage", "config/settings", "session/auth-broker-config", "config/model-registry"] : [],
    );
    const authorization = oauth && guardedOAuthRefresh(await loginSDK(root, true), oauth.agent);
    return dashboard(sdk, directory, sources, oauth, authorization);
  }

  static async mentionProvider(root: string, scope: () => Domain) {
    const load = sdkModules(root);
    const api = await load<MentionSDK & SDK>(
      "autocomplete/mentions/index", "autocomplete/mentions/sources/vcs", "utils/fuzzy", "atoms/parse",
      "utils/file-mentions", "autocomplete/mentions/sources/sessions", "internal-urls/router",
      "internal-urls/session-protocol", "internal-urls/completion", "modes/model-browser-source", "index",
      "ui/styles/panels/common",
    );
    const config = await configAPI(load);
    return mentionProvider(api, scope().workspace, async () => {
      const domain = scope();
      const view = await settingsView(config, domain);
      const { registry, close } = await modelAccess(api, config, domain, view);
      try {
        const { available } = resolveModels(config, registry, view);
        return { domain, view, available };
      } finally { close(); }
    });
  }

  static async predictor(root: string, stateDir: string) {
    const { TextPredictor, wordCompletionQuery } = await sdkModules(root)<{
      TextPredictor: new (options: { method: "ngram"; stateDir: string }) => Parameters<typeof predictor>[0];
      wordCompletionQuery: Parameters<typeof predictor>[1];
    }>("../../natives/native/index.js", "modes/view-model/prompt/word-completion");
    return predictor(new TextPredictor({ method: "ngram", stateDir }), wordCompletionQuery);
  }

  reserve(binding: Binding) {
    const path = sessionPath(this.config.sessions, binding);
    const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    if (flock(fd, LOCK_EX | LOCK_NB) !== 0) {
      fs.closeSync(fd);
      throw Error("read_only");
    }
    return () => fs.closeSync(fd);
  }

  private sessions = new Map<string, Opened>();
  private retiring = new Map<string, Promise<void>>();
  get resident() {
    return this.sessions.size;
  }

  private close(store: Store, session?: Agent) {
    // SDK dispose appends session_exit, even after another writer takes the file lock.
    store.seal();
    if (!session) return store.close();
    return session.dispose();
  }

  /** Evict only idle handles. A new prepare for the same file must wait for its old writer to close. */
  trim(pinned: ReadonlySet<string>, limit: number) {
    for (const [id, entry] of this.sessions) {
      if (this.sessions.size <= limit) break;
      if (entry.busy || pinned.has(id)) continue;
      void this.retire(id, entry).catch(() => console.error("session release failed"));
    }
  }
  private retire(id: string, entry: Opened) {
    this.sessions.delete(id);
    const closed = Promise.resolve(entry.mcp?.retire()).finally(() => this.close(entry.store, entry.session))
      .finally(entry.releaseModels).then(() => {
      this.retiring.delete(id);
    });
    // A failed disposal fences future opens of this same conversation.
    this.retiring.set(id, closed);
    return closed;
  }
  private ready?: ReturnType<typeof initialize>;
  constructor(private config: Config) {
    fs.mkdirSync(config.sessions, { recursive: true, mode: 0o700 });
  }

  async prepare(conversation: string, prior: Binding | null, expectedVersion?: string, selection: SessionSelection = {}): Promise<Binding> {
    const { sessions: dir, workspace: cwd } = this.config;
    await this.retiring.get(conversation);
    if (expectedVersion && (!prior || current(sessionPath(dir, prior)) !== expectedVersion))
      throw Error("stale_version");
    const revision = this.config.revision?.();
    const selected = JSON.stringify([revision, selection.model, selection.effort, selection.taskModel, selection.account, selection.edit, selection.aside?.conversation]);
    let cached = this.sessions.get(conversation);
    const reload = !!cached && cached.revision !== revision;
    if (cached && !cached.busy && cached.selected !== selected) {
      await this.retire(conversation, cached);
      cached = undefined;
    }
    if (cached) {
      // Before first authorization a cancelled prepare can leave an unused, unbound handle.
      if (
        cached.invalid ||
        cached.busy ||
        (!prior && cached.issued) ||
        (prior && (prior.sdk !== cached.binding.sdk || prior.file !== cached.binding.file)) ||
        current(sessionPath(dir, cached.binding)) !== cached.version
      )
        throw Error("stale_session");
      this.sessions.delete(conversation);
      this.sessions.set(conversation, cached);
      return cached.binding;
    }
    if (prior) {
      const verified = await project(dir, prior);
      if (expectedVersion && verified.version !== expectedVersion) throw Error("stale_version");
    }
    const runtime = await (this.ready ??= initialize(this.config));
    const { sdk } = runtime;
    const { create, release } = await planSession(runtime, this.config, {
      conversation, selected, selection, revision, reload, issued: !!prior,
      owner: () => this.sessions.get(conversation),
    });
    let session: Agent | undefined, store: Store | undefined;
    try {
      const parent = selection.aside?.binding && !this.sessions.get(selection.aside.conversation)?.busy
        ? selection.aside.binding : undefined;
      const inherited = !prior && parent && (await project(dir, parent)).proof ? parent : undefined;
      store = prior
        ? await sdk.SessionManager.open(sessionPath(dir, prior), dir, undefined, {
            throwIfMissing: true,
            suppressBreadcrumb: true,
          })
        : inherited ? await sdk.SessionManager.forkFrom(sessionPath(dir, inherited), cwd, dir, undefined,
          { trigger: "btw", copyArtifacts: false, suppressBreadcrumb: true, resetInheritedCost: true })
          : sdk.SessionManager.create(cwd, dir);
      await store.ensureOnDisk();
      await store.flush();
      const file = store.getSessionFile();
      if (!file) throw Error("no_session_file");
      const binding = { sdk: store.getSessionId(), file: basename(file) };
      if (
        fs.realpathSync(file) !== fs.realpathSync(sessionPath(dir, binding)) ||
        (prior && (prior.sdk !== binding.sdk || prior.file !== binding.file))
      )
        throw Error("binding_changed");
      const opening = await create(store, binding);
      session = opening.session;
      const item = await opening.activate();
      this.sessions.set(conversation, item);
      return binding;
    } catch (e) {
      try { if (store) await this.close(store, session); } finally { release(); }
      throw e;
    }
  }

  tools(conversation: string) {
    const session = this.sessions.get(conversation)?.session;
    return session ? toolInventory(session) : undefined;
  }

  async mcp(conversation: string, command: McpCommand) {
    const item = this.sessions.get(conversation);
    if (!item?.mcp || item.invalid) {
      if (command.action !== "catalog") throw Error("forbidden");
      return { state: "disabled" as const, servers: [] };
    }
    if (item.busy && command.action !== "catalog") throw Error("busy");
    return item.mcp.request(command);
  }

  revoke(conversation: string, preparing = false) {
    const item = this.sessions.get(conversation);
    if (item?.scope) item.scope.read = false;
    const clear = preparing && item?.session ? item.session.setActiveToolsByName([], { modeSwitch: true }) : undefined;
    return Promise.all([clear, item?.mcp?.retire()]);
  }

  async sentence(conversation: string, turn: string, signal: AbortSignal) {
    const item = this.sessions.get(conversation);
    if (!item || item.busy || item.invalid || item.suggestible !== turn || signal.aborted ||
        current(sessionPath(this.config.sessions, item.binding)) !== item.version) return;
    // One permit per freshly completed main turn, even if a new client reconnects.
    item.suggestible = undefined;
    const source = await sdkModules(this.config.sdkRoot)<Parameters<typeof suggestion>[0]>("session/composer-prediction");
    return suggestion(source, item.session, signal);
  }

  async checkpoint(conversation: string, checkout?: { target: string }, rewind?: string) {
    const item = this.sessions.get(conversation)!;
    const { store } = item;
    if (checkout) {
      const target = store.getEntry(checkout.target);
      if (!target || !canSelect(target)) throw Error("invalid_branch");
      return;
    }
    if (rewind && !store.getBranch().some((e) => e.id === rewind)) throw Error("missing_checkpoint");
    // A completely empty SDK session also needs an unambiguous pre-dispatch position.
    if (store.getLeafId() === null) {
      store.appendCustomEntry("omp-bot.v5.origin");
      await store.flush();
      item.version = current(sessionPath(this.config.sessions, item.binding));
    }
    return store.getLeafId()!;
  }

  steer(conversation: string, id: string, input: string, images?: PromptImage[], chips?: DeliveryTask["chips"],
    replaced?: DeliveryTask["replaced"]) {
    return this.sessions.get(conversation)?.steering?.join(id, input, images, chips, replaced) ?? false;
  }

  async execute(task: DeliveryTask, events: TurnEvents) {
    const item = this.sessions.get(task.conversation);
    if (!item || item.invalid || item.busy) throw Error("not_ready");
    const ready = this.ready;
    return runTurn(item, task, events, {
      sessions: this.config.sessions,
      maintenance: ready && (async () => (await ready).maintenance()),
      parent: () => task.aside && this.sessions.get(task.aside.conversation),
      history: artifacts => item.rich.BtwHistoryStore.open(artifacts, item.binding.sdk),
      offsets: this.config.offsets,
      retire: () => this.retire(task.conversation, item),
    });
  }

  async abort(conversation: string) {
    const item = this.sessions.get(conversation);
    item?.controller?.abort();
    item?.steering?.abort();
    item?.session.abortCompaction();
    item?.session.abortBranchSummary();
    await item?.session.abort();
  }
  async dispose() {
    for (const [id, entry] of this.sessions) await this.retire(id, entry);
    await Promise.allSettled(this.retiring.values());
    await (await this.ready)?.closeAuth();
  }
}
