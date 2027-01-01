import { join } from "node:path";
import { childEnv, type Options } from "../profile.ts";
import { configurationKey } from "../project.ts";
import { loginGroups } from "../public-values.ts";
import type { Request } from "../protocol.ts";
import type { Client } from "./review.ts";
import { OAuthSignIn } from "./oauth-sign-in.ts";

type Choice = Extract<Request, { method: "providers.login" | "providers.logout" }>["params"];

async function methods({ p, sdkRoot, ...rest }: Options) {
  const child = Bun.spawn([
    process.execPath, "--no-env-file", "--no-install", "--config=" + join(sdkRoot, "bunfig.toml"),
    join(import.meta.dir, "../runner/main.ts"), "--sign-in",
  ], {
    cwd: p.workspace, env: childEnv({ p, sdkRoot, ...rest }), stdin: "ignore",
    stdout: "pipe", stderr: "ignore", timeout: 12000, killSignal: "SIGKILL",
  });
  const [status, output] = await Promise.all([child.exited, new Response(child.stdout).text()]);
  if (status !== 0 || output.length > 256 * 1024) throw Error("unavailable");
  return loginGroups.parse(JSON.parse(output));
}

export class SignIn {
  private reading?: { revision: string; groups: Promise<ReturnType<typeof loginGroups.parse>> };
  private oauth: OAuthSignIn;

  constructor(private options: Options) {
    this.oauth = new OAuthSignIn(options);
  }

  private revision() { return configurationKey(this.options); }

  async methods(browser: boolean, input = false): Promise<{ revision: string; groups: ReturnType<typeof loginGroups.parse> }> {
    const revision = this.revision();
    if (this.reading?.revision !== revision) {
      const groups = methods(this.options)
        .finally(() => { if (this.reading?.groups === groups) this.reading = undefined; });
      this.reading = { revision, groups };
    }
    const groups = await this.reading.groups;
    if (revision !== this.revision()) throw Error("stale_version");
    const visible = browser ? this.oauth.methods(groups, input) :
      groups.map(group => ({ ...group, methods: group.methods.map(({ browser: _, interactive: __, ...method }) =>
        ({ ...method, accounts: [] })) }));
    return { revision, groups: visible };
  }

  get busy() { return this.oauth.busy; }
  get publishing() { return this.oauth.publishing === true; }

  stop() {
    this.oauth.stop();
  }

  deviceStatus(client: Client, attempt: string) {
    if (!client.capabilities.includes("deviceAuthorization")) throw Error("capability_required");
    return this.oauth.status(client, attempt);
  }

  answer(client: Client, response: { attempt: string; prompt: string; value: string }) {
    if (!client.capabilities.includes("providerInput")) throw Error("capability_required");
    return this.oauth.answer(client, response);
  }

  recheckOwner() {
    this.oauth.recheckOwner();
  }

  cancel(client: Client, choice?: { conversation: string; account: string; attempt?: string }) {
    return this.oauth.cancel(client, choice);
  }

  async change(client: Client, params: Choice, authorize: () => void) {
    const { method, account, revision } = params;
    const action = "scope" in params ? "logout" : "login";
    if ("scope" in params && params.scope !== "local") throw Error("forbidden");
    if (!client.capabilities.includes("deviceAuthorization")) throw Error("capability_required");
    const recheck = () => {
      authorize();
      if (revision !== this.revision()) throw Error("stale_version");
    };
    recheck();
    const { groups } = await this.methods(true, client.capabilities.includes("providerInput"));
    const entry = groups.flatMap(group => group.methods).find(item => item.id === method);
    if ((!entry?.browser && !entry?.interactive) || action === "login" && !entry.available ||
        !entry.accounts.some(row => row.id === account && (action === "login" ? row.state === "signedOut" : row.state !== "signedOut")))
      throw Error("forbidden");
    recheck();
    return this.oauth.change(client, params, action, recheck);
  }
}
