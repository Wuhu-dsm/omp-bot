import { join } from "node:path";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import type { Options } from "../profile.ts";

type Request = { id: string; before: string; prefix: string; suffix?: string; accepted?: boolean };

export interface Engine {
  ready(): Promise<void>;
  complete(before: string, prefix: string): Promise<{ suffix: string } | null>;
  feedback(before: string, prefix: string, suffix: string, accepted: boolean): Promise<void>;
  persist(): Promise<void>;
  close(): Promise<void>;
}

export async function predict(options: Options, load: (root: string, state: string) => Promise<Engine>) {
  if (!process.send || !process.connected) throw Error("missing_ipc");
  const state = join(options.p.agent, "prediction");
  mkdirSync(state, { mode: 0o700, recursive: true });
  const pid = join(state, "worker.pid");
  const engine = load(options.sdkRoot, state);
  let tail = engine.then(async (native) => {
    await native.ready();
    writeFileSync(pid, String(process.pid), { mode: 0o600 });
  });
  const end = new Promise<void>((resolve) => process.once("disconnect", resolve));
  process.on("message", (message) => {
    const { id, before, prefix, suffix, accepted } = message as Request;
    tail = tail.then(async () => {
      const native = await engine;
      let value = "";
      if (suffix && accepted !== undefined) {
        await native.feedback(before, prefix, suffix, accepted);
        await native.persist();
      } else value = (await native.complete(before, prefix))?.suffix ?? "";
      if (process.connected) process.send?.({ id, value });
    }).catch(() => { if (process.connected) process.send?.({ id }); });
  });
  try {
    await end;
    await tail;
  } finally {
    await (await engine).close();
    rmSync(pid, { force: true });
  }
}
