import type { ConfigurationAPI, resolveModels, Settings, settingsView } from "./configuration.ts";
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

function projected(api: ConfigurationAPI, resolved: Resolved, item: Parsed): Target | undefined {
  const id = api.formatModelString(item);
  const actual = resolved.choice.items.find(row => row.id === id);
  const level = item.thinkingLevel;
  if (!actual || level !== undefined && (level === api.AUTO_THINKING || !actual.levels.includes(level))) return;
  return { model: actual.id, effort: level };
}

// Display the chain selected by the SDK from the same settings used at runtime.
export function modelFallbacks(api: ConfigurationAPI, registry: Registry, view: View, resolved: Resolved,
  model: Model, level?: string, role?: string) {
  if (!view.fallbackEnabled || view.get("retry.enabled") !== true) return [];
  const context = {
    chains: api.getRetryFallbackChains(view.settings),
    getModelRole: (name: string) => view.settings.getModelRole(name), modelLookup: registry,
  };
  const selector = api.formatRetryFallbackSelector(model, level);
  const key = api.resolveRetryFallbackChainKey(context, selector, model, role);
  return key ? api.findRetryFallbackCandidates(context, key, selector, model).flatMap(candidate => {
    const target = projected(api, resolved, candidate);
    return target ? [target] : [];
  }) : [];
}

export function chainAccess(api: ConfigurationAPI & BrowseAPI, registry: Registry, view: View, resolved: Resolved) {
  const browser = api.createModelBrowserSource(view.active);
  const assigned = api.resolveRoleAssignments(browser, resolved.available, resolved.available);
  const providerKey = (provider: string) => api.formatRetryFallbackBaseSelector({ provider, id: "*" });
  function describe(owner: Owner) {
    const { type, id } = owner;
    if (type === "provider") {
      const primary = resolved.available.filter(m => m.provider === id);
      if (primary.length) return { key: providerKey(id), role: undefined };
      return;
    }
    const role = type === "role" && browser.knownRoleIds.includes(id) ? browser.getRoleInfo(id) : undefined;
    if (type === "role" && (!role || role.hidden || role.section !== "chat")) return;
    const model = type === "model" ? resolved.available.find(m => resolved.modelId(m) === id) :
      assigned[id]?.model ?? (id === "default" ? resolved.initial : undefined);
    if (!model) return;
    return { key: role ? id : api.formatModelString(model), role };
  }
  function selectorFor(spec: NonNullable<ReturnType<typeof describe>>, target: Target) {
    const { model: id, effort: thinkingLevel } = target;
    const model = resolved.available.find(m => resolved.modelId(m) === id);
    if (!model || api.modelKind(model) !== "chat" || spec.role && !spec.role.accepts(model) ||
        !projected(api, resolved, { provider: model.provider, id: model.id, thinkingLevel })) return;
    return api.formatRetryFallbackSelector(model, thinkingLevel);
  }
  function stored(key: string): Owner | undefined {
    if (api.isRetryFallbackWildcardKey(key)) {
      const { provider, idPrefix } = api.parseRetryFallbackWildcard(key, id => resolved.available.some(m => m.provider === id));
      if (idPrefix === undefined) return { type: "provider", id: provider };
    } else if (api.isRetryFallbackModelKey(key)) {
      const model = resolved.available.find(m => key === api.formatModelString(m));
      if (model) return { type: "model", id: resolved.modelId(model) };
    } else if (api.isValidModelPresetName(key) && key.length <= 64) return { type: "role", id: key };
  }
  return {
    providerKey,
    describe({ owner, targets }: Chain) {
      const spec = describe(owner);
      if (!spec || !Object.hasOwn(view.fallbackChains, spec.key) && Object.keys(view.fallbackChains).length >= 128) return;
      const entries: string[] = [];
      for (const value of targets) {
        const entry = selectorFor(spec, value);
        if (!entry || entries.includes(entry)) return;
        entries.push(entry);
      }
      return { key: spec.key, entries };
    },
    list() {
      const rows: Chain[] = [];
      for (const [key, entries] of Object.entries(view.fallbackChains)) {
        const owner = stored(key), spec = owner && describe(owner);
        if (!owner || !spec) continue;
        const targets = entries.flatMap(raw => {
          const parsed = api.parseRetryFallbackSelector(raw, registry);
          const target = parsed && projected(api, resolved, parsed);
          return target && selectorFor(spec, target) ? [target] : [];
        });
        if (targets.length) rows.push({ owner, targets });
      }
      return rows;
    },
  };
}
