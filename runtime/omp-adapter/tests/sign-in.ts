// No access to user profiles, real credentials, browsers or the network.
import { isolatedSessionOptions } from "../src/session-setup.ts";
import { join } from "node:path";
import { realpathSync } from "node:fs";

const sdk = process.env.V5_SDK_ROOT!, root = realpathSync(process.env.V5_ROOT!);
const agent = join(root, "agent"), cwd = join(root, "workspace");
if (process.env.PI_CODING_AGENT_DIR !== agent || process.env.HOME !== join(root, "home") ||
    realpathSync(process.cwd()) !== cwd) throw Error("isolated_fixture_required");
const load = (file: string) => import(join(sdk, "packages", file + ".ts"));
const { getOAuthProviders, getOAuthCredentialProvider, isLoginListed } = await load("ai/src/registry/oauth/index");
const { authPolicyFor } = await load("catalog/src/compat/auth");
const methods = getOAuthProviders().filter((p: { id: string }) => isLoginListed(p));
type Method = { id: string; storeCredentialsAs?: string; loginGroup?: { title: string; order: number } };
if (process.argv[2] === "directory") {
  const { providerMark } = await load("coding-agent/src/modes/view-model/overlays/model-browser");
  console.log(JSON.stringify(methods.map((p: Method) => {
    const { text, icon } = providerMark(p.storeCredentialsAs ?? p.id);
    return { id: p.id, provider: getOAuthCredentialProvider(p.id), mark: { icon, text },
      group: p.loginGroup?.title, order: p.loginGroup?.order, kind: authPolicyFor(p.id)?.login?.kind };
  })));
} else {
  const { AuthStorage, ModelRegistry, createAgentSession, Settings, SessionManager } = await load("coding-agent/src/index");
  const { listLogoutAccounts, logoutCredential } = await load("coding-agent/src/slash-commands/helpers/logout");
  const key = methods.find(({ id }: Method) => {
    const rule = authPolicyFor(id)?.login;
    return rule?.kind === "api-key" && !rule.validate && !authPolicyFor(id)?.loginWarning;
  });
  const remote = methods.find(({ id }: Method) => authPolicyFor(id)?.signOut);
  const provider = getOAuthCredentialProvider(remote.id);
  let calls = 0, prompted = 0;
  globalThis.fetch = Object.assign(async () => {
    calls++;
    return new Response(null, { status: calls === 1 ? 403 : 200 });
  }, { preconnect() {} }) as typeof fetch;
  const auth = await AuthStorage.create(":memory:", { copilotBillingProbe: false, usageProviderResolver: () => undefined });
  const settings = Settings.isolated({});
  const modelRegistry = new ModelRegistry(auth, join(agent, "models.yml"),
    { ignoreLocalModelConfig: true, cacheDbPath: ":memory:", settings });
  await modelRegistry.refresh("offline");
  const model = modelRegistry.find(process.argv[3], process.argv[4]);
  if (!model) throw Error("missing_authorized_model");
  const { session } = await createAgentSession({
    model, deferInteractiveStartupWork: true,
    cwd, agentDir: agent, settings, modelRegistry, sessionManager: SessionManager.inMemory(cwd),
    ...isolatedSessionOptions(),
  });
  try {
    const marker = crypto.randomUUID();
    const identity = await auth.oauth.login(key.id, { onAuth() {}, onPrompt: async () => { ++prompted; return marker; } });
    const stored = auth.credentials.list(getOAuthCredentialProvider(key.id));
    const outcomes = [];
    await auth.credentials.set(provider, ["a", "b", "c"].map(accountId => ({
      type: "oauth", accountId, access: crypto.randomUUID(), refresh: crypto.randomUUID(), expires: Number.MAX_SAFE_INTEGER,
    })));
    for (const action of ["sign-out-local", "disconnect", "disconnect"]) {
      const [row] = await listLogoutAccounts(auth, remote.id, session.sessionId);
      const result = await logoutCredential(session, remote.id, row.credentialId, action);
      outcomes.push({ removed: result.removed, failed: !!result.signOutError, calls,
        count: auth.oauth.accounts(provider).length });
    }
    console.log(JSON.stringify({ key: identity?.type, stored: stored.length, prompted, outcomes }));
  } finally { await session.dispose(); modelRegistry.dispose(); auth.close(); }
}
