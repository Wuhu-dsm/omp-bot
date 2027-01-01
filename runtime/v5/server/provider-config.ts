import { mkdtempSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { checkedFile, folder } from "../preference-files.ts";
import { personalModelsFile, type Options } from "../profile.ts";
import { configurationKey } from "../project.ts";
import { customProviderProjection, type ProviderChange } from "../provider-config.ts";
import { projected } from "./models.ts";

function projection(value: unknown) {
  if (value && typeof value === "object" && "invalid" in value) throw Error("invalid_query");
  return customProviderProjection.parse(value);
}

export async function customProviders(options: Options, writable: () => boolean,
  edit?: { revision: string; change: ProviderChange }) {
  if (!options.oauth) throw Error("capability_required");
  const { p } = options;
  const revision = () => configurationKey(p, undefined, true);
  const before = revision();
  const unchanged = () => {
    if (before !== revision()) throw Error("stale_version");
  };
  if (!edit) {
    const directory = projection(await projected(options, { customProviders: true }));
    unchanged();
    return { ...directory, revision: before, writable: writable() };
  }
  const check = () => {
    if (!writable()) throw Error("read_only");
    if (edit.revision !== before) throw Error("stale_version");
    unchanged();
  };
  check();
  if (!folder(p.agent) || !folder(p.temp)) throw Error("read_only");
  const file = personalModelsFile(p) ?? join(p.agent, "models.yml");
  const staging = mkdtempSync(join(p.temp, "prefs-"));
  try {
    const data = projection(await projected(options, { scratch: staging, customProviders: edit.change }));
    const staged = join(staging, basename(file));
    checkedFile(staged, true, 256 * 1024);
    check();
    renameSync(staged, file);
    return { ...data, revision: revision(), writable: true };
  } finally { rmSync(staging, { recursive: true, force: true }); }
}
