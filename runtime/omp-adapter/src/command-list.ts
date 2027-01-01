import type { ConfigurationAPI, Domain, settingsView } from "./configuration.ts";

type Builtin = { name: string; aliases?: string[]; allowArgs: boolean; subcommands?: readonly { name: string; usage?: string }[] };
type File = { name: string; side?: boolean };
type Skill = { name: string };
export type CommandAPI = Pick<ConfigurationAPI, "initializeWithSettings"> & {
  BUILTIN_SLASH_COMMAND_DEFS: readonly Builtin[];
  loadPromptTemplates(opts: { cwd: string; agentDir: string }): Promise<File[]>;
  loadSlashCommands(opts: { cwd: string }): Promise<File[]>;
  loadSkills(opts: { cwd: string; [setting: string]: unknown }): Promise<{ skills: Skill[] }>;
  cfgSkills: { get(settings: unknown): { enableSkillCommands?: boolean } };
  cfgDisabledExtensions: { get(settings: unknown): readonly string[] };
  getSkillSlashCommandName(item: Skill): string;
};

type View = Awaited<ReturnType<typeof settingsView>>;
type Item = { name: string; aliases: string[]; kind: "builtin" | "template" | "file" | "side" | "skill";
  arguments: boolean; subcommands?: { name: string; argument: boolean }[]; reason?: "unsupported" };
const desktopActions = new Set(["usage", "btw", "model", "modelpreset", "switch", "setup", "login", "logout", "settings"]);
const projectActions = new Set(["new", "fresh", "clear", "reload", "tree", "branch", "shake", "compact", "handoff", "extended-context"]);
const usable = (name: string) => /^[\p{L}\p{N}_-][\p{L}\p{N}_.:-]{0,79}$/u.test(name);
// Only a name issued by the SDK may carry a collision namespace.
const namespaced = (name: string) => name.length <= 80 &&
  /^skill:[\p{L}\p{N}_-]+\/[\p{L}\p{N}_-][\p{L}\p{N}_.:-]*(?:~\d+)?$/u.test(name);

// Never send discovery objects: descriptions can default to the file's first
// paragraph, and SDK source records include private paths and plugin state.
export async function commandList(api: CommandAPI, domain: Domain, view: View) {
  const rows: Item[] = [], claimed = new Set(["prediction"]);
  function add(row: Item) {
    if (claimed.has(row.name) || !(usable(row.name) || row.kind === "skill" && namespaced(row.name))) return;
    claimed.add(row.name);
    row.aliases = row.aliases.filter(name => usable(name) && !claimed.has(name));
    for (const alias of row.aliases) claimed.add(alias);
    rows.push(row);
  }
  for (const { name, aliases, allowArgs, subcommands } of api.BUILTIN_SLASH_COMMAND_DEFS)
    add({ name, aliases: aliases ?? [], kind: "builtin", arguments: allowArgs,
      subcommands: name === "modelpreset" ? subcommands?.filter(item => usable(item.name))
        .map(item => ({ name: item.name, argument: !!item.usage })) : undefined,
      reason: desktopActions.has(name) || projectActions.has(name) ? undefined : "unsupported" });
  if (view.readWithoutApproval) {
    const release = api.initializeWithSettings(view.active);
    try {
      for (const item of await discover(api, domain, view)) add(item);
    } finally { release(); }
  }
  return rows.slice(0, 512);
}

async function discover(api: CommandAPI, domain: Domain, view: View) {
  const cwd = domain.workspace;
  const settings = api.cfgSkills.get(view.settings);
  const [files, templates, loaded] = await Promise.all([
    api.loadSlashCommands({ cwd }), api.loadPromptTemplates({ cwd, agentDir: domain.agent }),
    api.loadSkills({ cwd, ...settings, disabledExtensions: api.cfgDisabledExtensions.get(view.settings) }),
  ]);
  const discovered: Item[] = [];
  function project(name: string, kind: Item["kind"]) {
    discovered.push({ name, aliases: [], kind, arguments: true });
  }
  if (settings.enableSkillCommands !== false)
    for (const item of loaded.skills) project(api.getSkillSlashCommandName(item), "skill");
  for (const item of files) project(item.name, item.side ? "side" : "file");
  for (const item of templates) project(item.name, "template");
  return discovered;
}
