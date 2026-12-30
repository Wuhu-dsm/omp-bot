import type { Model } from "./model.ts";
import type { Domain, settingsView } from "./configuration.ts";
import { projectToolOptions } from "./project-tools.ts";
import { allowedFile, mentionAccess, workspaceAliases } from "./mention-paths.ts";

type Fields = {
  token: string;
  scope?: string;
  query?: string;
  aliases: string[];
  protectAlias?: string;
  verify?: { kind: string; title: string; value: string; generation?: string }[];
  resources?: { generation: string; servers: { name: string; status: string; resources: string[] }[] };
};

type Access = { domain: Domain; view: Awaited<ReturnType<typeof settingsView>>; available: Model[] };
type Request = Fields & { sessions: { sdk: string; title: string }[] };
type MentionQuery = Fields & Access & { sessions: { url: string; title: string }[] };

type Scope = { id: string; namespace?: string; category: string; label: string };
type Query = { trigger: string; prefix: string; query: string; syntaxLock?: string };
type StyledText = string | readonly { t: string; s?: string }[];
type Item = {
  category: string;
  insertText: string;
  isDirectory?: boolean;
  state?: string;
  isNamespaceShortcut?: boolean;
  description?: string;
  pickerItem: { id: string; label: string; detail?: string; facts?: { meta?: StyledText; right?: StyledText } };
};
type Source = { id: string; label: string; querySync(query: Query): unknown };
type Engine = {
  queryAsync(lines: string[], line: number, col: number, signal?: AbortSignal, partial?: undefined, lock?: string):
    Promise<{ items: Item[]; prefix: string; mention: { lockedScope?: string; typed: string } } | null>;
  applyCompletion(lines: string[], line: number, col: number, item: Item, prefix: string): { lines: string[] };
};

// Only the read-side surface used by the authorized, local subset of TUI sources.
export type MentionSDK = {
  normalizeSecretId(name: string): string | undefined;
  generateEphemeralSecretId(existing?: ReadonlySet<string>): string;
  plainText(text: StyledText | undefined): string;
  sessionMentionHead(title: string): { label: string };
  SessionProtocolHandler: new () => { scheme: string };
  InternalUrlRouter: { instance(): { register(handler: { scheme: string }): void } };
  getInternalUrlSuggestions(prefix: string, root: string, signal: undefined, caller: () => { sessionId: string }):
    Promise<{ items: { value: string }[] } | null>;
  extractFileMentions(text: string): string[];
  UnifiedMentionEngine: new (options: { getBasePath(): string; sources: Source[] }) => Engine;
  MENTION_SCOPES: Scope[];
  parseMentionQuery(token: string): Query | null;
  mentionScopeToken(scope: string, typed: string): string;
  mentionTypedPart(trigger: string, prefix: string): { typed: string };
  FilesMentionSource: new (host: { getBasePath(): string }) => Source;
  GitRefsMentionPart: new (getCwd: () => string) => Pick<Source, "querySync">;
  IntegrationsMentionSource: new (host: { manager(): {
    getConnectedServers(): string[];
    getServerResources(name: string): { resources: { uri: string }[] };
  } | undefined }) => Source;
  SshMentionSource: new (host: {
    getCwd(): string; loadHosts(): Promise<{ name: string; host: string }[]>;
  }) => Source;
  createModelBrowserSource(settings: unknown): unknown;
  ModelsMentionSource: new (host: {
    source: unknown;
    registry: { getAll(): object[]; getAvailable(): object[]; getError(): undefined; retryUnavailableDiscovery(): undefined };
    scopedModels(): object[];
  }) => Source & { hasProviderPrefix(head: string): boolean };
  SecretsMentionSource: new (host: {
    isEnabled(): boolean; listPersisted(): Promise<{ id: string; createdAt: number; updatedAt: number }[]>;
  }) => Source;
  mentionAtomRanges(text: string, host: { sessionTitle(): string }):
    { atom: { category: string; label: string; url: string } }[];
  FuzzyQuery: new (query: string) => { match(title: string): { matches: boolean; score: number } };
  MATCH_TIER: { Medium: number };
  rankedSourceResult(category: string, ranked: { item: Item }[], limit: number, status: { available: boolean }): unknown;
};

