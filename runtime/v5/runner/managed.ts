import { dirname, join } from "node:path";
import type { Grants } from "../execution.ts";
import { checkedFile } from "../preference-files.ts";
import type { Options } from "../profile.ts";
import { configurationKey } from "../project.ts";
import { inSnapshot, master, names, source, vaultPath, type AliasRequest } from "../secret-scope.ts";

type Operation = AliasRequest | { action: "resolve"; title: string };
type Query = (sdk: string, key: Uint8Array, root: string, titles: string[], action: Operation) => Promise<unknown>;

async function query(options: Options, invoke: Query, root: string, op: Operation) {
  const allowed = names(options);
  if ("title" in op && !allowed.some(alias => alias.title === op.title &&
      (op.action === "resolve" ? alias.delegate : alias.manage))) throw Error("read_only");
  const key = checkedFile(join(dirname(vaultPath(options, source)), master), false, 32)!;
  try { return await invoke(options.sdkRoot, key, root, allowed.map(row => row.title), op); }
  finally { key.fill(0); }
}

// No caller of the settings projection can request the executor's resolver.
export async function inspectAliases(options: Options, invoke: Query, root: string, op: AliasRequest) {
  if (!root || !["list", "add", "remove"].includes(op.action)) throw Error("forbidden");
  const result = await query(options, invoke, root, op);
  if (!result || typeof result !== "object" || "value" in result) throw Error("unavailable");
  return result;
}

export async function resolveGrants(options: Options, invoke: Query, grants: Grants) {
  const valid = () => options.project && configurationKey(options.p, true) === grants.revision;
  const entries: { grant: string; value: string }[] = [];
  for (const entry of grants.entries) {
    if ("value" in entry) { entries.push(entry); continue; }
    if (!valid()) throw Error("attachment_unavailable");
    const result = await inSnapshot(options, false, root =>
      query(options, invoke, root, { action: "resolve", title: entry.managed }));
    if (!result || typeof result !== "object" || !("value" in result) || typeof result.value !== "string" || !valid())
      throw Error("attachment_unavailable");
    entries.push({ grant: entry.grant, value: result.value });
  }
  return { revision: grants.revision, entries };
}
