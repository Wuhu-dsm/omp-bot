import { constants, lstat, open, realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

export type MentionPathAPI = {
  parseMentionQuery(token: string): { trigger: string; prefix: string; query: string } | null;
};

function relative(path: string) {
  return path.length <= 512 && !path.startsWith("~") && !/[\p{Cc}\p{Zl}\p{Zp}"\\]/u.test(path) &&
    path.split("/").every(part => part && !part.startsWith(".") && part.toLowerCase() !== "node_modules");
}

export async function allowedFile(root: string, path: string, directory: boolean): Promise<boolean> {
  if (directory && path.endsWith("/")) path = path.slice(0, -1);
  if (root === "/" || !relative(path) || path.trim() !== path) return false;
  const target = join(root, path);
  try {
    if (await realpath(target) !== target) return false;
    const st = await lstat(target);
    return directory ? st.isDirectory() : st.isFile() && st.nlink === 1;
  } catch { return false; }
}

// Native discovery reads the shared config before returning the repo. Check
// worktree boundaries first. Git itself resolves refs, packs and candidates.
async function pointer(root: string, path: string, prefix = "") {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = await file.stat();
    if (!st.isFile() || st.nlink !== 1 || st.size > 4096) throw Error("forbidden");
    const line = (await file.readFile("utf8")).trim();
    if (!line.startsWith(prefix) || line.length === prefix.length || /[\r\n\0]/.test(line)) throw Error("forbidden");
    const target = resolve(dirname(path), line.slice(prefix.length).trim());
    if (!target.startsWith(root + "/") || await realpath(target) !== target) throw Error("forbidden");
    return target;
  } finally { await file.close(); }
}

export async function localGit(root: string) {
  const dot = join(root, ".git");
  const direct = (await lstat(dot)).isDirectory();
  const tree = direct ? dot : await pointer(root, dot, "gitdir: ");
  const common = direct ? tree : await pointer(root, join(tree, "commondir"));
  if (!direct && (dirname(tree) !== join(common, "worktrees") ||
      await pointer(root, join(tree, "gitdir")) !== dot)) return false;
  const head = await lstat(join(tree, "HEAD"));
  if (!head.isFile() || head.nlink !== 1) return false;
  for (const name of ["commondir", "config", "packed-refs", "refs", "refs/heads", "refs/tags"]) {
    const st = await lstat(join(common, name)).catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!st) continue;
    if (name === "commondir") return false;
    if (name.startsWith("refs") ? !st.isDirectory() : !st.isFile() || st.nlink !== 1) return false;
  }
  return true;
}

export async function mentionAccess(root: string, token: string, api: MentionPathAPI) {
  const parsed = api.parseMentionQuery(token);
  if (parsed?.trigger !== "@" || parsed.prefix !== token || root === "/" ||
      await realpath(root).catch(() => null) !== root) return { files: false, git: false };
  // Tab can move any namespace to Files. Validate the SDK's actual search
  // directory even if the original token selected a different category.
  const query = parsed.query.trim();
  const dir = query.endsWith("/") ? query : dirname(query);
  const files = !query || (relative(query.endsWith("/") ? query.slice(0, -1) : query) &&
    (dir === "." || await allowedFile(root, dir, true)));
  return { files, git: await localGit(root).catch(() => false) };
}

// The full SSH capability also reads personal files, follows links and expands
// environment variables. Supply the SDK host with alias names only.
export async function workspaceAliases(root: string) {
  if (!await allowedFile(root, "ssh.json", false)) return [];
  const path = join(root, "ssh.json");
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = await file.stat();
    if (!st.isFile() || st.nlink !== 1 || st.size > 65536) return [];
    const bytes = Buffer.alloc(st.size);
    if ((await file.read(bytes)).bytesRead !== st.size) return [];
    const hosts = JSON.parse(bytes.toString("utf8"))?.hosts;
    if (!hosts || typeof hosts !== "object" || Array.isArray(hosts)) return [];
    return Object.keys(hosts).filter(name => /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,47}$/u.test(name) &&
      encodeURIComponent(name).length < 480 && typeof hosts[name]?.host === "string" && hosts[name].host.trim());
  } catch { return []; }
  finally { await file.close(); }
}