// ChatMentionSource opens the TUI history index and live mesh. The desktop
// already supplies verified SDK bindings. Never enumerate another history.
function historySource(api: MentionSDK, scope: Scope, sessions: MentionQuery["sessions"]): Source {
  const id = scope.category;
  return {
    id, label: scope.label,
    querySync({ query }) {
      const search = new api.FuzzyQuery(query);
      const ranked = sessions.flatMap(({ url, title }) => {
        const hit = search.match(title);
        if (!hit.matches || !title.trim()) return [];
        let session = false;
        const [range] = api.mentionAtomRanges(url, { sessionTitle() { session = true; return title; } });
        if (!session || range?.atom.category !== id || range.atom.url !== url) return [];
        const { atom } = range;
        const { label } = api.sessionMentionHead(title);
        return [{ score: hit.score, item: {
          category: atom.category, tier: api.MATCH_TIER.Medium, insertText: atom.url,
          value: atom.url, label, appendSpace: true, pickerItem: { id: atom.url, label },
        } }];
      });
      ranked.sort((a, b) => a.score - b.score);
      return api.rankedSourceResult(id, ranked, ranked.length, { available: true });
    },
  };
}

function localSources(api: MentionSDK, getBasePath: () => string, input: MentionQuery,
  access: { files: boolean; git: boolean }, lock?: string) {
  const sources: Source[] = [];
  if (access.files) sources.push(new api.FilesMentionSource({ getBasePath }));
  if (input.available.length) {
    const scopedModels = () => input.available;
    sources.push(new api.ModelsMentionSource({
      source: api.createModelBrowserSource(input.view.active),
      registry: {
        getAvailable: scopedModels, getAll: scopedModels,
        getError: () => undefined, retryUnavailableDiscovery: () => undefined,
      },
      scopedModels,
    }));
  }
  const chat = api.MENTION_SCOPES.find(s => s.id === "chat");
  if (chat) sources.push(historySource(api, chat, input.sessions));
  // The full Git source would also run the GitHub CLI. Keep only local refs.
  const git = api.MENTION_SCOPES.find(s => s.id === "git");
  if (access.git && git) sources.push(Object.assign(new api.GitRefsMentionPart(getBasePath),
    { id: git.category, label: git.label }));
  const live = input.resources?.servers.filter(row => row.status === "connected");
  sources.push(
    new api.IntegrationsMentionSource({ manager: () => live && ({
      getConnectedServers: () => live.map(row => row.name),
      getServerResources: name => ({
        resources: (live.find(row => row.name === name)?.resources ?? []).map(uri => ({ uri })),
      }),
    }) }),
    new api.SshMentionSource({
      getCwd: getBasePath, loadHosts: async () => !input.domain.project && lock ?
        (await workspaceAliases(getBasePath())).map(name => ({ name, host: name })) : [],
    }),
    new api.SecretsMentionSource({
      isEnabled: () => true,
      listPersisted: async () => input.aliases.map(id => ({ id, createdAt: 0, updatedAt: 0 })),
    }),
  );
  // The engine's synchronous pass probes every registered source even for a lock.
  return lock ? sources.filter(source => source.id === lock) : sources;
}

// Bound native labels at the IPC boundary without changing the selected token.
function chipTitle(label: string) {
  if (label.length <= 64) return label;
  return label.slice(0, 63).replace(/[\uD800-\uDBFF]$/, "") + "…";
}

function key(scope?: Scope) { return scope?.namespace ?? "file"; }

