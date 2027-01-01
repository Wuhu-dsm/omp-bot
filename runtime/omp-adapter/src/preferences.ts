import { settingsView, type SettingsSource, type Domain, type Setting, type Settings } from "./configuration.ts";
type Scalar = string | number | boolean;
type Switch = { key: string; value?: Scalar; reset?: true };
type Control = Setting & {
  type: string; enumValues?: readonly string[]; isCredential: boolean;
  set(host: Settings, value: Scalar): void;
  unset(host: Settings): void;
};

function publicValue(key: Control, value: unknown): Scalar | undefined {
  if (key.isCredential) return;
  if (typeof value === "boolean" && key.type === "boolean") return value;
  if (typeof value === "number" && key.type === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && key.type === "enum" && key.enumValues?.includes(value)) return value;
}

type Definition = {
  path: string; type: string; label: string; description: string; warning?: string; group?: string; condition?: () => boolean;
  values?: string[]; options?: { value: string }[];
};
type Host = { entries: unknown[] };
type Surface = {
  canonicalKeyId(raw: string): string;
  KeybindingsManager: { inMemory(): { keysFor(action: string): string[] } };
  SETTING_TABS: string[];
  createSettingsHost(): Host;
  getSettingsForTab(entries: unknown[], tab: string): Definition[];
  offeredOptions(definition: Definition): { value: string }[];
  fuzzyRank<T>(items: T[], query: string, text: (item: T) => string): { item: T; score: number }[];
  Settings: {
    mirror(source: object, state: object, parent?: Settings): Settings;
    installGlobalMirror(value: Settings): void;
    loadIsolated(scope: { agentDir: string; cwd: string }): Promise<Settings & { flush(): Promise<void> }>;
  };
};
export type PanelAPI = SettingsSource & Surface;
export type PreferencesQuery = { bindings?: Record<string, string>; query?: string; edits?: Switch[]; scratch?: string };
type View = Awaited<ReturnType<typeof settingsView>>;
type Metadata = View["inventory"][number];

function scope(api: PanelAPI, key: Control, item: Metadata, def: Definition | undefined) {
  if (key.isCredential || /^(?:auth\.|secrets\.|modelRoles$|cycleOrder$|modelPreset|providers\.maxInFlightRequests)/.test(key.id))
    return "dedicated";
  if (key.id === "setupVersion" || item.consumer === "terminal" || api.cfgTiers.sources.includes(key)) return "readonly";
  if (!def || key.type === "record" || key.type === "array") return "file";
  if (key.type === "boolean" || key.type === "enum" || key.type === "number") return "setting";
  return "readonly";
}

function options(api: PanelAPI, def?: Definition) {
  if (!def) return;
  if (def.type === "multiselect") return api.offeredOptions(def).map(option => option.value);
  return def.values ?? def.options?.map(option => option.value);
}

function item(api: PanelAPI, view: View, key: Control, info: Metadata, tab: string, def?: Definition) {
  const access = scope(api, key, info, def), visible = !def?.condition || def.condition();
  const active = info.consumer !== "terminal";
  const stored = view.active.globalValue(key) !== undefined;
  const scalar = !key.isCredential && ["boolean", "enum", "number"].includes(key.type);
  return {
    id: key.id, tab, label: def?.label, group: def?.group, kind: key.type, source: info.source, visible, access,
    consumer: info.consumer, reason: info.reason, reload: info.reload, stored,
    choices: visible && !key.isCredential ? options(api, def) : undefined,
    initial: publicValue(key, key.default),
    configured: scalar ? publicValue(key, key.layered(view.active)) : undefined,
    effective: scalar && active ? publicValue(key, key.get(view.settings)) : undefined,
  };
}
type Row = ReturnType<typeof item>;

// The SDK owns key aliases, case and modifier order. Native keys are
// represented separately to avoid reimplementing the SDK parser in Swift.
function shortcuts(api: PanelAPI, recorded: Record<string, string>) {
  function asEvent(raw: string) {
    const id = api.canonicalKeyId(raw), modifiers = id.split("+");
    const key = modifiers.pop();
    return { id, key, modifiers };
  }
  const keys = api.KeybindingsManager.inMemory();
  const cycle = keys.keysFor("app.model.cycleForward")[0], backward = keys.keysFor("app.model.cycleBackward")[0];
  const quick = keys.keysFor("app.model.selectTemporary")[0];
  if (!cycle || !backward || !quick) throw Error("unavailable");
  const native = { models: "super+shift+m", temporary: "ctrl+m", cycle, settings: "super+,",
    usage: "super+shift+u", sidebar: "super+b" };
  const map = (raw: Record<string, string>) =>
    Object.fromEntries(Object.entries(raw).map(([action, key]) => [action, asEvent(key)]));
  return { defaults: map(native), bindings: map({ ...native, ...recorded }), quick: asEvent(quick), backward: asEvent(backward) };
}

