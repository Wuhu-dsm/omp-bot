import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import type { AgentSession, ModelRegistry } from "@oh-my-pi/pi-coding-agent";
import { getSupportedThinkingLevels } from "@oh-my-pi/pi-coding-agent/extensibility/legacy-pi-ai-shim";
import { getSessionSlashCommands } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/get-commands-handler";
import { parseMentionQuery } from "@oh-my-pi/pi-coding-agent/autocomplete/mentions/parse";
import type { MentionItem, MentionSourceResult } from "@oh-my-pi/pi-coding-agent/autocomplete/mentions/types";
import { FilesMentionSource } from "@oh-my-pi/pi-coding-agent/autocomplete/mentions/sources/files";
import { ChatMentionSource } from "@oh-my-pi/pi-coding-agent/autocomplete/mentions/sources/chat";
import { GitRefsMentionPart } from "@oh-my-pi/pi-coding-agent/autocomplete/mentions/sources/vcs";
import { SshMentionSource } from "@oh-my-pi/pi-coding-agent/autocomplete/mentions/sources/ssh";
import { IntegrationsMentionSource } from "@oh-my-pi/pi-coding-agent/autocomplete/mentions/sources/integrations";
import { createModelRegistryForAgentDir, openIsolatedAuthStorage } from "./auth_bridge";
import { prediction } from "./predictions";

type Item = {
	label: string;
	insert: string;
	detail?: string;
	directory?: boolean;
	args?: boolean;
	children?: boolean;
	disabled?: boolean;
};
const palette = new Map<string, AbortController>();
const native = new Set([
	"usage",
	"help",
	"btw",
	"retry",
	"model",
	"new",
	"context",
	"history",
	"resume",
	"stop",
	"abort",
	"predict",
	"shortcuts",
	"search",
	"sessions",
	"stats",
]);
async function commands(session: AgentSession | undefined, query: string): Promise<Item[]> {
	const { BUILTIN_SLASH_COMMAND_DEFS: defs } = await import("@oh-my-pi/pi-coding-agent/slash-commands/builtin-registry");
	const [first, ...args] = query.split(" ");
	const head = defs.find(c => c.name === first);
	if (args.length && head?.subcommands) {
		return head.subcommands
			.filter(sub => sub.name.startsWith(args.join(" ")))
			.map(sub => ({
				label: sub.name,
				insert: "/" + first + " " + sub.name,
				detail: sub.description,
				args: !!sub.usage,
				disabled: !native.has(first),
			}));
	}
	const items = new Map<string, Item>();
	for (const cmd of defs) {
		let detail = "";
		try {
			detail = cmd.description;
		} catch {
			/* a key hint can require a TUI context */
		}
		items.set(cmd.name, {
			label: cmd.name,
			insert: "/" + cmd.name,
			detail,
			args: cmd.allowArgs,
			children: !!cmd.subcommands?.length,
			disabled: !native.has(cmd.name),
		});
	}
	if (session)
		for (const cmd of getSessionSlashCommands(session)) {
			if (!items.has(cmd.name))
				items.set(cmd.name, { label: cmd.name, insert: "/" + cmd.name, detail: cmd.description, args: true });
		}
	return [...items.values()]
		.filter(c => c.label.includes(query))
		.sort(
			(a, b) =>
				Number(!a.label.startsWith(query)) - Number(!b.label.startsWith(query)) ||
				Number(a.disabled ?? false) - Number(b.disabled ?? false),
		);
}

