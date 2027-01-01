import { lstatSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { oauthStamp, type Options, type Profile } from "./profile.ts";

export function diagnosticFiles(p: Profile) {
  const names = ["lsp.json", "lsp.yml", "lsp.yaml", ".lsp.json", ".lsp.yml", ".lsp.yaml"];
  return [p.agent, p.home].flatMap(dir => names.map(file => join(dir, file)));
}

// discovery/builtin.ts enumerates the directory, then reads these two
// workspace files. The alternate YAML name is only used for global settings.
const workspaceSettings = ["config.yml", "settings.json"];
const agentSettings = [...workspaceSettings, "config.yaml"];
const profileFiles = [...agentSettings, "models.yml", "models.yaml", "models.json"];

// Changes retire a prepared session before another prompt, including deletion
// and replacement at the same path. Store metadata hashes, never setting values.
export function configurationKey(options: Pick<Options, "p">) {
  const { p } = options;
  const digest = new Bun.SHA256();
  let remaining = 4096;
  function include(path: string, depth?: number) {
    const st = lstatSync(path, { throwIfNoEntry: false, bigint: true });
    if (!st) return;
    if (--remaining < 0 || (depth ?? 0) > 16 || !st.isDirectory() && (!st.isFile() || st.nlink !== 1n))
      throw Error("insecure_configuration");
    digest.update(JSON.stringify([path, ...[st.dev, st.ino, st.size, st.ctimeNs, st.mtimeNs].map(String)]));
    if (st.isDirectory() && depth !== undefined) {
      for (const name of readdirSync(path).sort()) include(join(path, name), depth + 1);
    }
  }
  digest.update(oauthStamp(p) ?? "signed-out");
  for (const dir of [p.agent, join(p.workspace, ".omp")]) {
    if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error("insecure_configuration");
    for (const file of profileFiles) include(join(dir, file));
    for (const folder of ["skills", "rules", "prompts", "commands"]) include(join(dir, folder), 0);
  }
  for (const path of diagnosticFiles(p)) include(path);
  for (const dir of [p.workspace, join(p.workspace, ".omp"), p.agent])
    for (const file of ["AGENTS.md", "SYSTEM.md", "SYSTEM_TEMPLATE.md", "APPEND_SYSTEM.md"]) include(join(dir, file));
  return digest.digest("hex");
}

export function preferenceScratch(p: Profile, path: string) {
  if (dirname(path) !== p.temp || !/^prefs-[a-zA-Z0-9]+$/.test(basename(path))) throw Error("invalid_staging");
  return path;
}
