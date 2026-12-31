import { authorizedFallbacks, type FallbackAPI } from "./fallbacks.ts";
import { preferenceAllowed, preferenceLayer } from "./preference-layer.ts";
import { lstatSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { personalModelBase, type ChatTransports, type Model, type ModelSource, type ProviderGrant } from "./model.ts";
import { projectMemory } from "./project-memory.ts";

// The host supplies authorization only. Registry data, presets, thinking levels
// and effective settings come from the same pinned SDK in source and in the app.
export type Permission = {
  accounts?: { id: string; provider: string; expiresAt?: number }[];
  models?: string[];
  tools?: string[];
  policies?: Record<string, string>;
  protectedInput?: boolean;
  reviewHook?: boolean;
  commands?: boolean;
  mcp?: { servers: ("alpha" | "beta")[] };
  classification?: boolean;
  advisor?: { provider: string; model: string };
  render?: boolean;
  system?: string;
  promptFiles?: object;
  memory?: boolean;
  limits?: Record<string, number>;
  fallback?: Record<string, string[]>;
};
export type Setting = { id: string; readonly default: unknown; get(settings: Settings): unknown };
export type Preset = { preset?: string; roles?: Record<string, string | null>; defaultThinkingLevel?: string };
export type Settings = {
  getProvenance(key: Setting): string;
  getModelRoleProvenance(role: string): string;
  readonly sessionModelPreset: Preset | undefined;
  getModelRole(role: string): string | undefined;
  getModelRoles(): Record<string, string>;
  grantAuthority(): Settings;
  overlay(overrides?: Record<string, unknown>): Settings;
  setSessionModelPreset(preset: object | undefined): void;
  previewSessionModelPreset(preset: Preset | undefined): Settings;
};
export type AccountPolicyConfig = { accountPolicies: readonly unknown[]; defaultReservePct: number };
export type ConfigurationAPI = FallbackAPI & ChatTransports & {
  cfgTaskAgentModelOverrides: {
    get(settings: Settings): Record<string, string | string[]>;
    override(settings: Settings, next: Record<string, string | string[]>): void;
  };
  loadEffectiveAuthAccountPolicyConfig(scope: { settings: Settings }): Promise<AccountPolicyConfig>;
  AccountPolicies: new (policies: readonly unknown[], reserve: number) => {
    validateUsageCapability(provider: string, canFetchUsage: boolean): void;
  };
  editSessionModelRole(settings: Settings, session: object, role: string, selector?: string): void;
  formatModelSelectorValue(selector: string, level?: string): string;
  formatModelString(model: Pick<Model, "provider" | "id">): string;
  sendsImageInputOnWire(model: Model): boolean;
  resolveDialect(format: "auto", model: Model): string | undefined;
  initializeWithSettings(settings: Settings): () => void;
  Settings: {
    isolated(overrides?: Record<string, unknown>): Settings;
    loadReadOnly(args: { cwd: string; agentDir: string }): Promise<Settings>;
  };
  orderedSettings(): readonly Setting[];
  cfgSampling: { sources: readonly Setting[] };
  cfgTiers: { sources: readonly Setting[]; get(settings: Settings): Readonly<Record<string, string | undefined>> };
  defaultSessionModelPreset(settings: Settings): Preset | undefined;
  sessionModelPresetThinkingLevel(settings: Settings): string | undefined;
  resolveAdvisorRoleSelection(settings: Settings, available: Model[]): { model: Model; thinkingLevel?: string } | undefined;
  filterAvailableModelsByEnabledPatterns(available: Model[], patterns: readonly string[], settings: Settings): Model[];
  pickDefaultAvailableModel(available: Model[]): Model | undefined;
  resolveModelRoleValue(value: string | undefined, models: Model[], opts: { settings: Settings }): {
    model?: Model; thinkingLevel?: string; explicitThinkingLevel: boolean;
  };
  thinkingSlider(model: Model, level?: string): { steps: string[]; value: string; disabled?: string };
  newSessionThinkingLevel(model: Model, role?: string, configured?: string): string | undefined;
  AUTO_THINKING: string;
};
export type Selection = { taskModel?: string; account?: string; model?: string; effort?: string; images?: readonly unknown[] };
export type Domain = {
  workspace: string; agent: string; project?: boolean; grant?: Permission;
  port?: number; personal?: string | true; oauthProvider?: string; providers: ProviderGrant[];
};
export const advisorOptions = { reviewMode: "agent-end", syncBacklog: "strict" } as const;

// Read-only project inputs in addition to the controls that the desktop can edit.
const projectKeys = new Set([
  "modelRoles", "modelPresets", "modelPreset", "cycleOrder", "contextFiles.extra", "providers.anthropic.slowMode",
  "skills.enabled", "skills.ignoredSkills", "skills.manualSkills", "skills.includeSkills",
  "disabledExtensions", "disabledProviders", "enabledModels", "ttsr.disabledRules", "btw.inject",
  "compaction.keepRecentTokens", "compaction.methodOrder", "compaction.reserveTokens",
  "compaction.spotlightTargetTokens", "compaction.summaryMaxTokens",
]);
const native = /^(?:tui\.|statusLine\.|composer\.|keybindings\.|colorBlindMode$|theme(?:\.|$)|treeFilterMode$)/;

export type SettingsSource = Pick<ConfigurationAPI,
  "Settings" | "orderedSettings" | "defaultSessionModelPreset" | "cfgSampling" | "cfgTiers">;
export async function settingsView(api: SettingsSource, domain: Domain, preview?: (copy: Settings) => void) {
  const { workspace, agent: agentDir, project, grant } = domain;
  const keys = new Map(api.orderedSettings().map(key => [key.id, key]));
  const raw = await api.Settings.loadReadOnly({ cwd: project ? workspace : agentDir, agentDir });
  const operator = raw.grantAuthority();
  const base = project ? raw : operator;
  const desktop = await preferenceLayer(api, domain, preview);
  const source = Object.keys(desktop.values).length ? base.overlay(desktop.values) : base;
  const accepted: Record<string, unknown> = {};
  const provenance = new Map<string, string>();
  for (const [name, key] of keys) {
    const enabled = preferenceAllowed(api, domain, key) || (project
      ? projectKeys.has(name) || name.startsWith("magicKeywords.")
      : domain.personal && name === "defaultThinkingLevel");
    if (enabled) {
      const origin = source.getProvenance(key);
      provenance.set(name, origin);
      if (origin !== "default") accepted[name] = key.get(source);
    }
  }
  const authorized = (name: string) => {
    const key = keys.get(name);
    return key && operator.getProvenance(key) !== "default" ? key.get(operator) : undefined;
  };
  const retry = project && authorized("retry.enabled") === true;
  const roots = project && authorized("workspace.additionalDirectories");
  const directories = Array.isArray(roots) ? await Promise.all(roots.map(async name => {
    const path = resolve(workspace, name);
    if (!path.startsWith(workspace + "/") || await realpath(path) !== path || !lstatSync(path).isDirectory())
      throw Error("invalid_project_permissions");
    return path;
  })) : [];
  // Only the operator may grant an alternate. A metered target requires
  // a separate Server reservation and cannot be borrowed by the SDK.
  const permitted = authorizedFallbacks(domain, !!retry && authorized("retry.modelFallback") === true);
  const fallbackEnabled = permitted.size > 0 && desktop.fallbackEnabled;
  const baseDelay = Number(keys.get("retry.baseDelayMs")?.get(operator));
  const policy: Record<string, string> = {};
  const approvals = keys.get("tools.approval");
  if (project && approvals) {
    for (const table of [approvals.get(operator), approvals.get(raw), grant?.policies, desktop.policy]) {
      for (const [name, value] of Object.entries(table ?? {}))
        if (value === "deny" || value === "prompt" && policy[name] !== "deny") policy[name] = value;
    }
  }
  if (grant?.tools?.includes("lsp") && policy.lsp !== "deny") policy.lsp = "prompt";
  if (policy.read) {
    for (const tool of ["grep", "glob", "ast_grep", "lsp"]) if (policy[tool] !== "deny") policy[tool] = policy.read;
  }
  const advisor = project && grant?.advisor && authorized("advisor.enabled") === true ? grant.advisor : undefined;
  const memory = projectMemory(domain);
  const boundary: Record<string, unknown> = !project ? {
    ...(domain.personal && { "retry.enabled": false }),
    "images.noAutoResize": true,
    "tools.approvalMode": "always-ask",
    "tools.approval": { read: "prompt", bash: "prompt" },
  } : {
    "memory.backend": memory ? "hindsight" : "off", "autolearn.enabled": false,
    ...(memory && {
      "hindsight.apiUrl": memory.base, "hindsight.bankId": memory.bank, "hindsight.scoping": "per-project-tagged",
      "hindsight.autoRecall": true, "hindsight.autoRetain": false, "hindsight.mentalModelsEnabled": false,
      "hindsight.mentalModelAutoSeed": false, "hindsight.recallTimeoutMs": 3000,
    }),
    "workspace.additionalDirectories": directories,
    "retry.enabled": !!retry, "retry.maxRetries": 1, "retry.baseDelayMs": Math.max(10, Math.min(baseDelay, 2000)),
    "retry.modelFallback": fallbackEnabled, "retry.fallbackChains": {}, "retry.maxDelayMs": 2000,
    "retry.waitForUsageReset": false,
    "tools.approvalMode": "always-ask", "tools.approval": policy, "tools.commands": !!grant?.commands,
    "mcp.enableProjectConfig": false, "mcp.acpServers": [], "mcp.shared": false, "mcp.notifications": false,
    "mcp.evalNamespaces": false, "mcp.namespaceThreshold": 0, "mcp.builtinTransforms": false,
    "mcp.allowedServers": grant?.mcp?.servers ?? [],
    "astGrep.enabled": grant?.tools?.includes("ast_grep") === true,
    "astEdit.enabled": grant?.tools?.includes("ast_edit") === true,
    "dev.autoqa": false,
    // Project files cannot raise service tiers. Ask each family setting for
    // its operator value, including the SDK's own default.
    ...Object.fromEntries(api.cfgTiers.sources.map(key => [key.id, key.get(operator)])),
    // Require explicit calls, never warm servers or run diagnostics on writes.
    // An explicit read-only lsp call is independently gated below the SDK.
    "lsp.enabled": grant?.tools?.includes("lsp") === true && policy.lsp === "prompt",
    "lsp.lazy": true, "lsp.shared": false, "lsp.projectConfig": false,
    "lsp.localBinaries": false, "lsp.workspaceDiagnostics": false, "lsp.formatOnWrite": false,
    "lsp.diagnosticsOnWrite": false, "lsp.diagnosticsOnEdit": false,
    "edit.mode": keys.get("edit.mode")?.get(operator), "models.offline": true,
    "models.noJudge": true, "models.noSpotlight": true, "prewalk.enabled": false,
    "composer.predictions": false, "images.describeForTextModels": false,
    "launch.enabled": false, "tools.intentTracing": authorized("tools.intentTracing") !== false,
    "tui.renderMermaid": !!grant?.render, "tui.renderSvg": !!grant?.render,
    "tui.autoGraph": "off", "tui.renderEmbeds": false,
    "compaction.idleEnabled": false, "compaction.asyncEnabled": false,
    "skills.enableClaudeProject": false, "skills.enablePiUser": true, "skills.enablePiProject": true,
    "skills.enableAgentsUser": false, "skills.enableAgentsProject": false,
  };
  const preset = project ? api.defaultSessionModelPreset(source) : undefined;
  // SDK runtime overrides outrank a preset on the same layer. Bind on a
  // child so the saved roles apply above desktop defaults, below session edits.
  function bind(base: Settings) {
    if (!project) return base;
    const scoped = base.overlay();
    if (preset) scoped.setSessionModelPreset(preset);
    return scoped;
  }
  const active = bind(source);
  const settings = bind(api.Settings.isolated({ ...accepted, ...boundary }));
  const get = (key: string) => keys.get(key)?.get(settings);
  // Some controls are applied by a separate SDK call, not by AgentSession
  // construction. Keep them out of the session overrides: setting advisor.enabled
  // there would activate it before the primary, role and turn can be checked.
  const external = new Map<string, unknown>();
  if (advisor) {
    external.set("advisor.enabled", undefined);
    external.set("advisor.reviewMode", advisorOptions.reviewMode);
    external.set("advisor.syncBacklog", advisorOptions.syncBacklog);
  }
  if (project) {
    external.set("auth.accountPolicies", undefined);
    external.set("retry.usageReservePct", keys.get("retry.usageReservePct")?.get(operator));
    if (grant?.protectedInput) external.set("secrets.enabled", get("secrets.enabled"));
  }
  const effective = (key: Setting) => external.has(key.id) ? external.get(key.id) : key.get(settings);
  const inventory = Array.from(keys, ([id, key]) => {
    const consumed = provenance.has(id);
    const limited = external.has(id) || !!(project || domain.personal || domain.port) && Object.hasOwn(boundary, id);
    const consumer = consumed ? id === "steeringTarget" ? "aside" : "session" :
      limited ? "policy" : native.test(id) ? "terminal" : "disabled";
    // Only SDK declaration defaults are public. Never return a resolved
    // value, environment text, path or the contents of a user's overrides.
    return { id, source: consumed ? provenance.get(id)! : source.getProvenance(key),
      defaultJSON: JSON.stringify(key.default), consumer,
      reason: limited ? "host-limit" : consumer === "terminal" ? "terminal-only" :
        consumer === "disabled" ? "not-authorized" : undefined,
      reload: consumed || limited ? "next" : "none" };
  });
  return { settings, operator, get, effective, active, desktop, inventory, memory, advisor, fallbackEnabled, permitted, directories, preset, automatic: get("steeringTarget") === "aside" };
}

// The SDK owns the full preset and applies current entries by name. Null
// deliberately leaves the configured preset, whereas undefined inherits it.
export function bindSession(view: Awaited<ReturnType<typeof settingsView>>, value: Preset | null | undefined) {
  if (value === undefined) return;
  view.preset = value ?? undefined;
  view.active.setSessionModelPreset(view.preset);
  view.settings.setSessionModelPreset(view.preset);
}

type Registry = InstanceType<ModelSource["ModelRegistry"]>;
export function resolveModels(api: ConfigurationAPI, domain: Domain, registry: Registry,
  view: Awaited<ReturnType<typeof settingsView>>, selection: Selection = {}, directoryOnly = false) {
  const { grant, project, providers, oauthProvider } = domain;
  const modelId = (model: Model) => domain.personal === true ? api.formatModelString(model) : model.id;
  const authorizedModels: Model[] = [];
  const permissions = new Map<Model, ProviderGrant>();
  if (oauthProvider) {
    authorizedModels.push(...registry.getAvailableForProviders(new Set([oauthProvider]))
      .filter(item => item.provider === oauthProvider && personalModelBase(api, item) && modelId(item).length <= 128));
  } else if (providers.length) {
    const authorized = registry.getAvailableForProviders(new Set(providers.map(provider => provider.id)));
    for (const provider of providers) {
      for (const id of provider.models) {
        if (grant?.models && !grant.models.includes(id)) continue;
        const item = authorized.find(m => m.provider === provider.id && m.id === id);
        if (!item || !provider.endpoint.startsWith(item.baseUrl + "/")) continue;
        if (authorizedModels.some(candidate => candidate.id === id)) throw Error("ambiguous_model");
        authorizedModels.push(item);
        permissions.set(item, provider);
      }
    }
  } else if (!project && domain.port) {
    const matches = registry.getAll().filter(m => m.baseUrl === "http://127.0.0.1:" + domain.port + "/v1");
    if (matches.length === 1) authorizedModels.push(matches[0]!);
  }
  const available = api.filterAvailableModelsByEnabledPatterns(
    authorizedModels, view.get("enabledModels") as string[], view.active);
  // A scoped selector can also synthesize a route. Only the original registry
  // entries whose provider, model and transport were authorized may leave here.
  if (available.some(row => !authorizedModels.includes(row))) throw Error("not_configured");
  // Read the authorized SDK overlay. Private profiles exclude configured
  // roles but may carry an explicit, committed session effort.
  const pattern = view.settings.getModelRole("default");
  const role = api.resolveModelRoleValue(pattern, available, { settings: view.active });
  // The SDK can no longer resolve a saved role once its account is
  // withdrawn. A directory still lists the remaining authorized candidates,
  // but never silently promotes one of them to the missing selection.
  if (pattern && !role.model && !directoryOnly && !selection.model) throw Error("not_configured");
  const initial = role.model ?? (pattern ? undefined : api.pickDefaultAvailableModel(available));
  const selected = selection.model ?? (initial && modelId(initial));
  const imagesBlocked = view.get("images.blockImages") === true;
  const items = available.map(model => {
    const roleLevel = role.model?.id === model.id && role.explicitThinkingLevel ? role.thinkingLevel : undefined;
    const initial = api.newSessionThinkingLevel(model, roleLevel ?? api.sessionModelPresetThinkingLevel(view.active),
      view.get("defaultThinkingLevel") as string);
    const slider = api.thinkingSlider(model, initial);
    const levels = slider.disabled ? [] : slider.steps;
    const defaultLevel = slider.disabled ? undefined : slider.value;
    const label = permissions.get(model)?.label;
    const title = !providers.length && !oauthProvider ? model.id : label ? label + " " + model.name : model.name;
    return { id: modelId(model), provider: model.provider, selector: api.formatModelString(model),
      title, levels, defaultLevel,
      vision: !imagesBlocked && api.sendsImageInputOnWire(model),
      tools: api.resolveDialect("auto", model) === undefined, context: model.contextWindow };
  });
  const model = available.find(m => modelId(m) === selected);
  const item = items.find(m => m.id === selected);
  const effort = directoryOnly && !item ? undefined : selection.effort ?? item?.defaultLevel;
  if (selection.model && !model && !directoryOnly) throw Error("not_configured");
  if (effort && !item?.levels.includes(effort)) throw Error("unsupported_effort");
  if (selection.images?.length && !item?.vision) throw Error("attachment_unavailable");
  return { choice: { items, model: item?.id ?? "", effort }, model, effort, permission: model && permissions.get(model),
    available, initial, modelId };
}
