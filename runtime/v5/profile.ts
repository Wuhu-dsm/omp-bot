import authorization from "./authorizations.json";
import { Database } from "bun:sqlite";
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync, type Stats } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { oauthBinding, type OAuthBinding } from "./public-values.ts";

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
  const project = workspace ? realpathSync(workspace) : dir("workspace");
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
    workspace: project,
    sessions: join(agent, "sessions", "v5"),
    db: join(bot, "product.db"),
    api: address("server"),
    internal: address("runner"),
  };
}
export type Profile = ReturnType<typeof profile>;
export type Role = "server" | "runner";

export function isDesktopPersonalProfile(p: Profile) {
  const parent = basename(dirname(p.root));
  return basename(p.root) === "default" && (parent === "omp-bot" || parent === ".omp-bot");
}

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

export type Target =
  { port: number; project?: true; personal?: never; oauth?: never } |
  { personal: string; oauth?: true; port?: never; project?: never } |
  { personal: true; oauth: true; port?: never; project?: never };
export type Options = Target & { p: Profile; sdkRoot: string; approvalMs: number; idleMs: number };

function target(args: string[], portValue?: string): Target {
  if (!args.length) return { port: 0 };
  if (args[0] === "--personal-oauth" && args.length <= 2 && portValue === undefined) {
    const personal = args[1];
    if (personal === undefined) return { personal: true, oauth: true };
    if (!authorization.personal.targets.includes(personal)) throw Error("not_configured");
    return { personal, oauth: true };
  }
  if (args[0] === "--personal" && args.length <= 2 && portValue === undefined) {
    const personal = args[1] ?? authorization.personal.targets[0];
    if (!personal || !authorization.personal.targets.includes(personal)) throw Error("not_configured");
    return { personal };
  }
  const project = args.length === 2 && args[1] === "--project";
  if (args.length === 1 || project && args[0] === "--loopback") {
    const port = Number(portValue);
    if (args[0] === "--loopback" && Number.isInteger(port) && port >= 1 && port <= 65535) return project ? { port, project: true } : { port };
  }
  throw Error("invalid_options");
}

export function modelArgs({ port, personal, project, oauth }: Target) {
  if (project) return ["--loopback", "--project"];
  if (personal === true) return ["--personal-oauth"];
  return personal ? [oauth ? "--personal-oauth" : "--personal", personal] : port ? ["--loopback"] : [];
}

export function privateKeyFile(st: Stats | undefined) {
  return !!st && st.isFile() && st.uid === process.getuid?.() && (st.mode & 0o7777) === 0o600 &&
    st.nlink === 1 && st.size >= 16 && st.size <= 513;
}

export function personalKeyPath(p: Profile) {
  return join(p.root, authorization.personal.credential);
}

export const oauthDirectory = (p: Profile) => join(p.root, "oauth");
export const oauthDatabase = (directory: string) => join(directory, "agent.db");
export const oauthBindingPath = (directory: string) => join(directory, "binding.json");

export function oauthStamp(p: Profile) {
  const directory = oauthDirectory(p);
  const st = lstatSync(directory, { throwIfNoEntry: false, bigint: true });
  if (!st) return;
  if (!st.isDirectory() || st.mode & 0o077n || Number(st.uid) !== process.getuid?.()) throw Error("insecure_profile");
  const file = oauthDatabase(directory);
  if (!privateFile(file)) return;
  for (const suffix of ["-wal", "-shm", "-journal"]) privateFile(file + suffix);
  const binding = oauthBindingPath(directory);
  const version = privateFile(binding) ? lstatSync(binding, { bigint: true }) : undefined;
  return [st.dev, st.ino, st.birthtimeNs, version?.ino, version?.ctimeNs].join(":");
}

export function activeOAuth(p: Profile): OAuthBinding | undefined {
  if (!oauthStamp(p)) return;
  const file = oauthBindingPath(oauthDirectory(p));
  if (privateFile(file)) return oauthBinding.parse(JSON.parse(readFileSync(file, "utf8")));
  // Stores issued before provider selection could only contain this identity.
  return { method: authorization.personal.oauth.method, provider: authorization.personal.oauth.method };
}

export function hasModelSource({ p, personal, port, oauth }: Options) {
  if (oauth) {
    const binding = activeOAuth(p);
    return !!binding && (personal === true || binding.provider === authorization.personal.oauth.method);
  }
  return personal ? privateKeyFile(lstatSync(personalKeyPath(p), { throwIfNoEntry: false })) : !!port;
}

export function loadOptions(args: string[] = []): Options {
  process.umask(0o077);
  const env = process.env;
  const p = profile(env.V5_ROOT ?? "", env.V5_WORKSPACE);
  if (!env.V5_SDK_ROOT || !isAbsolute(env.V5_SDK_ROOT)) throw Error("invalid_sdk_root");
  const sdkRoot = realpathSync(env.V5_SDK_ROOT);
  const approvalMs = Number(env.V5_APPROVAL_MS ?? 60000);
  const idleMs = Number(env.V5_IDLE_MS ?? 60000);
  if (![approvalMs, idleMs].every((v) => Number.isSafeInteger(v) && v >= 1000 && v <= 2147483647))
    throw Error("invalid_options");
  const selection = target(args, env.V5_MODEL_PORT);
  if (selection.personal && p.workspace !== join(p.root, "workspace")) throw Error("invalid_workspace");
  const temporary = ["/private/tmp/", "/private/var/folders/"].some(root => p.root.startsWith(root));
  if (selection.oauth && (process.platform !== "darwin" ||
      !temporary && (selection.personal !== true || !isDesktopPersonalProfile(p)))) throw Error("insecure_profile");
  if (selection.project) {
    const directory = env.V5_WORKSPACE;
    if (!directory || resolve(directory) !== p.workspace || p.workspace === "/" ||
        p.workspace === p.root || p.root.startsWith(p.workspace + "/") ||
        [p.home, p.bot, p.agent, p.daemon, p.temp, sdkRoot].some(x =>
          p.workspace === x || p.workspace.startsWith(x + "/"))) throw Error("invalid_workspace");
  }
  return { p, sdkRoot, ...selection, approvalMs, idleMs };
}

export function childEnv({ p, sdkRoot, port, approvalMs, idleMs }:
  Pick<Options, "p" | "sdkRoot" | "port" | "approvalMs" | "idleMs">): Record<string, string> {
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
    ...(port && { V5_MODEL_PORT: String(port) }),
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
