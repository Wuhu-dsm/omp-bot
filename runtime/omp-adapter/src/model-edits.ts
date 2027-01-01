import { chainAccess, type Chain } from "./fallbacks.ts";
import { isolatedSessionOptions } from "./session-setup.ts";
import { roleCycle, type BrowserQuery, type BrowseAPI } from "./model-center.ts";
import { bindSession, resolveModels, type ConfigurationAPI, type Domain, type Preset, type Settings, type settingsView } from "./configuration.ts";
import type { SDK, Agent } from "./session-types.ts";

type Change =
  | { action: "assign"; role: string; model?: string; effort?: string }
  | { action: "reset" }
  | { action: "order"; roles: string[] }
  | ({ action: "fallback" } & Chain)
  | { action: "policy"; enabled: boolean }
  | { action: "save"; preset: string; overwrite?: true }
  | { action: "delete"; preset: string }
  | { action: "use"; preset?: string };
export type Commands = BrowserQuery & { scratch?: string; selection?: true; change?: Change; pick?: string; direction?: "forward" | "backward" };

type Entry = { setEntry(settings: Settings, key: string, value: unknown): void };
export type EditAPI = BrowseAPI & ConfigurationAPI & {
  Settings: { loadIsolated(options: { agentDir: string; cwd: string }):
    Promise<Settings & { setModelRole(role: string, selector?: string): void; flush(): Promise<void> }> };
  cfgCycleOrder: { set(settings: Settings, value: string[]): void };
  cfgModelPreset: { set(settings: Settings, id: string): void; unset(settings: Settings): void };
  cfgModelPresets: Entry;
  cfgRetryFallbackChains: Entry;
  cfgRetryModelFallback: { set(settings: Settings, value: boolean): void };
  deleteModelPreset(settings: Settings, name: string): "deleted" | "missing" | "project";
  saveModelPreset(settings: Settings, name: string): object;
  applyModelPreset(settings: Settings, session: Agent, name?: string): Promise<{ kind: string }>;
};

type Resolved = ReturnType<typeof resolveModels>;
type View = Awaited<ReturnType<typeof settingsView>>;

// Use a disposable SDK session for a role preview. A failed switch cannot
// mutate an open conversation, dispatch a turn, or commit a preferences file.
export async function preview(sdk: SDK, api: EditAPI, domain: Domain, modelRegistry: InstanceType<SDK["ModelRegistry"]>,
  resolved: Resolved, view: View, request: Commands) {
  const { direction, pick, change, edit } = request;
  const settings = view.settings.overlay({ modelRoleStorage: "session" });
  if (view.preset) settings.setSessionModelPreset(view.preset);
  const { current, effort: thinkingLevel, cycle } = roleCycle(api, settings, resolved, edit);
  if (!current) return;
  if (direction && (!cycle || cycle.models.length < 2)) return;
  const target = pick ? cycle?.models.find(row => row.role === pick) : undefined;
  if (pick && !target) return;
  const scope = (direction || pick ? cycle?.models : undefined) ?? resolved.available.map(model => ({ model }));
  const { session } = await sdk.createAgentSession({
    ...isolatedSessionOptions(), cwd: domain.agent, agentDir: domain.agent, settings, modelRegistry,
    sessionManager: sdk.SessionManager.inMemory(domain.agent), model: current, scopedModels: scope,
    thinkingLevel, scopedModelsFromSettings: false, agentId: "model-preview",
    agentRegistry: new sdk.AgentRegistry(), deferInteractiveStartupWork: true,
  });
  try {
    if (direction || pick) {
      if (!cycle) return;
      // Only approved role targets participate. Let the SDK advance its
      // own role cursor, including two roles on the same model at different
      // levels. Cycling never rewrites the default role in the preset.
      if (direction && edit?.role) await session.setModel(current, edit.role, { persist: false });
      if (target) await session.applyRoleModel(target);
      const next = direction ? await session.cycleRoleModels(cycle.models.map(row => row.role), direction) : target;
      if (!next || !cycle.models.some(row => row.role === next.role && row.model.provider === next.model.provider &&
          row.model.id === next.model.id)) return;
      const item = resolved.choice.items.find(m => m.provider === next.model.provider && m.id === next.model.id);
      if (!item) return;
      const configured = session.configuredThinkingLevel?.();
      const effort = configured && item.levels.includes(configured) ? configured : undefined;
      return { model: item.id, effort, role: next.role, session: view.preset ?? edit?.session };
    }
    if (change?.action === "use" && (!change.preset ||
        change.preset.length <= 64 && api.isValidModelPresetName(change.preset)) &&
        (await api.applyModelPreset(settings, session, change.preset)).kind === "switched")
      return { model: session.model?.id, session: settings.sessionModelPreset ?? null };
  } finally { await session.dispose(); }
}

