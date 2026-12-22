/** 在隔离的同版发行包中枚举真实注册表。只输出标识符，不读用户设置值。 */
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const EXPECTED_VERSION = "19.8.9";
const root = process.env.OMP_CATALOG_ROOT ?? process.env.M0_ROOT;
if (!root) throw Error("请指定隔离安装目录 OMP_CATALOG_ROOT");
const packages = join(root, "node_modules", "@oh-my-pi");
const agent = join(packages, "pi-coding-agent");
const version = (await Bun.file(join(agent, "package.json")).json()).version;
if (version !== EXPECTED_VERSION) throw Error(`清单需使用 OMP ${EXPECTED_VERSION}，实际 ${version}`);

/** 从指定安装路径加载，避免误用工作区中其他分支留下的依赖。 */
function load(name: string) {
	return import(pathToFileURL(join(agent, "src", name + ".ts")).href);
}

const { BUILTIN_SLASH_COMMAND_DEFS } = await load("slash-commands/builtin-registry");
const { KEYBINDINGS } = await load("config/keybindings/app-keybindings");
const { BUILTIN_TOOL_NAMES, HIDDEN_TOOL_NAMES } = await load("tools/builtin-names");
const { SPECIAL_TOOL_NAMES } = await load("tools/special-tools");
const { STATUS_LINE_SEGMENT_IDS } = await load("config/status-line-schema");
const { orderedSettings } = await load("config/all-settings");
const { createSettingsHost } = await load("config/settings-ui");
const { TSP_KINDS } = await import(pathToFileURL(join(packages, "pi-wire/src/tsp.ts")).href);
const commands: string[] = [], aliases: string[] = [], subcommands: string[] = [];
for (const cmd of BUILTIN_SLASH_COMMAND_DEFS) {
	commands.push(cmd.name);
	for (const alias of cmd.aliases ?? []) aliases.push(alias + "=" + cmd.name);
	for (const sub of cmd.subcommands ?? []) subcommands.push(cmd.name + " " + sub.name);
}
const settings: string[] = [];
const rpcDefaults = new Set<string>();
for (const setting of orderedSettings()) {
	settings.push(setting.id);
	if (setting.definition.protocolDefault?.includes("rpc")) rpcDefaults.add(setting.id);
}
const panels: string[] = [];
for (const entry of createSettingsHost().entries) {
	panels.push([
		entry.ui.tab, entry.path, entry.type, entry.ui.condition ?? "—",
		entry.credential ? "只写" : "普通", rpcDefaults.has(entry.path) ? "协议默认" : "常规",
	].join("/"));
}
console.log(JSON.stringify({
	commands, aliases, subcommands, keys: Object.keys(KEYBINDINGS), tools: BUILTIN_TOOL_NAMES,
	hidden: HIDDEN_TOOL_NAMES, special: [...SPECIAL_TOOL_NAMES], status: STATUS_LINE_SEGMENT_IDS,
	nodes: TSP_KINDS, panels, settings,
}));
