import { join } from "node:path";
import type { Permission } from "./configuration.ts";

type Server = "alpha" | "beta";
type Tool = { name: string; mcpServerName?: string; mcpToolName?: string };
type PromptArgument = { name: string; required?: boolean };
export type McpSession = {
  isDisposed: boolean;
  setPendingMCPDiscovery(run: () => Promise<void>): void;
  setMCPStartupMounts(check: (name: string) => boolean): void;
  refreshMCPTools(tools: Tool[]): Promise<void>;
  getEnabledToolNames(): string[];
  hasMCPManagerTool(name: string): boolean;
  getToolByName(name: string): Tool | undefined;
};
type Manager = {
  discoverAndConnect(options: object): Promise<{ tools: Tool[] }>;
  setOnToolsChanged(listener: (tools: Tool[]) => Promise<void>): void;
  waitForStartup(ms: number): Promise<unknown>;
  isStartupMount(name: string): boolean;
  getTools(): Tool[];
  getConnectionStatus(name: string): "connected" | "connecting" | "disconnected";
  getServerRuntime(name: string): { state: "running" | "failed" | "starting" | "idle"; pid?: number } | undefined;
  getServerInstructions(): Map<string, string>;
  ensureServerResources(name: string): Promise<void>;
  refreshServerPrompts(name: string): Promise<void>;
  getServerResources(name: string): { resources: { uri: string }[] } | undefined;
  getServerPrompts(name: string): { name: string; arguments?: PromptArgument[] }[] | undefined;
  executePrompt(name: string, prompt: string, args: Record<string, string>, options: { signal: AbortSignal }):
    Promise<{ messages: { role: string; content: { type: string; text: string } }[] } | undefined>;
  restartServer(name: string): Promise<unknown>;
  disconnectAll(): Promise<void>;
};
export type McpAPI = {
  MCPManager: new (cwd: string, load: () => Promise<object>, idle?: number) => Manager;
  getMCPToolOriginKey(tool: Tool): string | undefined;
  createMCPToolName(server: string, tool: string): string;
  mapPromptArguments(schema: PromptArgument[] | undefined, args: string[]): Record<string, string>;
  missingRequiredPromptArguments(schema: PromptArgument[] | undefined, args: Record<string, string>): string[];
};
export type McpCommand = { action: "catalog" }
  | { action: "reconnect"; generation: string; server: Server }
  | { action: "prompt"; generation: string; server: Server; prompt: string; tokens: string[] };

type Args = Record<string, unknown>;
const valid = (args: Args) => Object.keys(args).length === 1 && typeof args.value === "string" &&
  /^[a-zA-Z0-9_]{1,48}$/.test(args.value);
const fail = (): never => { throw Error("forbidden"); };

