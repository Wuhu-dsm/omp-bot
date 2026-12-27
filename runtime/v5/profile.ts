import { Database } from "bun:sqlite";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { join, resolve } from "node:path";

function privateDir(dir: string) {
  mkdirSync(dir, { mode: 0o700, recursive: true });
  const st = lstatSync(dir);
  if (
    !st.isDirectory() ||
    st.isSymbolicLink() ||
    (process.platform !== "win32" && (st.uid !== process.getuid?.() || (st.mode & 0o077) !== 0))
  )
    throw Error("insecure_profile");
  return realpathSync(dir);
}

/** A validation profile is deliberately separate from every installed OMP profile. */
export function profile(root: string) {
  if (!root) throw Error("missing_profile");
  root = privateDir(resolve(root));
  const dir = (name: string) => privateDir(join(root, name));
  const bot = dir("bot"),
    agent = dir("agent"),
    daemon = dir("daemon"),
    home = dir("home");
  const temp = dir("tmp"),
    workspace = dir("workspace");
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
    workspace,
    sessions: join(agent, "sessions", "v5"),
    db: join(bot, "product.db"),
    api: address("server"),
    internal: address("runner"),
  };
}
export type Profile = ReturnType<typeof profile>;

export function credential(p: Profile, role: "server" | "runner") {
  const file = join(p.bot, role + ".token");
  if (!existsSync(file)) {
    try {
      writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
  const st = lstatSync(file);
  if (!st.isFile() || (process.platform !== "win32" && st.mode & 0o077)) throw Error("insecure_token");
  const key = readFileSync(file, "utf8");
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error("invalid_token");
  return key;
}

export type Options = { p: Profile; sdkRoot: string; port: number; approvalMs: number; idleMs: number };
export function loadOptions(): Options {
  const env = process.env;
  const p = profile(env.V5_ROOT ?? "");
  const sdkRoot = realpathSync(env.V5_SDK_ROOT ?? join(import.meta.dir, "../../vendor/oh-my-pi"));
  const port = Number(env.V5_MODEL_PORT);
  const approvalMs = Number(env.V5_APPROVAL_MS ?? 60000);
  const idleMs = Number(env.V5_IDLE_MS ?? 60000);
  if (
    !Number.isInteger(port) ||
    port <= 0 ||
    port > 65535 ||
    ![approvalMs, idleMs].every((v) => Number.isSafeInteger(v) && v >= 1000 && v <= 2147483647)
  )
    throw Error("invalid_options");
  return { p, sdkRoot, port, approvalMs, idleMs };
}

/** Allowlist only. Set before starting Bun, including the SDK's native children. */
export function childEnv({ p, sdkRoot, port, approvalMs, idleMs }: Options): Record<string, string> {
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
    XDG_CACHE_HOME: join(p.home, ".cache"),
    XDG_CONFIG_HOME: join(p.home, ".config"),
    XDG_DATA_HOME: join(p.home, ".data"),
    PI_NO_TITLE: "1",
    OMP_DAEMON_IDLE_GRACE_MS: "1000",
    GIT_CONFIG_GLOBAL: join(p.home, ".gitconfig"),
    V5_ROOT: p.root,
    V5_SDK_ROOT: sdkRoot,
    V5_MODEL_PORT: String(port),
    V5_APPROVAL_MS: String(approvalMs),
    V5_IDLE_MS: String(idleMs),
  };
}

/** Separate rollback-journal files serve only as process locks, never as task storage. */
export function acquire(p: Profile, role: "server" | "runner") {
  const lock = new Database(join(p.bot, role + ".lock"));
  try {
    lock.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE");
    return lock;
  } catch (e) {
    lock.close();
    if ((e as { code?: string }).code === "SQLITE_BUSY") return null;
    throw e;
  }
}
export function ownEndpoint(p: Profile, role: "server" | "runner") {
  const lock = acquire(p, role);
  if (!lock) throw Error("instance_alive");
  const file = role === "server" ? p.api : p.internal;
  if (process.platform !== "win32" && existsSync(file)) {
    if (!lstatSync(file).isSocket()) throw Error("not_a_socket");
    unlinkSync(file);
  }
  process.once("exit", () => lock.close());
  return file;
}