async function mentions(api: MentionSDK, root: string, input: MentionQuery) {
  const scopes = api.MENTION_SCOPES;
  const selected = scopes.find(s => key(s) === input.scope);
  const empty = { scope: key(selected), items: [] };
  const initial = api.parseMentionQuery(input.token);
  if (!initial || initial.trigger !== "@" || initial.prefix !== input.token || (input.scope && !selected)) return empty;
  const token = selected
    ? api.mentionScopeToken(selected.id, input.query ?? api.mentionTypedPart(initial.trigger, initial.prefix).typed)
    : input.token;
  const query = api.parseMentionQuery(token);
  if (!query || query.prefix !== token) return empty;
  const lock = query.syntaxLock ?? selected?.category;
  const getBasePath = () => root;
  const { domain, view } = input;
  const canRead = !domain.project || (projectToolOptions(root, view, domain.grant?.tools).toolNames.includes("read")
    && !(view.get("tools.approval") as Record<string, string> | undefined)?.read);
  const access = canRead ? await mentionAccess(root, token, api) : { files: false, git: false };
  if (domain.project && view.get("git.enabled") === false) access.git = false;
  const sources = localSources(api, getBasePath, input, access, lock);
  const engine = new api.UnifiedMentionEngine({ getBasePath, sources });
  const lookup = (category?: string) => engine.queryAsync([token], 0, token.length, undefined, undefined, category);
  let result = await lookup(lock);
  // Unscoped SDK search omits provider-only matches. Keep every normal hit and explicit scope.
  if (!lock && result?.items.length === 0 && result.mention.typed) {
    const { typed } = result.mention;
    const models = sources.find(source => source instanceof api.ModelsMentionSource && source.hasProviderPrefix(typed));
    if (models) result = await lookup(models.id);
  }
  const scope = key(scopes.find(s => s.category === (result?.mention.lockedScope ?? lock)));
  if (!result) return { scope, items: [] };
  const items = await Promise.all(result.items.slice(0, 60).map(async item => {
    const category = scopes.find(s => s.category === item.category);
    // Scope controls live in the native tab strip, never in object chips.
    if (!category || item.isNamespaceShortcut || !item.pickerItem.label ||
        item.pickerItem.label.length > 512 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(item.pickerItem.label) ||
        item.insertText.length > 512 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(item.insertText)) return;
    // Project mode grants connected resource identities, never eval preludes.
    if (category.id === "integrations" && input.domain.project && !item.state) return;
    if (category.id === "files") {
      if (!item.description || !await allowedFile(root, item.description, !!item.isDirectory)) return;
      if (!item.isDirectory) {
        const hits = api.extractFileMentions(item.insertText);
        if (hits.length !== 1 || hits[0] !== item.description) return;
      }
    }
    if (category.id === "git") {
      const [parsed] = api.mentionAtomRanges(item.insertText, { sessionTitle: () => "" });
      if (parsed?.atom.url !== item.insertText || parsed.atom.category !== category.category) return;
    }
    const { lines } = engine.applyCompletion([token], 0, token.length, item, result.prefix);
    const file = category.id === "files";
    // For an effort or speed option the SDK description is its full display
    // name. The picker label alone is shared by all variants of this model.
    const name = category.id === "models" ? item.description ?? item.pickerItem.label : item.pickerItem.label;
    return {
      kind: key(category), title: chipTitle(name),
      ...(category.id === "models" && { facts: {
        context: api.plainText(item.pickerItem.facts?.meta).slice(0, 48),
        price: api.plainText(item.pickerItem.facts?.right).slice(0, 48),
      } }),
      detail: file || category.id === "models" ? item.pickerItem.detail ?? "" :
        category.id === "git" || category.id === "integrations" ? item.insertText : "",
      value: item.insertText, replacement: lines[0]!, directory: !!item.isDirectory,
      ...(file ? { path: item.description } : {}),
    };
  }));
  const { typed } = result.mention;
  return { scope, ...(typed && { typed }), items: items.filter(item => item !== undefined) };
}

