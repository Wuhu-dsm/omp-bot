import { lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkedFile, folder } from "./preference-files.ts";
import type { Options } from "./profile.ts";
import { projectGrant } from "./project.ts";

const cap = 2 * 1024 * 1024;
export const source = "secret-source", managed = "desktop-secrets";
export const master = "master.fixture";
export type AliasRequest = { action: "list" } | { action: "add" | "remove"; title: string };

export function names(options: Options) {
  const { p } = options;
  if (!options.project) throw Error("not_configured");
  const { preferences, protectedInput } = projectGrant(p);
  if (!preferences?.namedSecrets?.length || preferences.readOnly) throw Error("read_only");
  return preferences.namedSecrets.map(({ title, manage, delegate }) => ({
    title, manage, delegate: delegate && !!protectedInput,
  }));
}

// The SDK's UserSecretStore.open writes even on inspection. Only open closed,
// single-file SDK snapshots under the job's private temporary directory. A
// live WAL, a replaced directory or a linked file is never a valid source.
export function vaultPath(options: Options, scope: typeof managed | typeof source) {
  const base = options.p.agent, root = join(base, scope);
  if (!folder(base) || folder(root) && readdirSync(root).some(file =>
    file !== "agent.db" && !(scope === source && file === master))) throw Error("read_only");
  return join(root, "agent.db");
}

export function stageVault(path: string) {
  if (!folder(path) || readdirSync(path).some(file => file !== "agent.db" && file !== "incoming"))
    throw Error("unavailable");
  const staged = join(path, "agent.db");
  checkedFile(staged, true, cap);
  return staged;
}

export async function inSnapshot<T>(options: Options, incoming: boolean, run: (root: string) => Promise<T>) {
  if (!options.project || !folder(options.p.temp)) throw Error("read_only");
  const scratch = mkdtempSync(join(options.p.temp, "prefs-"));
  try {
    const copy = (scope: typeof source | typeof managed, destination: string) => {
      const file = vaultPath(options, scope);
      if (lstatSync(file, { throwIfNoEntry: false }))
        writeFileSync(join(destination, "agent.db"), checkedFile(file, false, cap)!, { mode: 0o600, flag: "wx" });
    };
    if (incoming) {
      const seed = join(scratch, "incoming");
      mkdirSync(seed, { mode: 0o700 });
      copy(source, seed);
    }
    copy(managed, scratch);
    return await run(scratch);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}
