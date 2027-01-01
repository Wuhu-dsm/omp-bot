import { lstatSync } from "node:fs";
import { join } from "node:path";

export const projectTools = ["read", "grep", "glob", "edit", "write", "bash"];
const staged = ["ast_edit", "reject", "resolve"];
const permitted = new Set([...projectTools, "ast_grep", "lsp", ...staged]);
const mutable = new Set(["edit", "write", "bash", "ast_edit"]);
const denied = "项目权限不足，工具未执行。";

type SettingsView = { get(key: string): unknown };
export type ProjectSession = {
  getAllToolNames(): string[];
  getActiveToolNames(): string[];
  getEnabledToolNames(): string[];
  getMountedToolCommandNames(): string[];
};

// Include denied tools here so their restriction can still be inspected
// and reset. Dynamic MCP tools require live discovery and are not builtins.
export function projectBuiltins(allowed: string[] = projectTools) {
  return [...new Set(allowed)].filter(name => permitted.has(name));
}

export function projectToolOptions(cwd: string, settings: SettingsView, allowed: string[] = projectTools) {
  if (!lstatSync(cwd).isDirectory())
    throw Error("invalid_project_permissions");
  const policy = settings.get("tools.approval") as Record<string, unknown> | undefined;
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

export function toolInventory(session: ProjectSession) {
  return {
    registered: session.getAllToolNames(),
    active: session.getActiveToolNames(),
    enabled: session.getEnabledToolNames(),
    mounted: session.getMountedToolCommandNames(),
  };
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
