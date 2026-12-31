import { basename, dirname, join } from "node:path";
import { configurationKey, loginScope, projectGrant } from "../project.ts";
import { constants, openSync, fstatSync, readSync, closeSync, realpathSync } from "node:fs";
import authorization from "../authorizations.json";
import { activeOAuth, oauthDatabase, personalKeyPath, privateKeyFile, type Options, type Profile } from "../profile.ts";

type Formatter = (model: { provider: string; id: string }) => string;
export async function permittedProviders(options: Options, formatter: (root: string) => Promise<Formatter>) {
  if (!options.personal) return options.project ? authorization.providers : [];
  if (options.personal === true) return [];
  const format = await formatter(options.sdkRoot);
  const allowed = authorization.providers.flatMap(provider =>
    provider.models.filter(id => format({ provider: provider.id, id }) === options.personal)
      .map(id => ({ ...provider, models: [id] })));
  if (allowed.length !== 1) throw Error("invalid_target");
  return allowed;
}

export function readPrivateKey(p: Profile) {
  const fd = openSync(personalKeyPath(p), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (!privateKeyFile(st)) throw Error("invalid_credential");
    const data = Buffer.alloc(st.size + 1);
    if (readSync(fd, data) !== st.size) throw Error("invalid_credential");
    const key = data.toString("latin1", 0, st.size);
    if (!/^[!-~]{16,512}\n?$/.test(key)) throw Error("invalid_credential");
    return key.trimEnd();
  } finally {
    closeSync(fd);
  }
}

type Providers = typeof authorization.providers;

export function oauthWorkerStore(options: Options, scratch: string) {
  const { p } = options;
  if (!options.oauth || !process.connected || !process.send || process.env.PI_CODING_AGENT_DIR !== p.agent ||
      typeof scratch !== "string" || dirname(scratch) !== p.temp || !/^oauth-[a-zA-Z0-9]+$/.test(basename(scratch)))
    throw Error("invalid_login");
  const store = join(scratch, "store");
  if (realpathSync(store) !== store) throw Error("invalid_login");
  return { database: oauthDatabase(store), agent: p.agent, workspace: p.workspace };
}

export function readDomain({ p, personal, port, project }: Options, providers: Providers, scratch?: string) {
  if (scratch && (dirname(scratch) !== p.temp || !/^prefs-[a-zA-Z0-9]+$/.test(basename(scratch))))
    throw Error("invalid_staging");
  return { workspace: p.workspace, agent: p.agent, personal, providers, project, port,
    oauthProvider: personal === true ? activeOAuth(p)?.provider : undefined,
    grant: project ? projectGrant(p) : undefined };
}

// Reuse imports, never a registry, grant, credential or settings snapshot.
// Staging and secret operations require the separate one-shot boundary.
export async function readProjections<Q extends { scratch?: string }>(options: Options, providers: Providers,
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
      const value = JSON.stringify(await read(current.sdkRoot, readDomain(current, providers), query));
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

export function loginAccess({ p, personal, project }: Options, providers: Providers,
    input: { action?: string; revision?: string; browser?: boolean }) {
  const scratch = process.env.PI_CODING_AGENT_DIR;
  if (!scratch || dirname(scratch) !== p.temp || !/^login-[a-zA-Z0-9]+$/.test(basename(scratch)) || personal)
    throw Error("invalid_login");
  const scope = project && loginScope(p);
  const accounts = scope ? scope.accounts.map(row => {
    const provider = providers.find(provider => provider.id === row.provider);
    const model = provider?.models.find(id => !scope.profile.models || scope.profile.models.includes(id));
    return { ...row, model };
  }) : [];
  const current = () => configurationKey(p, true) === input.revision;
  if (input.action && (!scope || !current())) throw Error("forbidden");
  return { current, scratch, access: {
    accounts, agent: p.agent, workspace: project ? p.workspace : p.agent, browser: input.browser === true,
  } };
}
