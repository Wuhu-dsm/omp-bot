import { spawn } from "node:child_process";
import { connect } from "node:net";
import { join } from "node:path";
import { channel } from "../channel.ts";
import { acquire, childEnv, credential, loadOptions, type Options } from "../profile.ts";
import { success } from "../protocol.ts";
import { checkWorkspace, instance } from "./endpoint.ts";

type Ready = { version: 1; epoch: number };

async function discover({ p, port }: Options): Promise<Ready | undefined> {
  const owner = instance(p, "server");
  if (!owner) return;
  // Two first launches can race before the winning server binds its workspace.
  checkWorkspace(p);
  const token = credential(p, "server", false);
  return new Promise((resolve, reject) => {
    const socket = connect(p.api);
    let connected = false;
    const timer = setTimeout(() => socket.destroy(), 2000);
    const send = channel(socket, (raw) => {
      const frame = success("hello", raw);
      const ready = frame.result as Ready;
      if (frame.id !== 1 || ready.version !== owner.version || owner.port !== port)
        reject(Error("incompatible_service"));
      else resolve({ version: ready.version, epoch: ready.epoch });
      socket.destroy();
    }, () => {
      clearTimeout(timer);
      if (connected) reject(Error("handshake_failed"));
      else resolve(undefined);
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
    service, ...(options.port ? ["--loopback"] : []),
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
  try {
    while (performance.now() < until) {
      const ready = await discover(options);
      if (ready) return ready;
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
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 1 || args[0] !== "--loopback")) throw Error("invalid_options");
    const ready = await start(loadOptions(args.length === 1));
    console.log(JSON.stringify(ready));
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    console.error(/^[a-z_]+$/.test(message) ? message : "service_unavailable");
    process.exitCode = 1;
  }
}
