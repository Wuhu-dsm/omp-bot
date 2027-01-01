import { lstatSync } from "node:fs";
import { realpath, readdir } from "node:fs/promises";
import { join } from "node:path";
import { modelControlsKeys, type SettingsSource, type Domain, type Setting, type Settings } from "./configuration.ts";

// This is a privilege boundary, not a second schema. Only scalar controls
// consumed by the existing desktop session can become runtime preferences.
// The SDK still owns their types, allowed options, defaults and persistence.
const editable = new Set([
  "defaultThinkingLevel", "providers.autoThinkingMaxEffort", "includeModelInPrompt",
  "includeWorkspaceTree", "images.noAutoResize", "images.blockImages", "git.enabled", "git.childRepoDiscovery",
  "skills.enableSkillCommands", "ttsr.repeatMode", "ttsr.contextMode", "ttsr.builtinRules",
  "magicKeywords.enabled", "magicKeywords.ultrathink", "magicKeywords.chillax", "magicKeywords.orchestrate",
  "magicKeywords.workflow", "magicKeywords.jevify",
  "compaction.enabled", "compaction.thresholdTokens", "compaction.thresholdPercent",
  "compaction.midTurnEnabled", "compaction.supersedeReads", "compaction.dropUseless",
]);

export function preferenceAllowed(api: SettingsSource, domain: Domain, key: Setting) {
  return key.id === "steeringTarget" || !!domain.project && (editable.has(key.id) || api.cfgSampling.sources.includes(key));
}

export type Scalar = string | number | boolean;
export type Switch = { key: string; value?: Scalar; reset?: true; tool?: string };
export type Control = Setting & {
  type: string; enumValues?: readonly string[]; isCredential: boolean;
  set(host: Settings, value: Scalar): void;
  unset(host: Settings): void;
  setEntry(host: Settings, item: string, value: string | undefined): void;
};

export function publicValue(key: Control, value: unknown): Scalar | undefined {
  if (key.isCredential) return;
  if (typeof value === "boolean" && key.type === "boolean") return value;
  if (typeof value === "number" && key.type === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && key.type === "enum" && key.enumValues?.includes(value)) return value;
}

// The only persistent inputs come from an owner-only subdirectory of this
// profile. Re-read it through Settings, never through a custom YAML parser.
export async function preferenceLayer(api: SettingsSource, domain: Domain, preview?: (copy: Settings) => void) {
  const root = join(domain.agent, "desktop"), file = join(root, "config.yml");
  const values: Record<string, unknown> = {}, chains: Record<string, string[]> = Object.create(null);
  const policy: Record<string, string> = {};
  const stored = { values, policy, chains, fallbackEnabled: true };
  const parent = lstatSync(root, { throwIfNoEntry: false });
  if (parent && (!parent.isDirectory() || parent.uid !== process.getuid!() || (parent.mode & 0o077) ||
      await realpath(root) !== root || (await readdir(root)).some(name => name !== "config.yml")))
    throw Error("insecure_configuration");
  const entry = lstatSync(file, { throwIfNoEntry: false });
  if (!entry && !preview) return stored;
  if (entry && (!entry.isFile() || entry.uid !== process.getuid!() || (entry.mode & 0o077) ||
      entry.nlink !== 1 || entry.size > 65536)) throw Error("insecure_configuration");
  // Both SDK constructors disable persistence. The in-process copy gets
  // exactly the same Setting operations as the eventual isolated writer.
  const local = entry ? await api.Settings.loadReadOnly({ cwd: root, agentDir: root }) : api.Settings.isolated();
  preview?.(local);
  const disk = local.grantAuthority();
  for (const key of api.orderedSettings() as readonly Control[]) {
    if (disk.getProvenance(key) !== "global") continue;
    if (key.id === "tools.approval") {
      for (const [tool, rule] of Object.entries(key.get(disk) ?? {}))
        if (/^[a-z][a-z0-9_]{0,63}$/.test(tool) && (rule === "deny" || rule === "prompt")) policy[tool] = rule;
    } else if ((domain.project || domain.personal) && modelControlsKeys.has(key.id)) {
      values[key.id] = key.get(disk);
    } else if (domain.project && key.id === "retry.modelFallback") {
      stored.fallbackEnabled = key.get(disk) === true;
    } else if (domain.project && key.id === "retry.fallbackChains") {
      for (const [source, chain] of Object.entries(key.get(disk) ?? {})) {
        if (!Array.isArray(chain) || chain.length > 32 || chain.some(target => typeof target !== "string"))
          throw Error("insecure_configuration");
        chains[source] = chain;
      }
    } else if (preferenceAllowed(api, domain, key)) {
      const value = publicValue(key, key.get(disk));
      if (value !== undefined) values[key.id] = value;
    }
  }
  return stored;
}
