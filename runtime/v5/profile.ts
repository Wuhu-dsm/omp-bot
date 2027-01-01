import { Database } from "bun:sqlite";
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { isAbsolute, join, resolve } from "node:path";

function privateDir(dir: string) {
  mkdirSync(dir, { mode: 0o700, recursive: true });
  const st = lstatSync(dir);
  if (!st.isDirectory() || (process.platform !== "win32" && (st.uid !== process.getuid?.() || st.mode & 0o077)))
    throw Error("insecure_profile");
  return realpathSync(dir);
}

export function privateFile(path: string, permissions = 0o077) {
  const st = lstatSync(path, { throwIfNoEntry: false });
  if (!st) return false;
  if (!st.isFile() || st.nlink !== 1 ||
      (process.platform !== "win32" && (st.uid !== process.getuid?.() || st.mode & permissions)))
    throw Error("insecure_file");
  return true;
}

export function profile(root: string, workspace?: string) {
  if (!root || !isAbsolute(root)) throw Error("missing_profile");
  root = privateDir(resolve(root));
  const dir = (name: string) => privateDir(join(root, name));
  const bot = dir("bot"),
    agent = dir("agent"),
    daemon = dir("daemon"),
    home = dir("home"),
    temp = dir("tmp");
  if (workspace && (!isAbsolute(workspace) || !lstatSync(workspace).isDirectory()))
    throw Error("invalid_workspace");
  const directory = workspace ? realpathSync(workspace) : dir("workspace");
  const tag = createHash("sha256").update(root).digest("hex").slice(0, 24);
  function address(role: "server" | "runner") {
    if (process.platform === "win32") return "\\\\.\\pipe\\omp-v5-" + tag + "-" + role;
    const file = join(root, role + ".sock");
    if (Buffer.byteLength(file) > 102) throw Error("socket_path_too_long");
    return file;
  }
  return {
    root,
    bot,
    agent,
    daemon,
    home,
    temp,
    workspace: directory,
    sessions: join(agent, "sessions", "v5"),
    db: join(bot, "product.db"),
    api: address("server"),
    internal: address("runner"),
  };
}
export type Profile = ReturnType<typeof profile>;
export type Role = "server" | "runner";

export function credential(p: Profile, role: Role, create = true) {
  const file = join(p.bot, role + ".token");
  if (!privateFile(file)) {
    if (!create) throw Error("missing_token");
    writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
  }
  const key = readFileSync(file, "utf8");
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error("invalid_token");
  return key;
}

export type Options = { p: Profile; sdkRoot: string; approvalMs: number; idleMs: number };

export const oauthDirectory = (p: Profile) => join(p.root, "oauth");
export const oauthRevision = (p: Profile) => join(p.bot, "oauth.revision");

export function oauthStore(p: Profile, create = false) {
  const directory = oauthDirectory(p);
  if (create) privateDir(directory);
  const st = lstatSync(directory, { throwIfNoEntry: false });
  if (!st) return;
  if (!st.isDirectory() || st.mode & 0o077 || st.uid !== process.getuid?.()) throw Error("insecure_profile");
  const file = join(directory, "agent.db");
  const exists = privateFile(file);
  for (const suffix of ["-wal", "-shm", "-journal"]) privateFile(file + suffix);
  if (create || exists) return file;
}

export function oauthStamp(p: Profile) {
  const revision = oauthRevision(p);
  if (!privateFile(revision)) return;
  const changed = lstatSync(revision, { bigint: true });
  return [changed.dev, changed.ino, changed.ctimeNs].join(":");
}

export function modelsFile({ agent }: Pick<Profile, "agent">) {
  // Resolve only files in the current App-owned SDK directory. The registry
  // still owns parsing, validation, and the model/credential projection.
  const paths = ["models.yml", "models.yaml", "models.json"].map(name => join(agent, name));
  return paths.filter(path => privateFile(path))[0];
}

export function hasModelSource({ p }: Options) {
  return !!oauthStore(p) || !!modelsFile(p);
}

export function loadOptions(args: string[] = []): Options {
  if (args.length) throw Error("invalid_options");
  process.umask(0o077);
  const env = process.env;
  const approvalMs = Number(env.V5_APPROVAL_MS ?? 60000);
  const idleMs = Number(env.V5_IDLE_MS ?? 60000);
  if (![approvalMs, idleMs].every(v => Number.isSafeInteger(v) && v >= 1000 && v <= 2147483647))
    throw Error("invalid_options");
  const p = profile(env.V5_ROOT ?? "", env.V5_WORKSPACE);
  if (!env.V5_SDK_ROOT || !isAbsolute(env.V5_SDK_ROOT)) throw Error("invalid_sdk_root");
  const sdkRoot = realpathSync(env.V5_SDK_ROOT);
  if (p.workspace === "/" || p.workspace === p.root || p.root.startsWith(p.workspace + "/") ||
      [p.home, p.bot, p.agent, p.daemon, p.temp, sdkRoot].some(dir =>
        p.workspace === dir || p.workspace.startsWith(dir + "/"))) throw Error("invalid_workspace");
  return { p, sdkRoot, approvalMs, idleMs };
}

export function childEnv({ p, sdkRoot, approvalMs, idleMs }:
  Pick<Options, "p" | "sdkRoot" | "approvalMs" | "idleMs">): Record<string, string> {
  const os: Record<string, string> = {};
  for (const key of ["PATH", "SystemRoot", "SYSTEMROOT", "ComSpec", "PATHEXT", "WINDIR", "SHELL"]) {
    if (process.env[key]) os[key] = process.env[key]!;
  }
  return {
    ...os,
    LANG: "en_US.UTF-8",
    HOME: p.home,
    USERPROFILE: p.home,
    APPDATA: p.home,
    LOCALAPPDATA: p.home,
    TEMP: p.temp,
    TMP: p.temp,
    TMPDIR: p.temp,
    BUN_TMPDIR: p.temp,
    OMP_BOT_HOME: p.bot,
    PI_CODING_AGENT_DIR: p.agent,
    OMP_DAEMON_DIR: p.daemon,
    PI_NATIVES_DIR: join(sdkRoot, "packages/natives/native"),
    BUN_CONFIG_NO_INSTALL: "1",
    BUN_INSTALL_CACHE_DIR: join(p.temp, "cache"),
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
    XDG_CACHE_HOME: join(p.home, ".cache"),
    XDG_CONFIG_HOME: join(p.home, ".config"),
    XDG_DATA_HOME: join(p.home, ".data"),
    PI_NO_TITLE: "1",
    OMP_DAEMON_IDLE_GRACE_MS: "1000",
    GIT_CONFIG_GLOBAL: join(p.home, ".gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    V5_ROOT: p.root,
    V5_WORKSPACE: p.workspace,
    V5_SDK_ROOT: sdkRoot,
    V5_APPROVAL_MS: String(approvalMs),
    V5_IDLE_MS: String(idleMs),
  };
}

export function acquire(p: Profile, role: Role | "host") {
  const path = join(p.bot, role + ".lock");
  privateFile(path);
  privateFile(path + "-journal");
  const lock = new Database(path);
  try {
    lock.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE");
    return lock;
  } catch (e) {
    lock.close();
    if ((e as { code?: string }).code === "SQLITE_BUSY") return null;
    throw e;
  }
}
