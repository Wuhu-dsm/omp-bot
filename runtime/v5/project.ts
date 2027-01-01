import { z } from "zod";
import authorization from "./authorizations.json";
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { oauthStamp, type Options, type Profile } from "./profile.ts";

import { providerHandle as name } from "./public-values.ts";
const account = z.strictObject({
  id: name, login: name.optional(), provider: name.refine(value => authorization.providers.some(p => p.id === value)),
  expiresAt: z.number().int().positive().optional(),
});
const grant = z.strictObject({
  accounts: z.array(account).max(32).refine(rows => new Set(rows.map(r => r.id)).size === rows.length).optional(),
  tools: z.array(name).max(16).optional(),
  models: z.array(name).min(1).max(16).optional(),
  policies: z.record(name, z.enum(["deny", "prompt"])).optional(),
  limits: z.record(name, z.number().int().min(0).max(1_000_000)).optional(),
  fallback: z.record(name, z.array(name).min(1).max(16).refine(items => new Set(items).size === items.length)).optional(),
  protectedInput: z.boolean().optional(),
  preferences: z.strictObject({
    readOnly: z.boolean().optional(),
    namedSecrets: z.array(z.strictObject({
      title: z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/), manage: z.boolean(), delegate: z.boolean(),
    })).max(32).refine(items => new Set(items.map(item => item.title)).size === items.length).optional(),
  }).optional(),
  reviewHook: z.boolean().optional(),
  commands: z.boolean().optional(),
  mcp: z.strictObject({ servers: z.array(z.enum(["alpha", "beta"])).max(2) }).optional(),
  classification: z.boolean().optional(),
  advisor: z.strictObject({ provider: name, model: name }).optional(),
  render: z.boolean().optional(),
  system: z.string().min(1).max(65536).optional(),
  promptFiles: z.strictObject({
    systemPromptFile: z.string().optional(),
    systemPromptTemplateFile: z.string().optional(),
    appendSystemPromptFile: z.string().optional(),
  }).optional(),
  memory: z.boolean().optional(),
});
export type Grant = z.infer<typeof grant>;

// Only an operator-owned file outside the project may reduce the allow-list,
// configure synthetic quotas or authorize local resources. Never import endpoints.
function document(path: string) {
  if (!lstatSync(path, { throwIfNoEntry: false })) return;
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd, { bigint: true });
    if (!st.isFile() || st.uid !== BigInt(process.getuid!()) || st.nlink !== 1n || st.size > 131072n ||
        (st.mode & 0o077n)) throw Error("insecure_project");
    const generation = [st.dev, st.ino, st.ctimeNs, st.mtimeNs, st.size].join(":");
    return { generation: new Bun.SHA256().update(generation).digest("hex"), body: JSON.parse(readFileSync(fd, "utf8")) };
  } finally { closeSync(fd); }
}

export const loginFile = (p: Profile) => join(p.root, "project-logins.json");
const links = z.strictObject({ generation: z.string().regex(/^[a-f0-9]{64}$/), accounts: z.array(name).max(32) });

// Only the operator can introduce an identity. A local sign-in may activate
// that alias for one exact grant generation, never across a replacement.
export function loginScope(p: Profile) {
  const source = document(join(p.root, "project.json"));
  const profile = grant.parse(source ? source.body : {});
  for (const path of Object.values(profile.promptFiles ?? {})) {
    if (!path || resolve(path) !== path || !path.startsWith(p.workspace + "/") ||
        realpathSync(dirname(path)) !== dirname(path)) throw Error("insecure_prompt");
    // A missing leaf is not a change of authority. The SDK can reuse its
    // last successful load on /reload. A fresh session has no such cache.
    const file = lstatSync(path, { throwIfNoEntry: false });
    if (file && (!file.isFile() || file.nlink !== 1 || realpathSync(path) !== path))
      throw Error("insecure_prompt");
  }
  const data = profile.accounts?.some(row => row.login) ? document(loginFile(p)) : undefined;
  const active = data && links.parse(data.body);
  const accounts = (profile.accounts ?? []).flatMap(row => row.login ? [{
    ...row, login: row.login, linked: !!active && active.generation === source?.generation &&
      active.accounts.includes(row.id),
  }] : []);
  const linked = new Set(accounts.filter(a => a.linked).map(a => a.id));
  if (profile.accounts) profile.accounts = profile.accounts.filter(a => !a.login || linked.has(a.id));
  return { profile, generation: source?.generation, accounts };
}

