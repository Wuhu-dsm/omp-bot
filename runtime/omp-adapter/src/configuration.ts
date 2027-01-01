import type { FallbackAPI } from "./fallbacks.ts";
import type { Model, ModelSource } from "./model.ts";
import type { ApprovalAnswer, ApprovalPrompt } from "./session-types.ts";
import type { SignInAPI } from "./sign-in.ts";

export type Setting = {
  id: string;
  readonly default: unknown;
  get(settings: Settings): unknown;
  layered(settings: Settings): unknown;
  provenance(settings: Settings): string;
};
export type Preset = { preset?: string; roles?: Record<string, string | null>; defaultThinkingLevel?: string };
export type Settings = {
  getProvenance(key: Setting): string;
  getGlobalSettings(): { modelPresets?: Record<string, unknown> };
  globalValue(key: Setting): unknown;
  getModelRoleProvenance(role: string): string;
  readonly sessionModelPreset: Preset | undefined;
  getModelRole(role: string): string | undefined;
  getModelRoles(): Record<string, string>;
  grantAuthority(): Settings;
  overlay(overrides?: Record<string, unknown>): Settings;
  overrideModelRoles(roles: Record<string, string | undefined>): void;
  setSessionModelPreset(preset: object | undefined): void;
  previewSessionModelPreset(preset: Preset | undefined): Settings;
};
export type AccountPolicyConfig = { accountPolicies: readonly unknown[]; defaultReservePct: number };
type ApprovalPolicy = "allow" | "deny" | "prompt";
type ApprovalSettings = { approvalMode: string; userPolicies: Record<string, unknown> };
type ApprovalAPI = {
  resolveApprovalFromContext(context: { settings: Settings }): ApprovalSettings;
  resolveApproval(tool: { name: string; approval?: "read" }, args: undefined, mode: string,
    policies: Record<string, unknown>): { policy: ApprovalPolicy; source: string };
  approvalRestrictions(settings: Settings, cwd: string): object | undefined;
};
export type ConfigurationAPI = FallbackAPI & ApprovalAPI & Pick<SignInAPI, "authPolicyFor"> & {
  approvalChoiceLabels(prompt: ApprovalPrompt): string[];
  approvalAnswerForChoice(prompt: ApprovalPrompt, choice: string | undefined): ApprovalAnswer;
  acceptedApprovalAnswer(prompt: ApprovalPrompt, answer: unknown): ApprovalAnswer | undefined;
  ModelsConfigFile: { invalidate(): void };
  setCommandConfigValuesEnabled(enabled: boolean): void;
  cfgTaskAgentModelOverrides: {
    get(settings: Settings): Record<string, string | string[]>;
    override(settings: Settings, next: Record<string, string | string[]>): void;
  };
  loadEffectiveAuthAccountPolicyConfig(scope: { settings: Settings }): Promise<AccountPolicyConfig>;
  applyUnpausedProviders(settings: Settings): void;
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
  cfgRetryFallbackChains: { get(settings: Settings): Record<string, string[]> };
  cfgTiers: { sources: readonly Setting[]; get(settings: Settings): Readonly<Record<string, string | undefined>> };
  defaultSessionModelPreset(settings: Settings): Preset | undefined;
  sessionModelPresetThinkingLevel(settings: Settings): string | undefined;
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
  workspace: string; agent: string; oauthDatabase?: string; modelConfig?: string;
};
const native = /^(?:tui\.|statusLine\.|composer\.|keybindings\.|colorBlindMode$|theme(?:\.|$)|treeFilterMode$|tools\.approvalKeys$)/;

export type SettingsSource = ApprovalAPI & Pick<ConfigurationAPI,
  "Settings" | "orderedSettings" | "defaultSessionModelPreset" | "cfgTiers" | "cfgRetryFallbackChains">;