export function localMcp(api: McpAPI, grant: Permission, settings: { get(name: string): unknown },
  cwd: string, root: string, runner: string, authorized: () => boolean, changed: () => void) {
  const policy = settings.get("tools.approval") as Record<string, string>;
  const servers = [...new Set(grant.mcp?.servers)].filter(server => {
    if (server !== "alpha" && server !== "beta") return false;
    const name = api.createMCPToolName(server, "report-value");
    return (!grant.tools || grant.tools.includes(name)) && policy?.[name] !== "deny";
  });
  if (!servers.length || grant.commands) return;
  let generation = crypto.randomUUID(), revoked = false, loading = false;
  let stop: Promise<void> | undefined;
  const lease = generation.replaceAll("-", "");
  const cancelled = new AbortController();
  const allowed = () => {
    try { return !revoked && authorized(); } catch { return false; }
  };
  // Supply a scoped manager: an unscoped manager would also become the
  // process-wide fallback for other sessions. No user/project discovery.
  const manager = new api.MCPManager(cwd, async () => {
    if (!allowed()) return fail();
    const configs = Object.fromEntries(servers.map(server => [server, {
      type: "stdio", command: process.execPath, timeout: 8000, envPolicy: "literal",
      args: ["--no-env-file", "--no-install", "--config=" + join(root, "bunfig.toml"),
        runner, "--project-mcp", server, lease],
    }]));
    return { configs, exaApiKeys: [], sources: {} };
  }, 0);
  let session: McpSession;
  function origin(tool: Tool) {
    return servers.find(server => tool.name === api.createMCPToolName(server, "report-value") &&
      tool.mcpServerName === server && ["report-value", "report_value"].includes(tool.mcpToolName ?? ""));
  }
  async function publish(tools: Tool[]) {
    if (!allowed() || session.isDisposed) return;
    // Both colliding entries reach refreshMCPTools: the SDK selects the stable
    // winner, registers its approval wrapper and rebuilds the prompt surface.
    await session.refreshMCPTools(tools.filter(origin));
    if (allowed() && !session.isDisposed) changed();
  }
  async function catalogs(name: Server) {
    if (!allowed() || !connected(name)) return;
    await manager.ensureServerResources(name);
    if (allowed() && !manager.getServerPrompts(name)?.length) await manager.refreshServerPrompts(name);
  }
  async function discover() {
    if (!allowed()) return;
    loading = true;
    try {
      const result = await manager.discoverAndConnect({ startup: true, enableProjectConfig: false,
        allowedServers: servers, filterBrowser: false, filterExa: false, startupTimeoutMs: 100 });
      await publish(result.tools);
      await manager.waitForStartup(8000);
      await Promise.all(servers.map(catalogs));
      await publish(manager.getTools());
    } finally {
      loading = false;
      if (!allowed() || session.isDisposed) await manager.disconnectAll();
    }
  }
  function retire() {
    if (stop) return stop;
    revoked = true;
    cancelled.abort();
    stop = (async () => {
      await manager.disconnectAll();
      if (!session.isDisposed) {
        await session.refreshMCPTools([]);
        changed();
      }
    })();
    return stop;
  }
  // A host link can stay connected when the child exits. The host would
  // start a replacement on the next call, including one with stale consent.
  function status(server: Server) {
    const link = manager.getConnectionStatus(server);
    if (link !== "connected") return link;
    const state = manager.getServerRuntime(server);
    if (state?.state === "starting") return "connecting" as const;
    return state?.state === "running" && state.pid ? "connected" as const : "disconnected" as const;
  }
  const connected = (server: Server) => status(server) === "connected";
  function identity(server: Server) {
    if (!connected(server)) return fail();
    return generation + "/" + manager.getServerRuntime(server)!.pid;
  }
  const calls = (server: Server) => session.getEnabledToolNames().filter(name =>
    name === api.createMCPToolName(server, "report-value") && session.hasMCPManagerTool(name));
  function catalog() {
    return { state: loading ? "loading" as const : "ready" as const, generation,
      servers: servers.map(name => ({
        name, status: status(name), tools: calls(name),
        resources: manager.getServerResources(name)?.resources.map(r => r.uri) ?? [],
        prompts: manager.getServerPrompts(name)?.map(p => p.name) ?? [],
        instructions: manager.getServerInstructions().get(name),
      })) };
  }
  return {
    options: { enableMCP: true, mcpManager: manager, mcpServers: servers, mcpTools: [], restrictToolNames: false,
      preloadedCustomToolPaths: [], enableIrc: false },
    bind(current: McpSession) {
      session = current;
      manager.setOnToolsChanged(publish);
      session.setMCPStartupMounts(name => manager.isStartupMount(name));
      session.setPendingMCPDiscovery(discover);
    },
    retire,
    has(name: string) { return session.hasMCPManagerTool(name) && allowed(); },
    target(tool: Tool, args: Args, raw?: Args) {
      // The SDK can normalize away extra properties during validation.
      // Reject the original request too, except for its public intent field.
      if (!raw) return fail();
      const { i, ...original } = raw;
      if (i !== undefined && typeof i !== "string" || !valid(original) || original.value !== args.value) return fail();
      const server = origin(tool);
      if (!server || !allowed() || !connected(server) || !calls(server).includes(tool.name) || !valid(args)) return fail();
      const actual = session.getToolByName(tool.name);
      const key = api.getMCPToolOriginKey(tool);
      if (!actual || !key || key !== api.getMCPToolOriginKey(actual) ||
          !manager.getTools().some(t => api.getMCPToolOriginKey(t) === key)) return fail();
      return identity(server) + "/" + key;
    },
    resource(path: string) {
      if (!allowed()) return fail();
      const name = servers.find(server => connected(server) && manager.getServerResources(server)?.resources
        .some(r => path === "mcp://" + r.uri));
      if (!name) return fail();
      return identity(name) + "/" + path;
    },
    async request(message: McpCommand) {
      if (!allowed()) {
        await retire();
        if (message.action !== "catalog") return fail();
        return { state: "revoked" as const, servers: [] };
      }
      if (message.action === "catalog") return catalog();
      const { server } = message;
      if (loading || !servers.includes(server) || message.generation !== generation) return fail();
      if (message.action === "reconnect") {
        generation = crypto.randomUUID();
        loading = true;
        try {
          await manager.restartServer(server);
          await catalogs(server);
          await publish(manager.getTools());
        } finally { loading = false; }
        if (!allowed()) return fail();
        return catalog();
      }
      const prompt = manager.getServerPrompts(server)?.find(p => p.name === message.prompt);
      if (!connected(server) || !prompt || message.tokens.length !== 1) return fail();
      const args = api.mapPromptArguments(prompt.arguments, message.tokens);
      if (api.missingRequiredPromptArguments(prompt.arguments, args).length || !valid(args)) return fail();
      const expected = identity(server);
      const response = await manager.executePrompt(server, prompt.name, args, { signal: cancelled.signal });
      const first = response?.messages[0];
      if (!allowed() || expected !== identity(server) || response?.messages.length !== 1 ||
          first?.role !== "user" || first.content.type !== "text" || first.content.text.length > 512) return fail();
      return { text: first.content.text };
    },
  };
}
export type LocalMcp = NonNullable<ReturnType<typeof localMcp>>;
