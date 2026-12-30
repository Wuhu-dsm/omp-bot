import type { ConfigurationAPI, Domain, resolveModels, Settings, settingsView } from "./configuration.ts";
import type { BrowseAPI } from "./model-center.ts";
import type { Model, ModelSource } from "./model.ts";

type View = Awaited<ReturnType<typeof settingsView>>;
type Resolved = ReturnType<typeof resolveModels>;
type Registry = InstanceType<ModelSource["ModelRegistry"]>;
type Parsed = { provider: string; id: string; thinkingLevel?: string };
type Context = { chains: Record<string, string[]>; getModelRole(name: string): string | undefined; modelLookup: Registry };

export type FallbackAPI = {
  cfgRetryFallbackChains: {
    get(settings: Settings): Record<string, string[]>;
    override(settings: Settings, chains: Record<string, string[]>): void;
  };
  parseRetryFallbackSelector(raw: string, registry: Registry): Parsed | undefined;
  formatRetryFallbackSelector(model: Model, level?: string): string;
  formatRetryFallbackBaseSelector(selector: Parsed): string;
  parseRetryFallbackWildcard(key: string, known: (provider: string) => boolean): { provider: string; idPrefix?: string };
  isRetryFallbackModelKey(key: string): boolean;
  isRetryFallbackWildcardKey(key: string): boolean;
  getRetryFallbackChains(settings: Settings): Record<string, string[]>;
  resolveRetryFallbackChainKey(context: Context, selector: string, model: Model, roleHint?: string): string | undefined;
  findRetryFallbackCandidates(context: Context, key: string, selector: string, model: Model): Parsed[];
};
export type Owner = { type: "model" | "role" | "provider"; id: string };
type Target = { model: string; effort?: string };
export type Chain = { owner: Owner; targets: Target[] };

// These edges are a ceiling, not a second source of registry identity. A
// metered alternate requires its own Server reservation and cannot be borrowed.
export function authorizedFallbacks(domain: Domain, enabled: boolean): Map<string, string[]> {
  const allowed = new Map<string, string[]>();
  const { grant } = domain;
  if (!enabled || !grant?.fallback) return allowed;
  for (const provider of domain.providers) {
    const approved = provider.models.filter(id => !grant.models || grant.models.includes(id));
    for (const [source, list] of Object.entries(grant.fallback)) {
      if (!approved.includes(source)) continue;
      const targets = list.filter(id => id !== source && approved.includes(id) && grant.limits?.[id] === undefined);
      if (targets.length) allowed.set(source, targets);
    }
  }
  return allowed;
}

function projected(api: ConfigurationAPI, resolved: Resolved, item: Parsed): Target | undefined {
  const actual = resolved.choice.items.find(row => row.provider === item.provider && row.id === item.id);
  const level = item.thinkingLevel;
  if (!actual || level !== undefined && (level === api.AUTO_THINKING || !actual.levels.includes(level))) return;
  return { model: actual.id, effort: level };
}

function availableFor(view: View, resolved: Resolved, source: Model) {
  return (view.permitted.get(source.id) ?? []).flatMap(id =>
    resolved.available.filter(m => m.provider === source.provider && m.id === id));
}

// Project only approved targets into the SDK instance used by this one turn.
// The SDK still chooses the chain key and walks it, including role matching,
// wildcard specificity and effort normalization.
export function turnFallbacks(api: ConfigurationAPI, registry: Registry, view: View, resolved: Resolved,
  source: Model, level?: string, role?: string) {
  const available = availableFor(view, resolved, source);
  const allowedFallbacks = available.map(m => m.id);
  const none = { settings: view.settings, targets: [] as Target[], allowedFallbacks };
  if (!view.fallbackEnabled || !available.length) return none;
  const chains: Record<string, string[]> = Object.create(null);
  for (const [key, entries] of Object.entries(view.desktop.chains)) {
    if (!entries.length) continue;
    chains[key] = entries.flatMap(raw => {
      const parsed = api.parseRetryFallbackSelector(raw, registry);
      const target = parsed && projected(api, resolved, parsed);
      const model = target && available.find(m => m.id === target.model);
      return model ? [api.formatRetryFallbackSelector(model, target?.effort)] : [];
    });
  }
  const raw = api.formatModelString(source);
  const selector = api.formatRetryFallbackSelector(source, level);
  const context = {
    chains: api.getRetryFallbackChains(view.settings.overlay({ "retry.fallbackChains": chains })),
    getModelRole: (key: string) => view.active.getModelRole(key), modelLookup: registry,
  };
  // Match TurnRecovery's live role hint without attaching it to a borrowed model.
  const assigned = role && context.getModelRole(role);
  const hint = assigned && api.resolveModelRoleValue(assigned, resolved.available, { settings: view.active }).model === source
    ? role : undefined;
  let key = api.resolveRetryFallbackChainKey(context, selector, source, hint);
  // Until an explicit chain applies, honor the order in the operator grant.
  // An empty exact entry explicitly removes that default for this model.
  if (!key && !Object.hasOwn(view.desktop.chains, raw)) {
    chains[raw] = available.map(model => api.formatModelString(model));
    context.chains = chains;
    key = api.resolveRetryFallbackChainKey(context, selector, source, hint);
  }
  if (!key) return none;
  const targets = api.findRetryFallbackCandidates(context, key, selector, source).flatMap(candidate => {
    const target = projected(api, resolved, candidate);
    return target && allowedFallbacks.includes(target.model) ? [target] : [];
  });
  if (!targets.length) return none;
  const settings = view.settings.overlay({
    "retry.fallbackChains": chains, "retry.maxRetries": targets.length, "retry.rateLimitWalksChain": true,
  });
  return { settings, targets, allowedFallbacks };
}

