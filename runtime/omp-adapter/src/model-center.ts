import { chainAccess, turnFallbacks } from "./fallbacks.ts";
import type { Model, ModelSource } from "./model.ts";
import { bindSession, type ConfigurationAPI, type Preset, type resolveModels, type Settings, type settingsView } from "./configuration.ts";

type Item = { id: string; selector: string; provider: string; model: Model };
type Assignments = Record<string, {
  model: Model; thinkingLevel?: string; autoSelected: boolean;
} | undefined>;
type Browser = {
  knownRoleIds: string[];
  cycleOrder: string[];
  mruOrder: string[];
  modelProviderOrder: string[];
  getRoleInfo(role: string): { section: "chat" | "kind"; hidden?: boolean; accepts(model: Model): boolean };
  getModelRole(role: string): string | undefined;
  getModelPresets(): { names: string[]; active?: string };
  compactionPointFor(model: Model): { tokens?: number } | undefined;
  serviceTierFor(model: Model): string | undefined;
};
type Ranking = { roles: Assignments; mruOrder: string[] };
type Scoped = { role: string; model: Model; thinkingLevel?: string; explicitThinkingLevel: boolean };

export type BrowseAPI = {
  MODEL_ROLE_IDS: readonly string[];
  modelMentionSelector(token: string): string;
  splitCliModelSpeed(selector: string, models: Model[]): { base: string; speed?: string };
  getModelMatchPreferences(settings: Settings): object;
  resolveCliModel(input: {
    cliModel: string; modelRegistry: InstanceType<ModelSource["ModelRegistry"]>; availableModels: Model[];
    settings: Settings; preferences: object;
  }): { model?: Model; thinkingLevel?: string; warning?: string; error?: string };
  isValidModelPresetName(name: string): boolean;
  getModelPreset(settings: Settings, name: string): {
    kind: "found"; preset: { modelRoles: Record<string, string | null>; defaultThinkingLevel?: string };
  } | { kind: "missing" | "invalid" };
  sessionModelPresetInEffect(settings: Settings): Preset | undefined;
  unsavedModelPresetWarning(settings: Settings): string | undefined;
  createModelBrowserSource(settings: Settings, tier?: (model: Model) => string | undefined): Browser;
  resolveModelServiceTier(tiers: object, model: Model): string | undefined;
  resolveRoleAssignments(source: Browser, models: Model[], candidates: Model[]): Assignments;
  resolveRoleModelCycle(settings: Settings, models: Model[], current: Model, last: string | undefined,
    order: string[]): { models: Scoped[]; currentIndex: number } | undefined;
  buildBrowserItems(models: Model[]): Item[];
  pickerPrice(model: Model): unknown;
  previewPrice(model: Model): unknown;
  plainText(text: unknown): string;
  buildSearchAffinity(providers: string[], roles: Assignments, recent: string[]): object;
  rankModelItems(query: string, models: Item[], options: Ranking & { affinity: object }): Item[];
  sortModelItems(items: Item[], options: Ranking): void;
  recentBlockLength(items: Item[], roles: Assignments, recent: string[]): number;
  frontierModels(items: Item[], options: { providerOrder: string[] }):
    { id: string; price: number; int: number; routes: string[] }[];
  modelKind(model: Model): string;
  providerDisplayName(provider: string): string;
  MODEL_KINDS: readonly string[];
};

export type BrowserQuery = {
  query?: string; provider?: string; kind?: string; role?: string; selector?: string;
  preset?: string;
  edit?: { model: string; effort?: string; session?: Preset | null; role?: string };
};

type View = Awaited<ReturnType<typeof settingsView>>;
type API = BrowseAPI & ConfigurationAPI;

// A quick selection that hasn't reached its first prompt yet has no SDK
// entry. Rebuild only that pending default, using the same SDK edit path.
export function applyCurrent(api: API, view: View, resolved: ReturnType<typeof resolveModels>, edit: BrowserQuery["edit"]) {
  if (!edit) return;
  if (edit.session !== undefined) return bindSession(view, edit.session);
  if (edit.role) return;
  const selected = resolved.available.find(model => resolved.modelId(model) === edit.model);
  if (!selected) return;
  const selector = api.formatModelSelectorValue(api.formatModelString(selected), edit.effort);
  api.editSessionModelRole(view.active, { setModelPreset: (value: Preset) => bindSession(view, value) }, "default", selector);
}

