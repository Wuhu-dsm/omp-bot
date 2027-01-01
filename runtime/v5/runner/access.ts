import { basename, dirname } from "node:path";
import { preferenceScratch } from "../project.ts";
import { oauthStore, modelsFile, type Options, type Profile } from "../profile.ts";

export function readDomain({ p }: Options, scratch?: string) {
  if (scratch) preferenceScratch(p, scratch);
  return { workspace: p.workspace, agent: p.agent, oauthDatabase: oauthStore(p), modelConfig: modelsFile(p) };
}

// Reuse module imports across cold reads. A new request reopens the SDK registry and settings.
export async function readProjections<Q extends { scratch?: string }>(options: Options,
    read: (root: string, domain: ReturnType<typeof readDomain>, query?: Q) => Promise<unknown>, reload = () => options) {
  if (!process.connected || !process.send || process.env.PI_CODING_AGENT_DIR !== options.p.agent)
    throw Error("invalid_catalog");
  const closed = new Promise<void>(resolve => process.once("disconnect", resolve));
  let pending = Promise.resolve();
  process.on("message", message => {
    const { id, query } = message as { id: string; query?: Q };
    pending = pending.then(async () => {
      if (!process.connected) return;
      if (query?.scratch !== undefined) throw Error("invalid_staging");
      const current = reload();
      const value = JSON.stringify(await read(current.sdkRoot, readDomain(current), query));
      if (process.connected) process.send?.({ id, value });
    }).catch(() => { if (process.connected) process.send?.({ id }); });
  });
  await closed;
}

export function readerChannel(p: Profile, prefix: "mentions-" | "usage-") {
  const isolated = process.env.PI_CODING_AGENT_DIR;
  if (!process.send || !process.connected || !isolated || dirname(isolated) !== p.temp || !basename(isolated).startsWith(prefix))
    throw Error(prefix === "usage-" ? "invalid_dashboard_profile" : "invalid_completion_profile");
  return new Promise<void>(resolve => process.once("disconnect", resolve));
}

export function loginAccess({ p }: Options) {
  return { agent: p.agent, workspace: p.workspace, oauthDatabase: oauthStore(p) };
}
