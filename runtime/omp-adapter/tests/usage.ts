// Isolated writer for the dashboard. Use the pinned manager and pin format,
// including the no-new-pin case for consecutive answers on the same account.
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
if (mode === "resets") {
  const { AuthStorage } = await import(join(sdk, "packages/coding-agent/src/session/auth-storage.ts"));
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
  let reads = 0;
  const result = await OmpAdapter.dashboard(sdk, sessions, [], {
    provider, endpoint: "https://invalid.invalid/", key() { ++reads; throw Error("not_authorized"); },
  });
  console.log(JSON.stringify({ result, reads }));
} else {
  const source = join(sdk, "packages/coding-agent/src");
  const { SessionManager } = await import(join(source, "index.ts"));
  const { credentialPinHash } = await import(join(source, "session/credential-pin.ts"));
  mkdirSync(sessions, { recursive: true, mode: 0o700 });
  const manager = SessionManager.create(workspace, sessions);
  const binding = { sdk: manager.getSessionId(), file: basename(manager.getSessionFile()) };
  const model = "meter", aliases = ["red", "red", "blue"];
  for (const [index, account] of [...aliases, "red", "missing", "blue", "unreported", "private@example.invalid"].entries()) {
    const input = index + 1;
    manager.appendMessage({ role: "user", content: "synthetic " + index, timestamp: Date.now() });
    const cacheRead = index === 2 ? 4 : 0, cacheWrite = index === 2 ? 2 : 0;
    const answer = manager.appendMessage({
      role: "assistant", provider, model, api: "openai-completions", timestamp: Date.now(),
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
      edit: { model, account }, usage: { account, model: index === 5 ? "wrong" : model, capacity: 8192, used: 900,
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
  const inspect = (ids: string[]) => OmpAdapter.dashboard(sdk, sessions, [binding], undefined,
    { agent, workspace, accounts: ids.map(id => ({ provider, id })) });
  console.log(JSON.stringify({ before: await inspect(["blue", "red", "unreported"]), after: await inspect(["blue"]),
    usage: page.usage, edit, committed }));
}