export async function settingsView(api: SettingsSource, domain: Domain, preview?: (copy: Settings) => void) {
  const { workspace, agent: agentDir } = domain;
  const keys = new Map(api.orderedSettings().map(key => [key.id, key]));
  const active = await api.Settings.loadReadOnly({ cwd: workspace, agentDir });
  preview?.(active);

  const operator = active.grantAuthority();
  const global = active.getGlobalSettings();
  const preset = api.defaultSessionModelPreset(active);
  if (preset) active.setSessionModelPreset(preset);
  const settings = active;
  const get = (id: string) => keys.get(id)?.get(settings);
  const fallbackChains = api.cfgRetryFallbackChains.get(settings);

  const fallbackEnabled = get("retry.modelFallback") === true;
  const approval = api.resolveApprovalFromContext({ settings });
  // Cold discovery can open a file before a tool supplies approval target arguments.
  const read = api.resolveApproval({ name: "read", approval: "read" }, undefined,
    approval.approvalMode, approval.userPolicies);
  const readWithoutApproval = read.policy === "allow" && !api.approvalRestrictions(settings, workspace) &&
    (read.source === "user" || approval.approvalMode !== "always-ask-cached");

  const inventory = Array.from(keys, ([id, key]) => {
    const consumer = native.test(id) ? "terminal" : id === "steeringTarget" ? "aside" : "session";
    // Only SDK declaration defaults are public in the inventory.
    return { id, source: key.provenance(settings), defaultJSON: JSON.stringify(key.default), consumer,
      reason: consumer === "terminal" ? "terminal-only" : undefined,
      reload: consumer === "terminal" ? "none" : "next" };
  });
  return { settings, operator, get, active, global, inventory, fallbackEnabled, fallbackChains,
    preset, readWithoutApproval, automatic: get("steeringTarget") === "aside" };
}

// The SDK owns the full preset and applies current entries by name. Null
// deliberately leaves the configured preset, whereas undefined inherits it.
export function bindSession(view: Awaited<ReturnType<typeof settingsView>>, value: Preset | null | undefined) {
  if (value === undefined) return;
  view.preset = value ?? undefined;
  view.active.setSessionModelPreset(view.preset);
}

type Registry = InstanceType<ModelSource["ModelRegistry"]>;
export function resolveModels(api: ConfigurationAPI, registry: Registry,
  view: Awaited<ReturnType<typeof settingsView>>, selection: Selection = {}, directoryOnly = false) {
  const modelId = (model: Model) => api.formatModelString(model);
  const available = api.filterAvailableModelsByEnabledPatterns(
    registry.getAvailable(), view.get("enabledModels") as string[], view.active);
  const pattern = view.settings.getModelRole("default");
  const role = api.resolveModelRoleValue(pattern, available, { settings: view.active });
  // The SDK can no longer resolve a saved role once its account is
  // withdrawn. A directory still lists the remaining authorized candidates,
  // but never silently promotes one of them to the missing selection.
  if (pattern && !role.model && !directoryOnly && !selection.model) throw Error("not_configured");
  const initial = role.model ?? (pattern ? undefined : api.pickDefaultAvailableModel(available));
  const selected = selection.model ? api.resolveModelRoleValue(selection.model, available, { settings: view.active }).model : initial;
  const imagesBlocked = view.get("images.blockImages") === true;
  const items = available.map(model => {
    const roleLevel = role.model?.id === model.id && role.explicitThinkingLevel ? role.thinkingLevel : undefined;
    const initial = api.newSessionThinkingLevel(model, roleLevel ?? api.sessionModelPresetThinkingLevel(view.active),
      view.get("defaultThinkingLevel") as string);
    const slider = api.thinkingSlider(model, initial);
    const levels = slider.disabled ? [] : slider.steps;
    const defaultLevel = slider.disabled ? undefined : slider.value;
    return { id: modelId(model), provider: model.provider, selector: api.formatModelString(model),
      title: model.name, levels, defaultLevel,
      vision: !imagesBlocked && api.sendsImageInputOnWire(model),
      tools: api.resolveDialect("auto", model) === undefined, context: model.contextWindow };
  });
  const model = selected;
  const item = model && items.find(m => m.id === modelId(model));
  const effort = directoryOnly && !item ? undefined : selection.effort ?? item?.defaultLevel;
  if (selection.model && !model && !directoryOnly) throw Error("not_configured");
  if (effort && !item?.levels.includes(effort)) throw Error("unsupported_effort");
  if (selection.images?.length && !item?.vision) throw Error("attachment_unavailable");
  return { choice: { items, model: item?.id ?? "", effort }, model, effort,
    available, initial, modelId };
}
