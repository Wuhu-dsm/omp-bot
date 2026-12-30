import { expect } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { childEnv, type Options } from "../profile.ts";
import { isolatedCommand } from "../project.ts";

// Independent reference. This child imports only the pinned SDK. Supply the
// committed desktop file as a normal SDK config overlay; no product projection.
export async function settingSource(options: Options, selected?: { provider: string; id: string }) {
  const { sdkRoot, p } = options, file = join(p.agent, "desktop/config.yml");
  const config = { cwd: p.workspace, agentDir: p.agent, configFiles: existsSync(file) ? [file] : [] };
  const probe = `
    const query = JSON.parse(await Bun.stdin.text());
    const load = name => import(query.root + "/" + name + ".ts");
    const { Settings, ModelRegistry, AuthStorage } = await load("index");
    const { createSettingsHost } = await load("config/settings-ui");
    const { getSettingsForTab, SETTING_TABS, offeredOptions } = await load("config/settings-defs");
    const { canonicalKeyId } = await load("config/keybindings/key-id");
    const { KeybindingsManager } = await load("config/keybindings/keybindings");
    const bindings = KeybindingsManager.inMemory();
    const quick = canonicalKeyId(bindings.keysFor("app.model.selectTemporary")[0]);
    const backward = canonicalKeyId(bindings.keysFor("app.model.cycleBackward")[0]);
    const shortcuts = ["super+M", "ctrl+m", bindings.keysFor("app.model.cycleForward")[0],
      "super+,", "super+U", "Super+b"].map(canonicalKeyId);
    const { orderedSettings } = await load("config/all-settings");
    const { newSessionThinkingLevel, resolveConfiguredThinkingLevel } = await load("thinking/levels");
    const { cfgSampling, cfgTiers } = await load("session/settings");
    const settings = await Settings.loadReadOnly(query.config);
    const authority = settings.grantAuthority();
    const tiers = cfgTiers.sources.map(key => [key.id, key.get(authority)]);
    const sampling = cfgSampling.sources.map(key => [key.id, key.get(settings)]);
    const denied = () => { throw Error("read only") };
    Settings.installGlobalMirror(Settings.mirror({write: denied, refresh: denied}, settings.mirrorState()));
    const host = createSettingsHost();
    const panel = SETTING_TABS.flatMap(tab => getSettingsForTab(host.entries, tab).map(def => {
      const visible = !def.condition || def.condition();
      const choices = def.type === "multiselect" ? offeredOptions(def).map(o => o.value)
        : def.values ?? def.options?.map(o => o.value);
      return [tab, def.path, def.group ?? null, visible, visible && !def.secret ? choices ?? null : null];
    }));
    const { fuzzyRank } = await load("utils/fuzzy");
    const ranked = {};
    for (const phrase of ["bust prompt caching", "1568px max", "one side conversation per run"]) {
      const groups = SETTING_TABS.map(tab => {
        const rows = getSettingsForTab(host.entries, tab).filter(def => !def.condition || def.condition());
        return fuzzyRank(rows, phrase, def => [def.label, def.path, def.description, def.warning].filter(Boolean).join(" "));
      });
      ranked[phrase] = groups.filter(group => group.length).sort((a,b) => a[0].score - b[0].score)
        .flatMap(group => group.map(match => match.item.path));
    }
    let selected;
    if (query.selected) {
      const auth = await AuthStorage.create(":memory:");
      const registry = new ModelRegistry(auth, query.config.agentDir + "/models.yml",
        { ignoreLocalModelConfig: true, cacheDbPath: ":memory:", settings });
      await registry.refresh("offline");
      const model = registry.find(query.selected.provider, query.selected.id);
      const fallback = host.get("defaultThinkingLevel");
      const effort = newSessionThinkingLevel(model, undefined, fallback);
      selected = { fallback, own: model.thinking.defaultLevel, resolved: resolveConfiguredThinkingLevel(model, effort) };
    }
    await Bun.write(Bun.stdout, JSON.stringify({ ranked, tiers, sampling, shortcuts, quick, backward, tabs: SETTING_TABS, panel, selected,
      keys: orderedSettings().map(k => k.id), steering: host.get("steeringTarget") }));
  `;
  const child = Bun.spawn([
    ...isolatedCommand(options, true), "--no-env-file", "--no-install", "--config=" + join(sdkRoot, "bunfig.toml"),
    "--eval", probe,
  ], { cwd: p.workspace, env: childEnv(options), stdin: Buffer.from(JSON.stringify({
    root: join(sdkRoot, "packages/coding-agent/src"), config, selected,
  })), stdout: "pipe", stderr: "inherit" });
  const raw = await new Response(child.stdout).text();
  expect(await child.exited).toBe(0);
  return JSON.parse(raw) as {
    ranked: Record<string, string[]>; shortcuts: string[]; quick: string; backward: string; tabs: string[]; panel: [string, string, string | null, boolean, string[] | null][];
    tiers: [string, string][]; sampling: [string, number | boolean][];
    keys: string[]; steering: string; selected?: { fallback: string; own: string; resolved: string };
  };
}
