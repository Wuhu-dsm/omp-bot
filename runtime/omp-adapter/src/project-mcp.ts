type PromptArgument = { name: string; required?: boolean };
type PromptContent = { type: string; text?: string };
type ResourceCatalog = { resources: { uri: string }[] };
type Server = { name: string; status: "connected" | "connecting" | "disconnected" };
type Tool = { name: string; mcpServerName?: string; mcpToolName?: string };
type ResourceQuery = { query: string };

export type McpSession = {
  readonly isDisposed: boolean;
  getEnabledToolNames(): string[];
  hasMCPManagerTool(name: string): boolean;
};
export type McpManager = {
  listServers(): Server[];
  getTools(): Tool[];
  getConnectedServers(): string[];
  getServerInstructions(): Map<string, string>;
  ensureServerResources(name: string): Promise<void>;
  getServerResources(name: string): ResourceCatalog | undefined;
  refreshServerPrompts(name: string): Promise<void>;
  getServerPrompts(name: string): { name: string; arguments?: PromptArgument[] }[] | undefined;
  executePrompt(name: string, prompt: string, args: Record<string, string>, options: { signal: AbortSignal }):
    Promise<{ messages: { content: PromptContent | PromptContent[] }[] } | undefined>;
  restartServer(name: string): Promise<Server>;
  addToolsChangedListener(listener: () => void): () => void;
  addConnectionStatusListener(listener: () => void): () => void;
  addCatalogChangeListener(listener: () => void): () => void;
  disconnectAll(): Promise<void>;
};
export type McpAPI = {
  deduplicateMCPToolsByName(tools: readonly Tool[]): Tool[];
  mapPromptArguments(schema: PromptArgument[] | undefined, tokens: string[]): Record<string, string>;
  missingRequiredPromptArguments(schema: PromptArgument[] | undefined, args: Record<string, string>): string[];
  mentionScopeToken(scope: "integrations", typed: string): string;
  parseMentionQuery(token: string): ResourceQuery | null;
  IntegrationsMentionSource: new (host: { manager(): McpManager }) => {
    querySync(query: ResourceQuery): { items: { state?: string; insertText: string }[] };
  };
};
export type McpCommand = { action: "catalog" }
  | { action: "reconnect"; generation: string; server: string }
  | { action: "prompt"; generation: string; server: string; prompt: string; tokens: string[] };

const fail = (): never => { throw Error("forbidden"); };

export function localMcp(api: McpAPI, manager: McpManager, session: McpSession, authorized: () => boolean, changed: () => void) {
  let generation = crypto.randomUUID();
  let reconnecting = false;
  let stopped: Promise<void> | undefined;
  const cancelled = new AbortController();
  const mentions = new api.IntegrationsMentionSource({ manager: () => manager });
  const allowed = () => !cancelled.signal.aborted && !session.isDisposed && authorized();
  const notify = () => { if (allowed()) changed(); };
  const unsubscribe = [manager.addToolsChangedListener(notify), manager.addConnectionStatusListener(notify),
    manager.addCatalogChangeListener(notify)];

  function retire() {
    if (stopped) return stopped;
    cancelled.abort();
    for (const remove of unsubscribe) remove();
    // This manager belongs to the SDK-created session, not the process-wide manager.
    stopped = manager.disconnectAll();
    return stopped;
  }

  function catalog() {
    const servers = manager.listServers();
    const instructions = manager.getServerInstructions();
    const enabled = new Set(session.getEnabledToolNames());
    const tools = api.deduplicateMCPToolsByName(manager.getTools()).filter(tool =>
      enabled.has(tool.name) && session.hasMCPManagerTool(tool.name));
    return {
      state: reconnecting || servers.some(server => server.status === "connecting") ? "loading" as const : "ready" as const,
      generation,
      servers: servers.map(({ name, status }) => ({
        name, status, instructions: instructions.get(name),
        tools: tools.filter(tool => tool.mcpServerName === name).map(tool => tool.name),
        resources: manager.getServerResources(name)?.resources.map(resource => resource.uri) ?? [],
        prompts: manager.getServerPrompts(name)?.map(prompt => prompt.name) ?? [],
      })),
    };
  }

  return {
    retire,
    has(name: string) { return allowed() && session.hasMCPManagerTool(name); },
    resource(path: string) {
      // Validate against SDK insertion text without reading or resolving its content.
      const prefix = "mcp://";
      if (!allowed() || !path.startsWith(prefix)) return fail();
      const query = api.parseMentionQuery(api.mentionScopeToken("integrations", path.slice(prefix.length)));
      if (!query || !mentions.querySync(query).items.some(item => item.state && item.insertText === path)) return fail();
      return generation + "/" + path;
    },
    async request(message: McpCommand) {
      if (!allowed()) {
        await retire();
        if (message.action !== "catalog") return fail();
        return { state: "revoked" as const, servers: [] };
      }
      if (message.action === "catalog") return catalog();
      const server = manager.listServers().find(entry => entry.name === message.server);
      if (reconnecting || !server || message.generation !== generation) return fail();
      if (message.action === "reconnect") {
        generation = crypto.randomUUID();
        reconnecting = true;
        try {
          await manager.restartServer(server.name);
          await manager.ensureServerResources(server.name);
          if (!manager.getServerPrompts(server.name)?.length) await manager.refreshServerPrompts(server.name);
        } finally {
          reconnecting = false;
          notify();
        }
        if (!allowed()) return fail();
        return catalog();
      }
      const prompt = manager.getServerPrompts(server.name)?.find(entry => entry.name === message.prompt);
      if (server.status !== "connected" || !prompt) return fail();
      const args = api.mapPromptArguments(prompt.arguments, message.tokens);
      if (api.missingRequiredPromptArguments(prompt.arguments, args).length) return fail();
      const response = await manager.executePrompt(server.name, prompt.name, args, { signal: cancelled.signal });
      const contents = response?.messages[0]?.content;
      const content = Array.isArray(contents) ? contents.length === 1 ? contents[0] : undefined : contents;
      // The public preview can carry only one bounded text value.
      if (!allowed() || message.generation !== generation || response?.messages.length !== 1 ||
          content?.type !== "text" || !content.text || content.text.length > 512) return fail();
      return { text: content.text };
    },
  };
}
export type LocalMcp = ReturnType<typeof localMcp>;