export function projectGrant(p: Profile): Grant { return loginScope(p).profile; }

export function diagnosticFiles(p: Profile) {
  const names = ["lsp.json", "lsp.yml", "lsp.yaml", ".lsp.json", ".lsp.yml", ".lsp.yaml"];
  return [p.agent, p.home].flatMap(dir => names.map(file => join(dir, file)));
}

// Changes retire a prepared session before another prompt, including deletion
// and replacement at the same path. Store metadata hashes, never setting values.
export function configurationKey(p: Profile, project?: boolean, oauth?: boolean) {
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
  include(join(p.agent, "desktop"), 0);
  if (oauth) digest.update(oauthStamp(p) ?? "signed-out");
  for (const dir of [p.agent, ...project ? [join(p.workspace, ".omp")] : []]) {
    if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error("insecure_configuration");
    for (const file of ["config.yml", "config.yaml", "settings.json", "models.yml", "models.yaml", "models.json"]) include(join(dir, file));
    if (project) for (const folder of ["skills", "rules", "prompts", "commands"]) include(join(dir, folder), 0);
  }
  if (project) {
    include(join(p.root, "project.json"));
    include(loginFile(p));
    // Keep the promptFiles session alive across a content-only change.
    // Revalidate paths each time, the operator manifest itself is hashed.
    const { profile, accounts } = loginScope(p);
    const { preferences } = profile;
    const now = Date.now();
    for (const { id, expiresAt } of [...(profile.accounts ?? []), ...accounts.filter(a => !a.linked)]) {
      if (expiresAt && expiresAt <= now) digest.update(JSON.stringify(["expired", id]));
    }
    if (preferences?.namedSecrets?.length) {
      include(join(p.agent, "secret-source"), 0);
      include(join(p.agent, "desktop-secrets"), 0);
    }
    for (const path of diagnosticFiles(p)) include(path);
    for (const dir of [p.workspace, join(p.workspace, ".omp"), p.agent]) {
      for (const file of ["AGENTS.md", "SYSTEM.md", "SYSTEM_TEMPLATE.md", "APPEND_SYSTEM.md"]) include(join(dir, file));
    }
  }
  return digest.digest("hex");
}

function literal(value: string) {
  if (/[\u0000-\u001f]/u.test(value)) throw Error("invalid_path");
  return JSON.stringify(value);
}

// Darwin's per-process sandbox follows the worker and child tools. In particular
// it closes the check/use gap for links outside the granted root, and prohibits
// data leaving the approved loopback even if a provider changes its transport.
export function isolatedCommand(options: Options, read: boolean | "preferences" = false, login = false): string[] {
  if (!options.project && (!read || options.personal && read !== "preferences")) return [process.execPath];
  const { p, sdkRoot, port } = options;
  const resources = [sdkRoot, realpathSync(sdkRoot), realpathSync(join(sdkRoot, "packages")),
    resolve(import.meta.dir, ".."), resolve(import.meta.dir, "../../node_modules"), resolve(realpathSync(join(sdkRoot, "packages")), "../node_modules"), process.execPath,
    "/System", "/Library/Apple", "/usr", "/bin", "/sbin", "/dev", "/private/etc", "/private/var/db",
    p.temp, p.home, p.agent, p.daemon, ...(options.project ? [p.workspace] : [])];
  const allow = (paths: string[]) => paths.map(path => "(subpath " + literal(path) + ")").join("");
  const network = "(deny network-outbound (remote ip \"*:*\"))" +
    (read && !login ? "" : "(allow network-outbound (remote ip \"localhost:" + port + "\"))");
  const packageParent = resolve(realpathSync(join(sdkRoot, "packages")), "..");
  const files = '(deny file-read-data)(allow file-read-data (literal "/")(literal ' + literal(packageParent) + ')' + allow(resources) +
    (read ? "" : allow([p.bot, p.internal])) +
    (options.project ? "(literal " + literal(join(p.root, "project.json")) + ")(literal " + literal(loginFile(p)) + ")" : "") + ")" +
    "(deny file-write*)(allow file-write* " + allow([p.temp, "/dev", ...(read ? [] :
      [p.agent, p.daemon, p.bot, p.home, p.workspace])]) + (read ? "" :
      "(regex " + literal("^" + p.root.replace(/[.*+?^$}{()|[\]\\]/g, "\\$&") + "/(" + "[a-f0-9]".repeat(10) + "|runner\\.sock)$") + ")") + ")";
  return ["/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)" + network + files, process.execPath];
}
