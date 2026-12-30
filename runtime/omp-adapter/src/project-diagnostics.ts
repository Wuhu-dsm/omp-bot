import { join } from "node:path";

type Candidate = Record<string, unknown>;
export type LanguageAPI = {
  refreshConfig(cwd: string, policy: { projectConfig: false; localBinaries: false }): object;
  getServersForFile(config: object, file: string): [string, Candidate][];
  getActiveOrPendingClient(config: Candidate, cwd: string): Promise<unknown>;
  shutdownStaleClients(cwd: string, next: Candidate[]): Promise<unknown>;
};

// The pinned SDK caches language clients per cwd, not per conversation.
// One diagnostic call owns its cwd until the SDK has reaped its process.
const leases = new Map<string, symbol>();
export function languageScope(api: LanguageAPI, cwd: string, runner: string, sdkRoot: string) {
  const token = Symbol();
  let active: string | undefined;
  let cleanup: Promise<void> | undefined;
  const allowed = {
    command: process.execPath, resolvedCommand: process.execPath,
    args: ["--no-env-file", "--no-install", "--config=" + join(sdkRoot, "bunfig.toml"), runner, "--diagnostics"],
    fileTypes: [".ompdiag"], rootMarkers: ["."], languageId: "typescript",
  };
  function stop() {
    if (!active) return cleanup;
    active = undefined;
    // Invalidating a still-initializing client kills it without waiting for
    // process exit. Join only an existing startup before the SDK shuts it down.
    cleanup = api.getActiveOrPendingClient(allowed, cwd)
      .then(() => api.shutdownStaleClients(cwd, [])).then(() => {
        if (leases.get(cwd) === token) leases.delete(cwd);
        cleanup = undefined;
      });
    // Keep a failed teardown fenced and propagate the error at the run boundary.
    void cleanup.catch(() => {});
    return cleanup;
  }
  return {
    async check(id: string, file: string) {
      if (cleanup) await cleanup;
      if (active && active !== id || leases.has(cwd) && leases.get(cwd) !== token) throw Error("diagnostics_busy");
      const config = api.refreshConfig(cwd, { projectConfig: false, localBinaries: false });
      const matching = api.getServersForFile(config, join(cwd, file));
      if (matching.length > 1 || matching.some(([name, value]) =>
        name !== "omp-local" || !Bun.deepEquals(value, allowed, true))) throw Error("untrusted_language_server");
      active = id;
      leases.set(cwd, token);
      await api.shutdownStaleClients(cwd, matching.map(([, entry]) => entry));
      return String(matching.length);
    },
    finished(id: string) { if (id === active) void stop(); },
    stop,
  };
}