async function models(reg: ModelRegistry, q: string, settings: Settings, session?: AgentSession) {
	const { createModelBrowserSource } = await import("@oh-my-pi/pi-coding-agent/modes/model-browser-source");
	const { buildBrowserItems, heldRolesByModel, modelIdentityKey, resolveRoleAssignments, roleChipLabel } =
		await import("@oh-my-pi/pi-coding-agent/modes/view-model/overlays/model-browser");
	const { frontierModels } = await import("@oh-my-pi/pi-coding-agent/modes/view-model/overlays/model-frontier");
	const pool = reg.getAvailable("chat");
	const source = createModelBrowserSource(settings, session ? m => session.effectiveServiceTier(m) : undefined);
	const held = heldRolesByModel(resolveRoleAssignments(source, pool, pool), source);
	const points = frontierModels(buildBrowserItems(pool), { providerOrder: source.modelProviderOrder });
	const byRoute = new Map(points.flatMap(p => p.routes.map(route => [route, p] as const)));
	const query = q.trim().toLowerCase();
	return pool
		.map(model => {
			const label = model.provider + "/" + model.id;
			const point = byRoute.get(label);
			const roles = (held.get(modelIdentityKey(model)) ?? []).map(r => roleChipLabel(r.role, source));
			return {
				label,
				insert: "^" + label,
				detail: model.name,
				provider: model.provider,
				roles,
				levels: getSupportedThinkingLevels(model),
				vision: model.input.includes("image"),
				context: model.contextWindow,
				cost: point?.price,
				score: point?.int ?? model.int ?? undefined,
				speed: point?.tps ?? model.tps ?? undefined,
				point: point?.id,
				recent: source.mruOrder.indexOf(label),
			};
		})
		.filter(c =>
			query.startsWith("@")
				? c.roles.some(r => r.startsWith(query.slice(1)))
				: [c.label, c.detail, ...c.roles].join(" ").toLowerCase().includes(query),
		)
		.sort((a, b) => (a.recent < 0 ? Infinity : a.recent) - (b.recent < 0 ? Infinity : b.recent));
}

async function secrets(session: AgentSession | undefined, q: string): Promise<Item[]> {
	const ids = new Set(session?.obfuscator?.getNamedSecrets().map(s => s.id));
	const store = await session?.userSecretStore.catch(() => undefined);
	for (const meta of store?.listMeta() ?? []) ids.add(meta.id);
	return [...ids].filter(id => id.startsWith(q)).map(id => ({ label: id, insert: "@s:" + id, detail: "受保护的密钥" }));
}

async function mentions(sid: string, scope: string, query: string, cwd: string): Promise<Item[]> {
	const getCwd = () => cwd;
	const sources = {
		files: () => new FilesMentionSource({ getBasePath: getCwd }),
		chat: () => new ChatMentionSource({ getCwd, getCurrentSessionId: () => sid }),
		git: () => new GitRefsMentionPart(getCwd),
		integrations: () => new IntegrationsMentionSource(),
		ssh: () => new SshMentionSource({ getCwd }),
	};
	const prefix: Record<string, string> = { files: "@", chat: "@chat:", git: "@git:", integrations: "@int:", ssh: "@ssh:" };
	if (!Object.hasOwn(sources, scope)) return [];
	const q = parseMentionQuery(prefix[scope] + query);
	if (!q) return [];
	const source = sources[scope as keyof typeof sources]();
	palette.get(sid)?.abort();
	const ab = new AbortController();
	palette.set(sid, ab);
	try {
		const now = source.querySync(q);
		const more = await source.queryAsync(q, ab.signal, (_r: MentionSourceResult) => {});
		if (ab.signal.aborted) return [];
		return (more ?? now).items
			.filter(item => !item.isNamespaceShortcut)
			.map((item: MentionItem) => ({
				label: item.label,
				insert: item.insertText,
				detail: item.description,
				directory: item.isDirectory,
			}));
	} finally {
		if (palette.get(sid) === ab) palette.delete(sid);
	}
}

export async function lookup(
	sid: string,
	a: Record<string, unknown>,
	cwd: string,
	agentDir: string,
	session?: AgentSession,
	authFile?: string,
) {
	if (a.kind !== "complete") return prediction(sid, a, session);
	const scope = String(a.scope),
		q = String(a.query ?? "");
	let items: Item[];
	if (scope === "commands") items = await commands(session, q);
	else if (scope === "models") {
		if (session) items = await models(session.modelRegistry, q, session.settings, session);
		else {
			const storage = await openIsolatedAuthStorage(authFile);
			try {
				items = await models(
					createModelRegistryForAgentDir(storage, agentDir),
					q,
					await Settings.loadReadOnly({ cwd, agentDir }),
				);
			} finally {
				storage.close();
			}
		}
	} else if (scope === "secrets") items = await secrets(session, q);
	else items = await mentions(sid, scope, q, cwd);
	return { items: items.slice(0, 300) };
}