// The SDK's editor assignment can carry "inherit". Quick picks instead
// use the live cycle entry and the active session's configured effort.
export function roleCycle(api: API, settings: Settings, resolved: ReturnType<typeof resolveModels>,
  edit: BrowserQuery["edit"], source = api.createModelBrowserSource(settings)) {
  const { modelId } = resolved;
  const selected = resolved.available.find(model => modelId(model) === edit?.model);
  const current = selected ?? resolved.model;
  const effort = selected ? edit?.effort ?? resolved.choice.items.find(row => row.id === modelId(selected))?.defaultLevel : resolved.effort;
  const order = source.cycleOrder.filter(role => api.isValidModelPresetName(role) && role.length <= 64 &&
    !source.getRoleInfo(role).hidden && source.getRoleInfo(role).section === "chat");
  const cycle = current && api.resolveRoleModelCycle(settings, resolved.available, current, edit?.role, order);
  return { current, effort, cycle, modelId };
}

function roleRows(api: API, browser: Browser, assigned: Assignments, quick?: ReturnType<typeof roleCycle>) {
  return browser.knownRoleIds.flatMap(id => {
    const info = browser.getRoleInfo(id);
    if (info.hidden || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) return [];
    const role = assigned[id];
    const position = browser.cycleOrder.indexOf(id);
    const entry = quick?.cycle?.models.find(row => row.role === id);
    const slider = entry && api.thinkingSlider(entry.model, entry.explicitThinkingLevel ? entry.thinkingLevel : quick?.effort);
    return [{ id, section: info.section, custom: api.MODEL_ROLE_IDS.includes(id) ? undefined : true,
      automatic: role?.autoSelected ?? !browser.getModelRole(id),
      quick: quick && entry && { model: quick.modelId(entry.model), effort: slider?.disabled ? undefined : slider?.value },
      selector: role && api.formatModelString(role.model), effort: role?.thinkingLevel,
      cycle: position >= 0 ? position + 1 : undefined }];
  });
}

// An unavailable preset may contain private selectors. Project only the
// registered models that the same browser would show for this user.
function presetDetail(api: API, view: View, models: Model[], id: string, available: boolean) {
  const entry = id ? api.getModelPreset(view.active, id) : undefined;
  if (entry && entry.kind !== "found") return { id, available: false, roles: [] };
  const settings = view.active.previewSessionModelPreset(id ? { preset: id } : undefined);
  const source = api.createModelBrowserSource(settings);
  const rows = roleRows(api, source, api.resolveRoleAssignments(source, models, models));
  // Include inherited and automatic rows too. The native draft must never try
  // to reconstruct an omitted role after switching or leaving a preset.
  return { id, available, effort: entry?.preset.defaultThinkingLevel, roles: rows };
}

// Same resolution path as switchModelTui. Explicit provider lookups in
// resolveCliModel can return an entry outside the preferred model pool.
function match(api: API, settings: Settings, registry: InstanceType<ModelSource["ModelRegistry"]>,
  resolved: ReturnType<typeof resolveModels>, selector: string) {
  const { available, choice, modelId } = resolved;
  const { base, speed } = api.splitCliModelSpeed(api.modelMentionSelector(selector), available);
  if (speed) return; // A model switch does not authorize a service-tier change.
  const { model, thinkingLevel, error, warning } = api.resolveCliModel({
    cliModel: base, modelRegistry: registry, availableModels: available, settings,
    preferences: api.getModelMatchPreferences(settings),
  });
  if (!model || error || warning) return;
  const row = choice.items.find(item => item.id === modelId(model) && item.provider === model.provider);
  if (!row) return;
  // An absent selector keeps the active effort, including a welcome-page
  // choice that has not acquired a conversation yet.
  if (thinkingLevel === undefined) return { model: row.id };
  const slider = api.thinkingSlider(model, thinkingLevel);
  if (slider.disabled || !row.levels.includes(slider.value)) return;
  return { model: row.id, effort: slider.value };
}

