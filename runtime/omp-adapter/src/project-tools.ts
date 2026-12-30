import type { LocalMcp } from "./project-mcp.ts";
import type { languageScope } from "./project-diagnostics.ts";
import { lstatSync } from "node:fs";
import { readdir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";

export const projectTools = ["read", "grep", "glob", "edit", "write", "bash"];
const staged = ["ast_edit", "reject", "resolve"];
const permitted = new Set([...projectTools, "ast_grep", "lsp", ...staged]);
const mutable = new Set(["edit", "write", "bash", "ast_edit"]);
const denied = "项目权限不足，工具未执行。";
const unavailable = "当前项目未启用此工具。";
const isId = (value: string) => /^[A-Za-z0-9_:.|-]{1,160}$/.test(value);

type SettingsView = { get(key: string): unknown };
type Args = Record<string, unknown>;
type Tool = {
  name: string;
  execute?(id: string, args: Args, signal?: AbortSignal, ...rest: unknown[]): unknown;
  approvalTargets?(args: Args): string[];
  openArgStream?: unknown;
};
type Call = { tool: Tool; args: Args; toolCall: { id: string; arguments?: Args } };
type Preflight = { block?: boolean; reason?: string; args?: Args };
export type ProjectSession = {
  agent: { beforeToolCall?(call: Call, signal?: AbortSignal): Promise<Preflight | undefined> };
  peekQueueInvoker(): unknown;
  peekPendingInvoker(): unknown;
  clearPendingInvokers(): void;
  getToolByName(name: string): Tool | undefined;
  getAllToolNames(): string[];
  setActiveToolsByName(names: string[], options: { modeSwitch: boolean }): Promise<void>;
  getActiveToolNames(): string[];
  getEnabledToolNames(): string[];
  getMountedToolCommandNames(): string[];
  skills: readonly Skill[];
};

type Skill = { name: string; filePath: string; baseDir: string };
type Split = { path: string; sel?: string };
export type ReadSDK = {
  InternalUrlRouter: { instance(): {
    split(input: string): Split;
    locate(input: string, context: { skills: readonly Skill[] }, options: { localOnly: true }): Promise<string | null>;
  } };
  splitPathAndSelPreferringLiteral(path: string, cwd: string): Promise<Split>;
  resolveReadPath(path: string, cwd: string): Promise<string>;
  parseSel(sel?: string): { kind: string };
};

// Include denied tools here so their restriction can still be inspected
// and reset. Dynamic MCP tools require live discovery and are not builtins.
export function projectBuiltins(allowed: string[] = projectTools) {
  return [...new Set(allowed)].filter(name => permitted.has(name));
}

export function projectToolOptions(cwd: string, settings: SettingsView, allowed: string[] = projectTools) {
  if (!lstatSync(cwd).isDirectory() || settings.get("tools.approvalMode") !== "always-ask")
    throw Error("invalid_project_permissions");
  const policy = settings.get("tools.approval") as Args | undefined;
  const valid = projectBuiltins(allowed).filter(name => policy?.[name] !== "deny" &&
    !(mutable.has(name) && policy?.[name] === "allow") && !(name === "edit" && settings.get("edit.mode") === "magic"));
  // Explicit --tools pins ordinary tools. Only the SDK's preview verbs can
  // change presentation, and only on the separately authorized surface.
  const commands = settings.get("tools.commands") === true && staged.every(name => valid.includes(name)) &&
    settings.get("dev.autoqa") === false && !policy?.reject && !policy?.resolve;
  const toolNames = commands ? valid : valid.filter(name => !staged.includes(name));
  return { toolNames, autoApprove: false, allowRestrictedCustomTools: false, customTools: [],
    ...(commands || settings.get("memory.backend") === "hindsight"
      ? { restrictToolNames: false, preloadedCustomToolPaths: [], enableIrc: false } : {}),
    enableLsp: toolNames.includes("lsp") && policy?.lsp === "prompt", lspReadOnly: true };
}

function stamp(path: string, directory = false) {
  const st = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!st) return "";
  if (st.isSymbolicLink() || (directory ? !st.isDirectory() : !st.isFile() || st.nlink !== 1n))
    throw Error(denied);
  return [st.dev, st.ino, ...(directory ? [] : [st.size, st.mtimeNs, st.ctimeNs])].join(".");
}