// Recheck selected objects without opening a session or trusting a display name as a URL.
async function verifyMentions(api: MentionSDK, root: string, input: MentionQuery) {
  for (const { kind, value, title, generation } of input.verify ?? []) {
    const scope = api.MENTION_SCOPES.find(s => key(s) === kind);
    if (!scope) return false;
    if (scope.id === "integrations" && input.domain.project &&
        (!generation || generation !== input.resources?.generation)) return false;
    if (scope.id === "chat") {
      const url = value.trimEnd();
      if (!input.sessions.some(session => session.url === url)) return false;
      const [range] = api.mentionAtomRanges(url, { sessionTitle: () => title });
      if (range?.atom.category !== scope.category || range.atom.url !== url) return false;
      continue;
    }
    if (scope.id === "files") {
      const files = api.extractFileMentions(value);
      if (files.length !== 1 || !await allowedFile(root, files[0]!, false)) return false;
      // Replay the live prefix through the end of the SDK-extracted path.
      // In particular a closed quoted string is no longer a live completion.
      const path = files[0]!;
      const token = value.slice(0, value.indexOf(path) + path.length);
      const page = await mentions(api, root, { ...input, token, scope: kind });
      if (!page.items.some(row => row.title === title && row.path === path && (row.value === value || row.replacement === value))) return false;
      continue;
    }
    let query = "";
    if (scope.id === "models") {
      const model = api.parseMentionQuery(value.trimEnd());
      if (model?.syntaxLock !== scope.category) return false;
      query = api.mentionTypedPart(model.trigger, model.prefix).typed;
    } else if (scope.id === "ssh" || scope.id === "integrations" && generation || scope.id === "git" && !/\s/u.test(title)) {
      query = title.replace(/…$/, "");
    }
    const token = api.mentionScopeToken(scope.id, query);
    const aliases = scope.id === "secrets" ? [title] : [];
    const page = await mentions(api, root, { ...input, token, aliases, scope: kind });
    if (!page.items.some(row => row.kind === kind && row.title === title && (row.value === value || row.replacement === value))) return false;
  }
  return true;
}

// This private, read-only process has its own SDK router. Limit the session
// handler to the supplied binding instead of opening the TUI's project index.
// The SDK itself formats the URL. No mutable query data lives on the router.
export function mentionProvider(api: MentionSDK, root: string, access: () => Promise<Access>) {
  class BoundSession extends api.SessionProtocolHandler {
    async complete(_query: string, context?: { sessionId?: string }) {
      return context?.sessionId ? [{ value: context.sessionId }] : [];
    }
  }
  const handler = new BoundSession();
  api.InternalUrlRouter.instance().register(handler);
  const prefix = handler.scheme + "://";
  return async ({ sessions, ...request }: Request) => {
    const bindings = request.verify?.flatMap(ref => {
      const sdk = ref.kind === "chat" ? URL.parse(ref.value)?.host : undefined;
      return sdk ? [{ sdk, title: ref.title }] : [];
    }) ?? sessions;
    const bound = await Promise.all(bindings.map(async ({ sdk, title }) => {
      const result = await api.getInternalUrlSuggestions(prefix, root, undefined, () => ({ sessionId: sdk }));
      const url = result?.items[0]?.value;
      if (!url || URL.parse(url)?.host !== sdk) throw Error("attachment_unavailable");
      return { url, title };
    }));
    const input = { ...request, sessions: bound, ...await access() };
    if (request.verify) return verifyMentions(api, root, input);
    if (request.protectAlias === undefined) return mentions(api, root, input);
    const name = request.protectAlias;
    const id = name ? api.normalizeSecretId(name) : api.generateEphemeralSecretId(new Set(request.aliases));
    if (!id || request.scope !== "s" || request.token !== "@") return { scope: "s", items: [] };
    const page = await mentions(api, root, { ...input, aliases: [id] });
    return { ...page, protection: { input: name, id } };
  };
}
