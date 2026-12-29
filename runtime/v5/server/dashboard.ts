import { lstatSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Binding } from "@omp-bot/omp-adapter/history";
import { childEnv, modelArgs, privateKeyFile, type Options } from "../profile.ts";
import { dashboard } from "../protocol.ts";

type Result = ReturnType<typeof dashboard.parse>;
type Cache = { stamp: string; until: number; providers: Result["providers"] };

// No credential bytes in the Server. Rotation, revocation and permission
// changes invalidate the short-lived provider cache, including during a read.
function credentialStamp(options: Options) {
  if (!options.kimi) return;
  const st = lstatSync(join(options.p.root, "kimi.key"), { throwIfNoEntry: false });
  if (st && privateKeyFile(st)) return [st.dev, st.ino, st.mtimeMs, st.ctimeMs, st.size].join(":");
}

async function read(options: Options, sources: Binding[], probe: boolean) {
  const { p, sdkRoot } = options;
  // The upstream provider may generate a device id while preparing headers.
  // This private throwaway directory never becomes the product agent profile.
  const temp = mkdtempSync(join(p.temp, "usage-"));
  try {
    let output: unknown;
    const child = Bun.spawn([
      process.execPath, "--no-env-file", "--no-install", "--config=" + join(sdkRoot, "bunfig.toml"),
      join(import.meta.dir, "../runner/main.ts"), "--dashboard", ...(probe ? modelArgs(options) : []),
    ], {
      env: { ...childEnv({ ...options, port: 0 }), PI_CODING_AGENT_DIR: temp },
      cwd: p.home, stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: 11_000, killSignal: "SIGKILL",
      ipc(data, worker) { output = data; worker.disconnect(); },
    });
    child.send(sources.map(({ sdk, file }) => ({ sdk, file })));
    if (await child.exited !== 0) throw Error("unavailable");
    return dashboard.parse(output);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export class Dashboards {
  private cached?: Cache;
  private pending?: Promise<Result>;
  constructor(private options: Options) {}

  load(sources: Binding[], refresh: boolean) {
    return this.pending ??= this.collect(sources, refresh).finally(() => { this.pending = undefined; });
  }

  private async collect(sources: Binding[], refresh: boolean) {
    const stamp = credentialStamp(this.options);
    const now = Date.now();
    const cached = this.cached;
    const hit = !refresh && cached && cached.stamp === stamp && cached.until > now ? cached : undefined;
    if (!hit) this.cached = undefined;
    const result = await read(this.options, sources, !!stamp && !hit);
    if (!this.options.kimi) return result;
    if (!stamp || credentialStamp(this.options) !== stamp) {
      this.cached = undefined;
      return { ...result, quotaStatus: "unavailable" as const, providers: [] };
    }
    if (hit) return { ...result, quotaStatus: "available" as const, providers: hit.providers };
    if (result.quotaStatus === "available") {
      const providers = result.providers;
      const resets = providers.flatMap(card => card.windows.flatMap(row => row.resetAt ?? []));
      this.cached = { stamp, providers, until: Math.min(now + 60_000, ...resets) };
    }
    return result;
  }
}
