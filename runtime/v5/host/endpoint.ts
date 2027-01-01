import { randomBytes } from "node:crypto";
import { chmodSync, lstatSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Server } from "node:net";
import { acquire, isDesktopPersonalProfile, privateFile, type Options, type Profile, type Role, type Target } from "../profile.ts";

const version = 1;
export const accountServiceRevision = 5;
const socketPath = (p: Profile, role: Role) => role === "server" ? p.api : p.internal;
const recordPath = (p: Profile, role: Role) => join(p.bot, role + ".instance");

type Owner = Target & {
  version: number;
  revision?: number;
  pid: number;
  supervisor: number;
  socket: string;
  stage: string;
};

function socketIdentity(path: string) {
  const st = lstatSync(path, { throwIfNoEntry: false, bigint: true });
  if (!st) return;
  if (!st.isSocket() || Number(st.uid) !== process.getuid?.() || Number(st.mode) & 0o077)
    throw Error("insecure_socket");
  return [st.dev, st.ino, st.birthtimeNs].join("-");
}

function recorded(file: string): Owner | undefined {
  if (!privateFile(file)) return;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    if (e instanceof SyntaxError || (e as NodeJS.ErrnoException).code === "ENOENT") return;
    throw e;
  }
}

export function instance(p: Profile, role: Role) {
  const path = socketPath(p, role);
  const id = socketIdentity(path);
  if (!id) return;
  const row = recorded(recordPath(p, role));
  if (!row) {
    if (!socketIdentity(path)) return;
    throw Error("unknown_endpoint");
  }
  if (row.version !== version) throw Error("incompatible_version");
  if (row.socket !== id || !Number.isSafeInteger(row.pid) || row.pid <= 0)
    throw Error("endpoint_replaced");
  return row;
}

export function checkWorkspace(p: Profile, bind = false) {
  const path = join(p.bot, "workspace");
  if (privateFile(path)) {
    if (readFileSync(path, "utf8") !== p.workspace) throw Error("workspace_mismatch");
  } else if (bind) {
    writeFileSync(path, p.workspace, { flag: "wx", mode: 0o600 });
  }
}

/** Only under the role's exclusive lease. Never unlink a replacement socket. */
function retire(p: Profile, role: Role, current: Owner | undefined) {
  const record = recordPath(p, role);
  if (current) {
    unlinkSync(socketPath(p, role));
  } else {
    const pending = recorded(record);
    if (pending && pending.version !== version) throw Error("incompatible_version");
    if (pending && /^[a-f0-9]{10}$/.test(pending.stage)) {
      const unfinished = join(p.root, pending.stage);
      if (pending.socket && socketIdentity(unfinished) === pending.socket) unlinkSync(unfinished);
    }
  }
  if (privateFile(record)) unlinkSync(record);
}

export function releasedRunner(p: Profile) {
  const guard = acquire(p, "runner");
  if (!guard) return null;
  try {
    retire(p, "runner", instance(p, "runner"));
    return guard;
  } catch (e) {
    guard.close();
    throw e;
  }
}

function bindDomain({ p, personal, project, oauth }: Options, mayUpgradeBrowse?: () => boolean) {
  const path = join(p.bot, "domain");
  const scope = project ? "project" : oauth ? "personal-oauth" : "local";
  if (!privateFile(path)) {
    if (project && lstatSync(p.db, { throwIfNoEntry: false })) throw Error("incompatible_domain");
    writeFileSync(path, scope, { flag: "wx", mode: 0o600 });
    return;
  }
  const previous = readFileSync(path, "utf8");
  if (previous === scope) return;
  if (previous !== "local" || personal !== true || !isDesktopPersonalProfile(p) || !mayUpgradeBrowse?.())
    throw Error("incompatible_domain");
  const staging = path + "." + randomBytes(5).toString("hex");
  writeFileSync(staging, scope, { flag: "wx", mode: 0o600, flush: true });
  try { renameSync(staging, path); }
  finally { rmSync(staging, { force: true }); }
}

export function ownEndpoint(options: Options, role: Role, mayUpgradeBrowse?: () => boolean) {
  const { p, port, personal, project, oauth } = options;
  const lock = acquire(p, role);
  if (!lock) throw Error("instance_alive");
  const path = socketPath(p, role);
  const record = recordPath(p, role);
  const previous = instance(p, role);
  if (role === "server") {
    const restarting = Number(process.env.V5_RESTART_DELAY) > 0;
    if (restarting && previous?.supervisor !== process.ppid) throw Error("superseded");
    const runner = instance(p, "runner");
    if (runner && (runner.port !== port || runner.personal !== personal || runner.project !== project ||
        runner.oauth !== oauth)) {
      const guard = acquire(p, "runner");
      if (!guard) throw Error("incompatible_runner");
      guard.close();
    }
    for (const suffix of ["", "-wal", "-shm", "-journal", ".pre-v1"]) privateFile(p.db + suffix, 0o022);
    checkWorkspace(p, true);
    bindDomain(options, mayUpgradeBrowse);
  }
  retire(p, role, previous);
  const stage = randomBytes(5).toString("hex");
  const temporary = join(p.root, stage);
  let identity: string | undefined;
  process.once("exit", () => {
    try {
      if (identity && identity === socketIdentity(path)) {
        unlinkSync(path);
        if (recorded(record)?.socket === identity) unlinkSync(record);
      }
    } finally {
      lock.close();
    }
  });
  return (server: Server) => server.listen(temporary, () => {
    chmodSync(temporary, 0o600);
    identity = socketIdentity(temporary);
    const row = { version, revision: oauth ? accountServiceRevision : undefined,
      stage, pid: process.pid, supervisor: process.ppid, port, personal, project, oauth, socket: identity };
    writeFileSync(record, JSON.stringify(row), { flag: "wx", mode: 0o600 });
    renameSync(temporary, path);
  });
}
