// Isolated writer for SDK credential and session records used by the dashboard.
import { basename, join } from "node:path";
import { mkdirSync, realpathSync } from "node:fs";
import { OmpAdapter } from "../src/index.ts";
import { activeSelection, completeType, project } from "../src/history.ts";

const root = realpathSync(process.env.V5_ROOT!), sdk = process.env.V5_SDK_ROOT!;
const agent = join(root, "agent"), workspace = join(root, "workspace"), sessions = join(agent, "sessions/v5");
if (process.env.PI_CODING_AGENT_DIR !== agent || process.env.HOME !== join(root, "home") ||
    realpathSync(process.cwd()) !== workspace) throw Error("isolated_fixture_required");
const [mode, ...providers] = process.argv.slice(2);
const provider = providers[0]!;
const database = join(agent, "usage-credentials.db");
const { AuthStorage } = await import(join(sdk, "packages/coding-agent/src/session/auth-storage.ts"));
const scope = { database, agent, workspace, provider };
async function addAccounts(ids: string[]) {
  const auth = await AuthStorage.create(database, { copilotBillingProbe: false });
  await auth.credentials.set(provider, ids.map(id => ({ type: "oauth", accountId: id,
    access: crypto.randomUUID(), refresh: crypto.randomUUID(), expires: Number.MAX_SAFE_INTEGER })));
  const accounts = Object.fromEntries(auth.credentials.list(provider).map((entry: { id: number; credential: { accountId: string } }) =>
    [entry.credential.accountId, entry.id]));
  return { auth, accounts };
}
if (mode === "resets") {
  let calls = 0;
  globalThis.fetch = Object.assign(async () => {
    ++calls;
    throw Error("no_reset_authority");
  }, { preconnect() {} }) as typeof fetch;
  const rows = [];
  for (const provider of providers) {
    const auth = await AuthStorage.create(":memory:", { copilotBillingProbe: false, usageProviderResolver: () => undefined });
    try {
      const credits = await auth.resets.list({ provider });
      const result = await auth.resets.redeem({ target: { provider, credentialId: 1 } });
      rows.push({ provider, count: credits.length, code: result.code, ok: result.ok });
    } finally { auth.close(); }
  }
  console.log(JSON.stringify({ rows, calls }));
} else if (mode === "unsupported") {
  let calls = 0;
  const { auth } = await addAccounts(["unsupported-identity"]);
  auth.close();
  globalThis.fetch = Object.assign(async () => {
    ++calls;
    throw Error("unsupported_probe");
  }, { preconnect() {} }) as typeof fetch;
  const result = await OmpAdapter.dashboard(sdk, sessions, [], scope);
  console.log(JSON.stringify({ result, calls }));
} else {
  const source = join(sdk, "packages/coding-agent/src");
  const { auth, accounts } = await addAccounts(["red", "blue", "unreported"]);
  const { SessionManager } = await import(join(source, "index.ts"));
  const { credentialPinHash } = await import(join(source, "session/credential-pin.ts"));
  mkdirSync(sessions, { recursive: true, mode: 0o700 });
  const manager = SessionManager.create(workspace, sessions);
  const binding = { sdk: manager.getSessionId(), file: basename(manager.getSessionFile()) };
  const model = "meter", aliases = ["red", "red", "blue"];
  for (const [index, account] of [...aliases, "red", "missing", "blue", "unreported", "private@example.invalid"].entries()) {
    const input = index + 1;
    const credentialId = [0, 1, 2, 6].includes(index) ? accounts[account] : undefined;
    manager.appendMessage({ role: "user", content: "synthetic " + index, timestamp: Date.now() });
    const cacheRead = index === 2 ? 4 : 0, cacheWrite = index === 2 ? 2 : 0;
    const answer = manager.appendMessage({
      role: "assistant", provider, model, credentialId, api: "openai-completions", timestamp: Date.now(),
      content: [{ type: "text", text: "reply" }], stopReason: index === 3 ? "error" : "stop",
      usage: { input, output: 1, totalTokens: input + 1 + cacheRead + cacheWrite, cacheRead, cacheWrite,
        tokensMissing: account === "unreported",
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.125 } },
    });
    if (index < aliases.length && aliases[index - 1] !== account)
      manager.appendCredentialPin(provider, credentialPinHash(provider, { accountId: account }));
    const tip = manager.getLeafId();
    manager.appendCustomEntry(completeType, {
      id: "run-" + index, attempt: "try-" + index, sdk: binding.sdk, answer, tip: tip === answer ? undefined : tip,
      edit: { model, account: credentialId === undefined ? account : String(credentialId) }, usage: { account, model: index === 5 ? "wrong" : model, capacity: 8192, used: 900,
        categories: [0, 0, 0, 0, 0, 900], input: 800, output: 100, cacheRead: 0, cacheWrite: 0, total: 900,
        cost: 900, missing: 0 },
    });
  }
  // An internal failure before dispatch has no provider usage. An already
  // measured partial response still belongs in the calendar.
  for (const [index, internal] of [true, false, true].entries()) {
    const amount = index === 2 ? 5 : 0;
    manager.appendMessage({
      role: "assistant", provider, model: "interrupted", api: "openai-completions", timestamp: Date.now(),
      content: [{ type: "text", text: amount ? "partial" : "" }], stopReason: "error",
      ...(internal ? { errorInternal: true } : { errorFromAgentLoop: true }),
      usage: { input: amount, output: 0, totalTokens: amount, cacheRead: 0, cacheWrite: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    });
  }
  await manager.flush();
  await manager.close();
  const page = await project(sessions, binding);
  const edit = await activeSelection(sessions, binding, () => true);
  const committed = await activeSelection(sessions, binding, id => id === "run-1");
  try {
    const before = await OmpAdapter.dashboard(sdk, sessions, [binding], scope);
    await auth.credentials.removeById(provider, accounts.red);
    await auth.credentials.removeById(provider, accounts.unreported);
    const after = await OmpAdapter.dashboard(sdk, sessions, [binding], scope);
    console.log(JSON.stringify({ before, after, ids: accounts, usage: page.usage, edit, committed }));
  } finally { auth.close(); }
}