export function modelCenter(api: ConfigurationAPI & BrowseAPI, resolved: ReturnType<typeof resolveModels>,
  view: Awaited<ReturnType<typeof settingsView>>, request: BrowserQuery, registry: InstanceType<ModelSource["ModelRegistry"]>,
  presetAvailable = false) {
  const { available, choice, modelId } = resolved;
  // A provider filter may hide the source model but its effort still applies.
  const efforts = new Set(choice.items.flatMap(row => row.levels));
  const tiers = api.cfgTiers.get(view.settings);
  const browser = api.createModelBrowserSource(view.active, model => api.resolveModelServiceTier(tiers, model));
  const assigned = api.resolveRoleAssignments(browser, available, available);
  const { mruOrder, modelProviderOrder } = browser;
  const quick = roleCycle(api, view.active, resolved, request.edit, browser);
  const roles = roleRows(api, browser, assigned, quick);
  const currentRole = quick.cycle?.models[quick.cycle.currentIndex]?.role;
  if (request.role && (!api.isValidModelPresetName(request.role) || browser.getRoleInfo(request.role).hidden))
    throw Error("unknown_role");
  const accepts = request.role && browser.getRoleInfo(request.role).accepts;
  let items = api.buildBrowserItems(available.filter(m =>
    (!accepts || accepts(m)) && (!request.provider || m.provider === request.provider) &&
    (!request.kind || api.modelKind(m) === request.kind)));
  const ranking = { roles: assigned, mruOrder };
  api.sortModelItems(items, ranking);
  if (request.query) {
    const affinity = api.buildSearchAffinity(modelProviderOrder, assigned, mruOrder);
    items = api.rankModelItems(request.query, items, { ...ranking, affinity });
  }
  const recent = request.query ? 0 : api.recentBlockLength(items, assigned, mruOrder);
  const points = api.frontierModels(items, { providerOrder: modelProviderOrder })
    .map(({ id, price, int, routes }) => ({ selector: id, price, intelligence: int, routes }));
  const chains = chainAccess(api, registry, view, resolved);
  const presets = browser.getModelPresets();
  const names = presets.names.filter(id => id.length <= 64 && api.isValidModelPresetName(id));
  const edited = api.unsavedModelPresetWarning(view.active) ? api.sessionModelPresetInEffect(view.active)?.preset : undefined;
  return {
    roles, currentRole, recent, kinds: api.MODEL_KINDS, points,
    match: request.selector ? match(api, view.active, registry, resolved, request.selector) : undefined,
    modified: edited && names.includes(edited) ? edited : undefined,
    detail: request.preset !== undefined && (!request.preset || names.includes(request.preset)) ?
      presetDetail(api, view, available, request.preset, presetAvailable) : undefined,
    chains: chains.list(),
    fallbackEnabled: view.permitted.size ? view.fallbackEnabled : undefined,
    presets: names, active: names.includes(presets.active ?? "") ? presets.active : undefined,
    deletable: names.filter(id => Object.hasOwn(view.desktop.values.modelPresets ?? {}, id)),
    items: items.map(({ selector, model }) => {
      const row = choice.items.find(item => item.id === modelId(model) && item.provider === model.provider)!;
      const { cost } = model;
      const missing = row.levels.length ? [...efforts].filter(level => !row.levels.includes(level)) : [];
      const clamped = missing.length ?
        Object.fromEntries(missing.map(level => [level, api.thinkingSlider(model, level).value])) : undefined;
      const recovery = turnFallbacks(api, registry, view, resolved, model, row.defaultLevel, request.edit?.role);
      return {
        accepted: roles.filter(role => browser.getRoleInfo(role.id).accepts(model)).map(role => role.id),
        providerTitle: api.providerDisplayName(model.provider),
        providerPattern: recovery.allowedFallbacks.length ? chains.providerKey(model.provider) : undefined,
        ...row, selector, clamped, kind: api.modelKind(model), input: model.input, maximum: model.maxTokens ?? undefined,
        priceLabel: api.plainText(api.pickerPrice(model)),
        priceDetail: api.plainText(api.previewPrice(model)),
        compact: browser.compactionPointFor(model)?.tokens, speed: model.tps ?? undefined,
        intelligence: model.int ?? undefined, tier: browser.serviceTierFor(model),
        cost: cost && { input: cost.input, output: cost.output, cacheRead: cost.cacheRead, cacheWrite: cost.cacheWrite },
        fallbacks: recovery.targets.length ? recovery.targets : undefined,
        allowedFallbacks: recovery.allowedFallbacks.length ? recovery.allowedFallbacks : undefined,
      };
    }),
  };
}