export async function modelEdit(sdk: SDK, api: EditAPI, domain: Domain, registry: InstanceType<SDK["ModelRegistry"]>,
  resolved: Resolved, view: View, request: Commands) {
  const { scratch, change } = request;
  if (!domain.project && !domain.personal) return;
  if (request.direction || request.pick) {
    const next = await preview(sdk, api, domain, registry, resolved, view, request);
    if (next && "role" in next) return { ...resolveModels(api, domain, registry, view, next).choice,
      role: next.role, session: next.session };
    return;
  }
  if (!change) return;
  const { available, choice } = resolved;
  const source = api.createModelBrowserSource(view.active);
  let value: string | undefined;
  if (change.action === "assign") {
    const { role, model, effort } = change;
    if (role.length > 64 || !api.isValidModelPresetName(role) || source.getRoleInfo(role).hidden) return;
    const target = available.find(m => resolved.modelId(m) === model);
    if (model && (!target || !source.getRoleInfo(role).accepts(target))) return;
    if (!model && !source.knownRoleIds.includes(role)) return;
    if (effort && !choice.items.find(m => m.id === model)?.levels.includes(effort)) return;
    value = target && api.formatModelSelectorValue(api.formatModelString(target), effort);
  }
  if (!scratch) {
    // Quick reset restores only the configured default. A queued role edit
    // must not disappear just because it has not reached its first turn yet.
    if (change.action === "reset") {
      const { default: _, ...roles } = view.preset?.roles ?? {};
      bindSession(view, { ...api.defaultSessionModelPreset(view.active), roles });
    } else if (change.action === "assign") {
      api.editSessionModelRole(view.active, { setModelPreset: (entry: Preset) => bindSession(view, entry) }, change.role, value);
    } else if (change.action === "use") {
      const next = await preview(sdk, api, domain, registry, resolved, view, request);
      if (!next || !("session" in next)) return;
      bindSession(view, next.session);
    } else return;
    const cursor = change.action === "assign" && change.role !== "default" && request.edit?.role ?
      request.edit : undefined;
    return { ...resolveModels(api, domain, registry, view, cursor).choice, session: view.preset ?? null, role: cursor?.role };
  }
  const disk = await api.Settings.loadIsolated({ agentDir: scratch, cwd: scratch });
  switch (change.action) {
    case "reset": return;
    case "assign":
      disk.setModelRole(change.role, value);
      break;
    case "order":
      if (new Set(change.roles).size !== change.roles.length || change.roles.some(role =>
          !source.knownRoleIds.includes(role) || source.getRoleInfo(role).hidden || source.getRoleInfo(role).section !== "chat")) return;
      api.cfgCycleOrder.set(disk, change.roles);
      break;
    case "save": {
      if (change.preset.length > 64 || !api.isValidModelPresetName(change.preset)) return;
      const names = source.getModelPresets().names;
      const owned = Object.hasOwn(view.desktop.values.modelPresets ?? {}, change.preset);
      if (change.overwrite ? !owned : names.includes(change.preset) || names.length >= 128) return;
      const snapshot = view.active.overlay();
      snapshot.setSessionModelPreset(view.preset);
      api.cfgModelPresets.setEntry(disk, change.preset, api.saveModelPreset(snapshot, change.preset));
      break;
    }
    case "delete":
      if (change.preset.length > 64 || !api.isValidModelPresetName(change.preset) ||
          api.deleteModelPreset(disk, change.preset) !== "deleted") return;
      break;
    case "use":
      if (!await preview(sdk, api, domain, registry, resolved, view, request)) return;
      if (change.preset) api.cfgModelPreset.set(disk, change.preset);
      else api.cfgModelPreset.unset(disk);
      break;
    case "fallback": {
      const entry = chainAccess(api, registry, view, resolved).describe(change);
      if (!entry) return;
      api.cfgRetryFallbackChains.setEntry(disk, entry.key, entry.entries);
      break;
    }
    case "policy":
      if (!view.permitted.size) return;
      api.cfgRetryModelFallback.set(disk, change.enabled);
      break;
  }
  await disk.flush();
  return { saved: true };
}