function pathParts(value: string) {
  if (!value || value !== value.trim() || value.length > 1024 || !/^[\p{L}\p{M}\p{N}_. /-]+$/u.test(value))
    throw Error(denied);
  const parts = value.split("/");
  if (parts.some(part => !part || part.startsWith(".") || part !== part.trim())) throw Error(denied);
  return parts;
}

function fileStamp(root: string, value: string, create = false) {
  const parts = pathParts(value);
  const name = parts.pop()!;
  const marks: string[] = [];
  let parent = root;
  for (const part of parts) {
    parent = join(parent, part);
    const dir = stamp(parent, true);
    if (!dir) throw Error(denied);
    marks.push(dir);
  }
  const file = stamp(join(parent, name));
  if (!file && !create) throw Error(denied);
  return [...marks, file].join("/");
}

export function assertProjectFile(root: string, relative: string): void {
  if (!stamp(root, true) || !fileStamp(root, relative)) throw Error(denied);
}

// Searches walk descendants inside the native SDK. Reject links and special
// files before handing it a directory, including links in a nested subtree.
async function searchable(root: string, value: string, visibleOnly: boolean, signal?: AbortSignal) {
  const simple = value.replace(/^(?:\.\/)?/, "");
  if (simple && simple !== "." && !/^[\p{L}\p{M}\p{N}_. /*?-]+$/u.test(simple)) throw Error(denied);
  const parts = simple === "." || !simple ? [] : simple.split("/");
  if (parts.some(p => !p || p.startsWith(".") || p !== p.trim())) throw Error(denied);
  let path = root;
  for (const part of parts) {
    if (/[*?]/.test(part)) break;
    path = join(path, part);
    const st = lstatSync(path);
    if (st.isFile()) return stamp(path);
    if (!st.isDirectory()) throw Error(denied);
  }
  const dirs = [path];
  while (dirs.length) {
    signal?.throwIfAborted();
    const dir = dirs.pop()!;
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) {
        // Only an explicit hidden:false reaches the SDK's non-hidden walk.
        // Still reject links and unusual files, including linked ignore files.
        if (visibleOnly && entry.isDirectory()) continue;
        if (!visibleOnly && !(entry.name === ".git" && entry.isDirectory())) throw Error(denied);
      }
      const child = join(dir, entry.name);
      if (entry.isDirectory()) dirs.push(child);
      else if (!entry.isFile() || !stamp(child)) throw Error(denied);
    }
  }
  return stamp(path, true);
}

// A single literal argument. No quoting, redirection, operators, launch
// options, or compound shell programs may reach the special command host.
function decision({ tool, args }: Call) {
  const text = tool.name === "bash" ? args.command :
    ["reject", "resolve"].includes(tool.name) && typeof args.reason === "string" ? tool.name + " " + args.reason : null;
  if (typeof text !== "string" || Object.keys(args).length !== 1) return;
  const match = /^(reject|resolve) ([A-Za-z][A-Za-z0-9_-]{0,63})$/.exec(text);
  if (match && match[0] === text) return { name: match[1]!, reason: match[2]! };
}

async function readTarget(session: ProjectSession, root: string, source: string, access: Access) {
  const api = access.read;
  const router = api.InternalUrlRouter.instance();
  const internal = source.startsWith("skill://") || source.startsWith("local://");
  // Keep literal probing inside the authorized namespace.
  if (!internal) pathParts(source.split(":")[0]!);
  const { path, sel } = internal ? router.split(source) : await api.splitPathAndSelPreferringLiteral(source, root);
  if (sel !== undefined && !["tail", "raw", "lines"].includes(api.parseSel(sel).kind)) throw Error(denied);
  if (path.startsWith("skill://")) {
    const skills = session.skills;
    const requested = path.slice("skill://".length);
    const candidates = skills.filter(s => requested === s.name || requested.startsWith(s.name + "/"));
    // An SDK-issued namespace can contain a collision suffix such as ~2.
    // Validate only a resource path below that exact name as a user path.
    const prefix = candidates.sort((a, b) => b.name.length - a.name.length)[0]?.name;
    if (!prefix || requested.length > 1024) throw Error(denied);
    if (requested !== prefix) pathParts(requested.slice(prefix.length + 1));
    const file = await router.locate(path, { skills }, { localOnly: true });
    if (!file || await realpath(file) !== file) throw Error(denied);
    const owner = candidates.find(s => file === resolve(s.filePath) || file.startsWith(resolve(s.baseDir) + "/"));
    // hide/manualSkills only suppress listing. The SDK's session skill set
    // already omits disabled or ignored skills and owns the collision names.
    if (!owner) throw Error(denied);
    const bases = [join(root, ".omp/skills"), join(access.agent, "skills")];
    const base = bases.find(dir => file.startsWith(dir + "/") && resolve(owner.filePath).startsWith(dir + "/"));
    if (!base || await realpath(owner.filePath) !== resolve(owner.filePath)) throw Error(denied);
    return file + ":" + fileStamp(base, file.slice(base.length + 1));
  }
  const spill = /^local:\/\/(0|[1-9][0-9]{0,15})\.log$/.exec(path);
  if (spill) {
    if (!access.artifact(spill[1]!)) throw Error(denied);
    const file = join(access.journal.slice(0, -".jsonl".length), "local", spill[1] + ".log");
    const current = stamp(file);
    if (!current || await realpath(file) !== file) throw Error(denied);
    return current;
  }
  const current = fileStamp(root, path);
  if (await api.resolveReadPath(path, root) !== join(root, path)) throw Error(denied);
  return current;
}

export async function target(session: ProjectSession, root: string, call: Call, access: Access, signal?: AbortSignal) {
  const { tool, args } = call;
  const action = decision(call);
  if (action) return action.name + ":" + action.reason;
  switch (tool.name) {
    case "bash": {
      const command = args.command;
      if (typeof command !== "string" || Object.keys(args).some(key => key !== "command")) throw Error(denied);
      if (command === "/bin/pwd") return command;
      if (!access.shellRead || !session.getActiveToolNames().includes("read")) throw Error(denied);
      const read = /^\/bin\/cat ([\w][\w./-]*\.(?:txt|md|log))$/.exec(command);
      if (read && command === read[0]) return fileStamp(root, read[1]!);
      const match = /^\/usr\/bin\/cmp ([\w][\w./-]*) ([\w][\w./-]*)$/.exec(command);
      if (!match || command !== match[0]) throw Error(denied);
      return [command, fileStamp(root, match[1]!), fileStamp(root, match[2]!)].join(":");
    }
    case "edit": {
      // The SDK interprets its edit dialect, including rename destinations.
      const files = tool.approvalTargets?.(args);
      if (!files?.length) throw Error(denied);
      return files.map(path => fileStamp(root, path)).join(":");
    }
    case "ast_edit": {
      if (!Array.isArray(args.paths) || args.paths.length !== 1 || typeof args.paths[0] !== "string" ||
          !Array.isArray(args.ops) || JSON.stringify(args.ops).length > 2048) throw Error(denied);
      return fileStamp(root, args.paths[0]);
    }
    case "write": {
      if (typeof args.path !== "string" || typeof args.content !== "string" || args.content.startsWith("#!"))
        throw Error(denied);
      return fileStamp(root, args.path, true);
    }
    case "grep": case "glob": case "ast_grep": {
      if (args.hidden === true || args.gitignore === false || args.paths !== undefined || args.pattern && tool.name === "glob")
        throw Error(denied);
      if (args.path !== undefined && typeof args.path !== "string") throw Error(denied);
      return searchable(root, args.path ?? ".", tool.name === "glob" && args.hidden === false, signal);
    }
    case "lsp": {
      if (!access.language || args.action !== "diagnostics" || Object.keys(args).length !== 2 ||
          typeof args.file !== "string" || !args.file.endsWith(".ompdiag")) throw Error(denied);
      const source = fileStamp(root, args.file);
      if (lstatSync(join(root, args.file)).size > 131072) throw Error(denied);
      return source + ":" + await access.language.check(call.toolCall.id, args.file);
    }
    case "read": {
      if (typeof args.path !== "string") throw Error(denied);
      if (access.mcp && args.path.startsWith("mcp://")) return access.mcp.resource(args.path);
      return readTarget(session, root, args.path, access);
    }
    default:
      if (access.mcp?.has(tool.name)) return access.mcp.target(tool, args, call.toolCall.arguments);
      throw Error(unavailable);
  }
}

export type Access = {
  current(): boolean;
  read: ReadSDK;
  language?: ReturnType<typeof languageScope>;
  mcp?: LocalMcp;
  shellRead: boolean;
  agent: string;
  journal: string;
  artifact(id: string): boolean;
  confirm(description: string, call: string, signal?: AbortSignal): Promise<boolean>;
};
type Check = { name: string; tool: Tool; validate(): Promise<boolean>; stage?: { label: string; unchanged(): boolean } };

export function guardProjectTools(session: ProjectSession, cwd: string, allowed: string[], access: Access) {
  const identity = stamp(cwd, true);
  const permitted = new Set(allowed);
  let revoked = false;
  const checks = new Map<string, Check>();
  let pending: { invoker: unknown; stage: NonNullable<Check["stage"]>; resolving?: string } | undefined;
  const discard = () => {
    if (pending) session.clearPendingInvokers();
    pending = undefined;
  };
  const clear = () => {
    discard();
    checks.clear();
  };
  const current = () => !revoked && access.current() && !!identity && identity === stamp(cwd, true);
  const enabled = (name: string, signal?: AbortSignal) =>
    !signal?.aborted && current() && session.getEnabledToolNames().includes(name);
  // The SDK prepares the entire batch before dispatch. A later call can wait
  // for consent while an earlier read is still queued. Guard this session's
  // actual SDK entry once, retaining its receiver, arguments and approval UI.
  const guarded = new WeakSet<Tool>();
  const guardDispatch = (tool: Tool) => {
    if (guarded.has(tool)) return;
    const execute = tool.execute;
    if (!execute) throw Error(denied);
    tool.execute = async (id, args, signal, ...rest) => {
      const check = checks.get(id);
      if (check?.tool !== tool || signal?.aborted || !await check.validate() ||
          checks.get(id) !== check || !enabled(check.name, signal)) throw Error(denied);
      return execute.call(tool, id, args, signal, ...rest);
    };
    guarded.add(tool);
  };
  const inventory = () => ({
    registered: session.getAllToolNames(),
    active: session.getActiveToolNames(),
    enabled: session.getEnabledToolNames(),
    mounted: session.getMountedToolCommandNames(),
  });
  const initial = inventory();
  if ([...initial.enabled, ...initial.active, ...initial.mounted].some(name => !permitted.has(name)))
    throw Error("unexpected_tool");
  // The SDK edit stream can materialize a diff before the user sees an approval.
  // Disable that one speculative reader on this instance. The loop still emits
  // toolcall deltas and executes the validated edit via its normal SDK wrapper.
  const edit = session.getToolByName("edit");
  if (edit?.openArgStream) Object.defineProperty(edit, "openArgStream", { value: undefined });

  const prior = session.agent.beforeToolCall?.bind(session.agent);
  session.agent.beforeToolCall = async (ctx, signal) => {
    const name = ctx.tool.name, id = ctx.toolCall.id;
    if (!isId(id) || (!permitted.has(name) && !access.mcp?.has(name)) || !session.getEnabledToolNames().includes(name))
      return { block: true, reason: unavailable };
    try {
      if (!current() || signal?.aborted || checks.has(id)) throw Error(denied);
      let expected = await target(session, cwd, ctx, access, signal);
      const result = await prior?.(ctx, signal);
      if (result?.block) return result;
      const call = { ...ctx, args: result?.args ?? ctx.args };
      if (result?.args) expected = await target(session, cwd, call, access, signal);
      const action = decision(call);
      if (!current() || signal?.aborted || action && !permitted.has(action.name)) throw Error(denied);
      if (name === "read" && access.shellRead && typeof call.args.path === "string" && call.args.path.startsWith("mcp://")) {
        const accepted = await access.confirm("读取本地服务资源\n" + call.args.path.slice(6), id, signal);
        if (!accepted || !current() || signal?.aborted || expected !== await target(session, cwd, call, access, signal))
          throw Error(denied);
      }
      if (name === "ast_edit" && (session.peekPendingInvoker() || Array.from(checks.values()).some(c => c.stage)))
        throw Error(denied);
      if (action && pending?.resolving) throw Error(denied);
      if (action?.name === "resolve") {
        // resolve has SDK read tier even though the pending callback writes.
        // Bind the second consent to the original preview and file identity.
        const snapshot = pending;
        const ready = () => snapshot && pending === snapshot && session.peekPendingInvoker() === snapshot.invoker &&
          !session.peekQueueInvoker() && snapshot.stage.unchanged() && current() && !signal?.aborted;
        if (!snapshot || !ready()) throw Error(denied);
        snapshot.resolving = id;
        try {
          const consent = await access.confirm("应用语法修改\n" + snapshot.stage.label + "\n" + action.reason, id, signal);
          if (!consent || !ready()) throw Error(denied);
        } catch {
          if (pending === snapshot) discard();
          throw Error(denied);
        }
      }
      if (!enabled(name, signal) || checks.has(id)) throw Error(denied);
      guardDispatch(ctx.tool);
      const check: Check = {
        name, tool: ctx.tool,
        stage: name === "ast_edit" ? {
          label: JSON.stringify(call.args),
          unchanged: () => expected === fileStamp(cwd, (call.args.paths as string[])[0]!),
        } : undefined,
        async validate() {
          try {
            const active = () => checks.get(id) === check && enabled(name, signal);
            return active() && expected === await target(session, cwd, call, access, signal) && active();
          } catch { return false; }
        },
      };
      checks.set(id, check);
      return result;
    } catch {
      return { block: true, reason: denied };
    }
  };
  return {
    inventory,
    async sideTool(id: string, tool: Tool, args: Args, signal: AbortSignal) {
      if (!isId(id) || !permitted.has(tool.name) || !["read", "grep", "glob"].includes(tool.name)) return false;
      if (typeof args.path === "string" && args.path.startsWith("mcp://")) return false;
      const call = { tool, args, toolCall: { id } };
      try {
        if (!enabled(tool.name, signal)) return false;
        const expected = await target(session, cwd, call, access, signal);
        return enabled(tool.name, signal) && expected === await target(session, cwd, call, access, signal) &&
          enabled(tool.name, signal);
      } catch { return false; }
    },
    get revoked() { return revoked; },
    async revoke(preparing = false) {
      revoked = true;
      clear();
      await access.language?.stop();
      if (preparing) await session.setActiveToolsByName([], { modeSwitch: true });
    },
    finished(id: string, ok: boolean) {
      access.language?.finished(id);
      const stage = checks.get(id)?.stage;
      checks.delete(id);
      const invoker = session.peekPendingInvoker();
      if (stage && ok && invoker && !revoked) pending = { stage, invoker };
      if (pending?.resolving === id) delete pending.resolving;
      if (!invoker) pending = undefined;
    },
    clear() { clear(); return access.language?.stop(); },
    approval(id: string) { return checks.get(id); },
  };
}
