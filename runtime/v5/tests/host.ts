import { connect } from "node:net";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { childEnv, credential, type Options } from "../profile.ts";
import { instance as endpoint } from "../host/endpoint.ts";
import { Peer, run, until, alive, type Lab } from "./fixture.ts";

export function launch(options: Options, loopback = false, env: Record<string, string> = {}) {
  return Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      join(import.meta.dir, "../host/main.ts"),
      ...(loopback ? ["--loopback"] : []),
    ],
    { cwd: options.p.workspace, env: { ...childEnv(options), ...env }, stdout: "pipe", stderr: "pipe" },
  );
}

export async function start(options: Options, loopback = false) {
  const child = launch(options, loopback);
  if ((await child.exited) !== 0) throw Error(await new Response(child.stderr).text());
  return JSON.parse(await new Response(child.stdout).text()) as { epoch: number; version: number };
}

export function instance(options: Options, role = "server") {
  return JSON.parse(readFileSync(join(options.p.bot, role + ".instance"), "utf8")) as {
    pid: number;
    supervisor: number;
    stage: string;
    version: number;
  };
}

export async function attach(options: Options, conversation?: string) {
  const s = connect(options.p.api);
  await new Promise<void>((ok, fail) => s.once("connect", ok).once("error", fail));
  const peer = new Peer(s);
  await peer.rpc("hello", { version: 1, token: credential(options.p, "server"), capabilities: ["desktop"] });
  if (conversation) {
    const grant = await peer.rpc<{ access: string }>("sessions.edit", { conversation });
    if (grant.access !== "edit") throw Error("missing editing authority");
    await peer.rpc("approvals.focus", { conversation });
  }
  return peer;
}

export async function withModel(body: Parameters<typeof run>[0], setup?: (lab: Lab) => void | Promise<void>) {
  return run(async (lab) => {
    lab.options.idleMs = 1500;
    await setup?.(lab);
    await start(lab.options, true);
    try {
      await body(lab);
    } catch (error) {
      if (!existsSync(lab.p.api)) {
        const orphan = endpoint(lab.p, "runner");
        if (orphan && alive(orphan.pid)) {
          process.kill(orphan.pid, "SIGTERM");
          await until(() => !alive(orphan.pid), 3500, "failed test runner cleanup");
        }
      }
      throw error;
    } finally {
      if (existsSync(lab.p.api)) {
        const peer = await attach(lab.options);
        await peer.rpc("service.stop");
        peer.close();
        await until(() => !existsSync(lab.p.api), 12000, "orderly test shutdown");
      }
    }
  });
}
