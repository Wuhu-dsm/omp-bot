import { spawn } from "node:child_process";
import { connect } from "node:net";
import { join } from "node:path";
import { channel } from "../channel.ts";
import { acquire, childEnv, credential, isDesktopPersonalProfile, loadOptions, modelArgs, type Options } from "../profile.ts";
import { success } from "../protocol.ts";
import { accountServiceRevision, checkWorkspace, instance } from "./endpoint.ts";

type Ready = { version: 1; epoch: number };
type Retiring = { retiring: string };

async function discover({ p, port, personal, project, oauth }: Options): Promise<Ready | Retiring | undefined> {
  const owner = instance(p, "server");
  if (!owner) return;
  // Two first launches can race before the winning server binds its workspace.
  checkWorkspace(p);
  const token = credential(p, "server", false);
  const sameTarget = owner.port === port && owner.personal === personal &&
    owner.project === project && owner.oauth === oauth;
  const browse = personal === true && isDesktopPersonalProfile(p) &&
    owner.port === 0 && !owner.personal && !owner.project && !owner.oauth;
  const upgrading = browse || oauth && sameTarget && (owner.revision ?? 0) < accountServiceRevision;
  return new Promise((resolve, reject) => {
    const socket = connect(p.api);
    let connected = false;
    let stopping = false;
    const timer = setTimeout(() => socket.destroy(), 2000);
    const send = channel(socket, (raw) => {
      if (stopping) {
        const frame = success("service.stop", raw);
        if (frame.id === 2) resolve({ retiring: owner.socket });
        else reject(Error("incompatible_service"));
        socket.destroy();
        return;
      }
      const frame = success("hello", raw);
      const ready = frame.result as Ready;
      if (frame.id !== 1 || ready.version !== owner.version) reject(Error("incompatible_service"));
      else if (upgrading) {
        // Retire the authenticated previous service before opening the same data.
        if (instance(p, "server")?.socket === owner.socket) {
          stopping = true;
          send({ jsonrpc: "2.0", id: 2, method: "service.stop", params: {} });
          return;
        }
        resolve(undefined);
      } else if (!sameTarget || oauth && owner.revision !== accountServiceRevision)
        reject(Error("incompatible_service"));
      else resolve({ version: ready.version, epoch: ready.epoch });
      socket.destroy();
    }, () => {
      clearTimeout(timer);
      try {
        if (!connected || upgrading && instance(p, "server")?.socket !== owner.socket) resolve(undefined);
        else reject(Error("handshake_failed"));
      } catch (error) { reject(error); }
    });
    socket.once("error", (error: NodeJS.ErrnoException) => {
      if (!["ENOENT", "ECONNREFUSED"].includes(error.code ?? "")) reject(Error("endpoint_unavailable"));
    });
    socket.once("connect", () => {
      connected = true;
      send({ jsonrpc: "2.0", id: 1, method: "hello", params: { version: 1, token, capabilities: ["desktop"] } });
    });
  });
}

const supervise = `
for delay in 0 0.25 0.5 1 2; do
  /bin/sleep "$delay"
  V5_RESTART_DELAY="$delay" "$@"
  status=$?
  case "$status" in 0|78) exit "$status";; esac
done
exit 75`;

function launch(options: Options) {
  const service = join(import.meta.dir, "../server/main.ts");
  const child = spawn("/bin/sh", [
    "-c", supervise, "omp-service", process.execPath, "--no-env-file", "--no-install",
    service, ...modelArgs(options),
  ], {
    detached: true, cwd: options.p.home, env: childEnv(options), stdio: "ignore",
  });
  child.unref();
  return child;
}

async function start(options: Options) {
  const { p } = options;
  checkWorkspace(p);
  let lock: ReturnType<typeof acquire> = null;
  const until = performance.now() + 7000;
  let child: ReturnType<typeof launch> | undefined;
  let retiring: string | undefined;
  try {
    while (performance.now() < until) {
      if (retiring && instance(p, "server")?.socket === retiring) {
        await Bun.sleep(35);
        continue;
      }
      const ready = await discover(options);
      if (ready && !("retiring" in ready)) return ready;
      retiring = ready?.retiring;
      if (child?.exitCode != null) throw Error("service_start_failed");
      // A contender may release the startup lease without publishing a service.
      lock ??= acquire(p, "host");
      if (lock && !child) {
        const guard = acquire(p, "server");
        if (guard) {
          guard.close();
          child = launch(options);
        }
      }
      await Bun.sleep(35);
    }
    throw Error("service_start_timeout");
  } finally {
    lock?.close();
  }
}

if (import.meta.main) {
  try {
    const ready = await start(loadOptions(process.argv.slice(2)));
    console.log(JSON.stringify(ready));
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    console.error(/^[a-z_]+$/.test(message) ? message : "service_unavailable");
    process.exitCode = 1;
  }
}