export function chainAccess(api: ConfigurationAPI & BrowseAPI, registry: Registry, view: View, resolved: Resolved) {
  const browser = api.createModelBrowserSource(view.active);
  const assigned = api.resolveRoleAssignments(browser, resolved.available, resolved.available);
  const providerKey = (provider: string) => api.formatRetryFallbackBaseSelector({ provider, id: "*" });
  function describe(owner: Owner) {
    const { type, id } = owner;
    if (type === "provider") {
      const primary = resolved.available.filter(m => m.provider === id && view.permitted.has(m.id));
      if (primary.length) return { key: providerKey(id), primary };
      return;
    }
    const role = type === "role" && browser.knownRoleIds.includes(id) ? browser.getRoleInfo(id) : undefined;
    if (type === "role" && (!role || role.hidden || role.section !== "chat")) return;
    const model = type === "model" ? resolved.available.find(m => m.id === id) :
      assigned[id]?.model ?? (id === "default" ? resolved.initial : undefined);
    if (!model || !view.permitted.has(model.id)) return;
    return { key: role ? id : api.formatModelString(model), primary: [model], role };
  }
  function approved(spec: NonNullable<ReturnType<typeof describe>>, target: Target) {
    const { model: id, effort: thinkingLevel } = target;
    const model = resolved.available.find(m => m.id === id);
    if (!model || api.modelKind(model) !== "chat" || spec.role && !spec.role.accepts(model) ||
        !spec.primary.some(m => m.provider === model.provider && view.permitted.get(m.id)?.includes(id)) ||
        !projected(api, resolved, { provider: model.provider, id, thinkingLevel })) return;
    return api.formatRetryFallbackSelector(model, thinkingLevel);
  }
  function stored(key: string): Owner | undefined {
    if (api.isRetryFallbackWildcardKey(key)) {
      const { provider, idPrefix } = api.parseRetryFallbackWildcard(key, id => resolved.available.some(m => m.provider === id));
      if (idPrefix === undefined) return { type: "provider", id: provider };
    } else if (api.isRetryFallbackModelKey(key)) {
      const model = resolved.available.find(m => key === api.formatModelString(m));
      if (model) return { type: "model", id: model.id };
    } else if (api.isValidModelPresetName(key) && key.length <= 64) return { type: "role", id: key };
  }
  return {
    providerKey,
    describe({ owner, targets }: Chain) {
      const spec = describe(owner);
      if (!spec || !Object.hasOwn(view.desktop.chains, spec.key) && Object.keys(view.desktop.chains).length >= 128) return;
      const entries: string[] = [];
      for (const value of targets) {
        const entry = approved(spec, value);
        if (!entry || entries.includes(entry)) return;
        entries.push(entry);
      }
      return { key: spec.key, entries };
    },
    list() {
      const rows: Chain[] = [];
      for (const [key, entries] of Object.entries(view.desktop.chains)) {
        const owner = stored(key), spec = owner && describe(owner);
        if (!owner || !spec) continue;
        const targets = entries.flatMap(raw => {
          const parsed = api.parseRetryFallbackSelector(raw, registry);
          const target = parsed && projected(api, resolved, parsed);
          return target && approved(spec, target) ? [target] : [];
        });
        if (targets.length) rows.push({ owner, targets });
      }
      return rows;
    },
  };
}
