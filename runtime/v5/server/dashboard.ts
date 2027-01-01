import { lstatSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Binding } from "@omp-bot/omp-adapter/history";
import { childEnv, modelArgs, oauthStamp, oauthStore, personalKeyPath, privateKeyFile, type Options } from "../profile.ts";
import { dashboard } from "../protocol.ts";
import authorization from "../authorizations.json";
import { configurationKey, projectGrant } from "../project.ts";
import type { Ledger } from "./ledger.ts";

type Result = ReturnType<typeof dashboard.parse>;
type Cache = { stamp: string; until: number; providers: Result["providers"];
  quota: NonNullable<NonNullable<Result["details"]>["quota"]> };

// No credential bytes in the Server. Rotation, revocation and permission
// changes invalidate the short-lived provider cache, including during a read.
function credentialStamp(options: Options) {
  if (options.oauth) return oauthStore(options.p) ? oauthStamp(options.p) ?? "initial" : undefined;
  if (!options.personal) return;
  const st = lstatSync(personalKeyPath(options.p), { throwIfNoEntry: false });
  if (st && privateKeyFile(st)) return [st.dev, st.ino, st.mtimeMs, st.ctimeMs, st.size].join(":");
}

async function read(options: Options, sources: Binding[], authorized: boolean, refresh = false) {
  const { p, sdkRoot } = options;
  // The upstream provider may generate a device id while preparing headers.
  // This private throwaway directory never becomes the product agent profile.
  const temp = mkdtempSync(join(p.temp, "usage-"));
  try {
    let output: unknown;
    const child = Bun.spawn([
      process.execPath, "--no-env-file", "--no-install", "--config=" + join(sdkRoot, "bunfig.toml"),
      join(import.meta.dir, "../runner/main.ts"), "--dashboard", ...(authorized ? modelArgs(options) : ["--browse"]),
    ], {
      env: { ...childEnv(authorized && options.project ? options : { ...options, port: 0 }), PI_CODING_AGENT_DIR: temp },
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
  private cached?: Cache;
  private pending?: { stamp?: string; fresh: boolean; result: Promise<Result> };
  constructor(private options: Options, private ledger: Ledger) {}

  async load(sources: Binding[], refresh: boolean, detailed = false) {
    const { p, project } = this.options;
    if (project && detailed) {
      const before = configurationKey(p, true);
      const result = await read(this.options, sources, true);
      if (!result.details || before !== configurationKey(p, true)) throw Error("unavailable");
      const grant = projectGrant(p);
      const permitted = authorization.providers.flatMap(({ id, models }) =>
        models.filter(model => !grant.models || grant.models.includes(model)).map(model => ({ provider: id, model })));
      // Historical activity survives withdrawal. Its account labels must not.
      result.details.attribution = result.details.attribution?.filter(row =>
        permitted.some(item => item.provider === row.provider && item.model === row.model));
      result.details.budgets = permitted.flatMap(({ model }) => {
        const limit = grant.limits?.[model];
        if (limit === undefined) return [];
        const remaining = this.ledger.remaining(model);
        return remaining === undefined ? [] : [{ model, limit, remaining, unit: "turns" as const, paused: remaining === 0 }];
      });
      return result;
    }
    const stamp = credentialStamp(this.options);
    let request = this.pending;
    if (!request || request.stamp !== stamp || refresh && !request.fresh) {
      const hit = !refresh && this.cached?.stamp === stamp && this.cached && this.cached.until > Date.now()
        ? this.cached : undefined;
      if (!hit) this.cached = undefined;
      const result = this.collect(sources, stamp, hit, refresh).finally(() => {
        if (this.pending?.result === result) this.pending = undefined;
      });
      request = this.pending = { stamp, fresh: !hit, result };
    }
    const result = await request.result;
    if (detailed) return result;
    const { details: _, ...overview } = result;
    return overview;
  }

  private async collect(sources: Binding[], stamp?: string, hit?: Cache, refresh = false): Promise<Result> {
    const result = await read(this.options, sources, !!stamp && !hit, refresh);
    if (!this.options.personal || !result.details) return result;
    if (!stamp || credentialStamp(this.options) !== stamp) {
      return { ...result, quotaStatus: "unavailable", providers: [], details: { timeZone: result.details.timeZone } };
    }
    // A cache hit can expire while the bound session files are being scanned.
    if (hit) {
      if (hit.until <= Date.now()) return this.collect(sources, stamp);
      return { ...result, quotaStatus: "available", providers: hit.providers, details: { ...result.details, quota: hit.quota } };
    }
    const quota = result.details.quota;
    if (quota) {
      const resets = quota.limits.flatMap(row => row.resetAt ?? []);
      if (quota.resetCredits?.expiresAt) resets.push(quota.resetCredits.expiresAt);
      this.cached = { stamp, quota, providers: result.providers, until: Math.min(quota.fetchedAt + 60_000, ...resets) };
    }
    return result;
  }
}