// Build one list of SDK operations. Never pass through a caller-supplied
// path, raw record, ungranted tool or a model-centre/secret operation.
function operations(keys: Map<string, Control>, edits: Switch[]) {
  const seen = new Set<string>();
  if (!edits.length || edits.length > 64) throw Error("invalid_query");
  const checked = edits.map(edit => {
    const key = keys.get(edit.key);
    if (!key || seen.has(edit.key) || !!edit.reset === (edit.value !== undefined)) throw Error("invalid_query");
    seen.add(edit.key);
    if (key.isCredential || (!edit.reset && publicValue(key, edit.value) === undefined))
      throw Error("read_only");
    return { key, edit };
  });
  return (copy: Settings) => {
    for (const { key, edit } of checked) {
      if (edit.reset) key.unset(copy);
      else key.set(copy, edit.value!);
    }
  };
}

// The network-disabled projection process rebuilds the SDK's global UI mirror
// from current settings for each request.
export async function preferences(api: PanelAPI, domain: Domain, input: Omit<PreferencesQuery, "scratch">,
  persist?: (apply: (copy: Settings) => void) => Promise<void>) {
  if (input.bindings) return shortcuts(api, input.bindings);
  const keys = new Map((api.orderedSettings() as readonly Control[]).map(key => [key.id, key]));
  const apply = input.edits && operations(keys, input.edits);
  const view = await settingsView(api, domain, apply);
  const deny = () => { throw Error("read_only"); };
  type Instance = Settings & { mirrorState(): object; overlayParent(): Instance | undefined };
  function mirror(host: Instance): Settings {
    const parent = host.overlayParent();
    return api.Settings.mirror({ write: deny, refresh: deny }, host.mirrorState(), parent && mirror(parent));
  }
  api.Settings.installGlobalMirror(mirror(view.active as Instance));
  const { entries } = api.createSettingsHost();
  const inventory = new Map(view.inventory.map(entry => [entry.id, entry]));
  const classified = new Set<string>();
  const groups: { score: number; page: Row[] }[] = [];
  const tabs = api.SETTING_TABS;
  for (const tab of [...tabs, "internal"]) {
    const defs = tab === "internal" ? Array.from(keys.keys()).filter(id => !classified.has(id))
      .map(id => [id, undefined] as const) : api.getSettingsForTab(entries, tab).map(def => [def.path, def] as const);
    const terms = new Map<string, string>();
    const rows = defs.map(([id, def]) => {
      if (classified.has(id)) throw Error("invalid_schema");
      classified.add(id);
      const row = item(api, view, keys.get(id)!, inventory.get(id)!, tab, def);
      if (input.query && row.visible) {
        // Follow toItem/searchText, except the live, untrusted text/array
        // contents. Descriptions and warnings are SDK declarations only.
        const cycle = def?.type === "boolean" ? ["true", "false"] : def?.type === "enum" ? row.choices ?? [] : [];
        terms.set(id, [row.label, id, row.configured, def?.description, def?.warning, ...cycle]
          .filter(v => v !== undefined).join(" ").replace(/\s+/g, " ").trim());
      }
      return row;
    });
    if (input.query) {
      const ranked = api.fuzzyRank(rows.filter(row => row.visible), input.query,
        row => terms.get(row.id)!);
      if (ranked.length) groups.push({ score: ranked[0]!.score, page: ranked.map(match => match.item) });
    } else groups.push({ score: 0, page: rows });
  }
  const items = groups.sort((l, r) => l.score - r.score).flatMap(group => group.page);
  if (persist) {
    if (!apply || input.query) throw Error("read_only");
    for (const edit of input.edits!) {
      const row = items.find(entry => entry.id === edit.key);
      const initial = row?.kind === "number" && row.choices?.includes("default") && edit.value === row.initial;
      if (!row || row.access !== "setting" ||
          (!edit.reset && (!row.visible || row.choices && !initial && !row.choices.includes(String(edit.value)))))
        throw Error("read_only");
    }
    await persist(apply);
    return { saved: true };
  }
  return { tabs, items };
}
