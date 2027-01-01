import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Binding } from "@omp-bot/omp-adapter/history";
import { childEnv, type Options } from "../profile.ts";
import { dashboard } from "../protocol.ts";
import { configurationKey } from "../project.ts";

async function read(options: Options, sources: Binding[], refresh: boolean) {
  const { p, sdkRoot } = options;
  // The upstream provider may generate a device id while preparing headers.
  // This private throwaway directory never becomes the product agent profile.
  const temp = mkdtempSync(join(p.temp, "usage-"));
  try {
    let output: unknown;
    const child = Bun.spawn([
      process.execPath, "--no-env-file", "--no-install", "--config=" + join(sdkRoot, "bunfig.toml"),
      join(import.meta.dir, "../runner/main.ts"), "--dashboard",
    ], {
      env: { ...childEnv(options), PI_CODING_AGENT_DIR: temp },
      cwd: p.home, stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: 11_000, killSignal: "SIGKILL",
      ipc(data, worker) { output = data; worker.disconnect(); },
    });
    child.send({ sources: sources.map(({ sdk, file }) => ({ sdk, file })), refresh });
    if (await child.exited !== 0) throw Error("unavailable");
    return dashboard.parse(output);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export class Dashboards {
  constructor(private options: Options) {}

  async load(sources: Binding[], refresh: boolean, detailed = false) {
    const revision = configurationKey(this.options);
    const result = await read(this.options, sources, refresh);
    if (revision !== configurationKey(this.options)) throw Error("stale_version");
    if (detailed) return result;
    const { details: _, ...overview } = result;
    return overview;
  }
}
