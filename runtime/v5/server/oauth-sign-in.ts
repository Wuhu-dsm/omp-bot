import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import authorization from "../authorizations.json";
import { activeOAuth, childEnv, modelArgs, oauthBindingPath, oauthDatabase, oauthDirectory, privateFile, type Options } from "../profile.ts";
import { deviceChallenge, type deviceStatus, type loginGroups } from "../public-values.ts";
import type { Client } from "./review.ts";

const localAccount = "local";
type Challenge = ReturnType<typeof deviceChallenge.parse>;
type Status = ReturnType<typeof deviceStatus.parse>;
type Groups = ReturnType<typeof loginGroups.parse>;
type Choice = { method: string; account: string; conversation: string };
type Pending = {
  attempt: string; client: Client; conversation: string; controller: AbortController;
  challenge?: Challenge; result?: Status;
};

async function run(options: Options, scratch: string, method: string, action: "login" | "logout", pending?: Pending) {
  const { p, sdkRoot } = options;
  const child = Bun.spawn([
    process.execPath, "--no-env-file", "--no-install", "--config=" + join(sdkRoot, "bunfig.toml"),
    join(import.meta.dir, "../runner/main.ts"), "--oauth-account", ...modelArgs(options),
  ], {
    env: childEnv(options), cwd: p.home, stdin: Buffer.from(JSON.stringify({ action, scratch, method })),
    stdout: "ignore", stderr: "ignore", signal: pending?.controller.signal,
    timeout: action === "login" ? 9 * 60_000 : 12_000, killSignal: "SIGKILL",
    ipc(value) {
      if (!pending || pending.controller.signal.aborted) return;
      const parsed = deviceChallenge.safeParse(value);
      if (!parsed.success || pending.challenge) {
        pending.controller.abort();
        return;
      }
      pending.challenge = parsed.data;
    },
  });
  if (await child.exited !== 0) throw Error("not_configured");
}

export class OAuthSignIn {
  private pending?: Pending;
  private signingOut = false;

  constructor(private options: Options) {
    // The server holds the endpoint lease. An interrupted staging directory
    // from a previous server never becomes the current SDK store.
    for (const name of readdirSync(options.p.temp)) {
      if (/^oauth-[a-zA-Z0-9]{6}$/.test(name)) rmSync(join(options.p.temp, name), { recursive: true, force: true });
    }
  }

  get busy() { return this.signingOut || !!this.pending && !this.pending.result; }

  methods(groups: Groups): Groups {
    const active = activeOAuth(this.options.p);
    return groups.map(group => ({ ...group, methods: group.methods.map(method => {
      const browser = this.options.personal === true ? method.browser :
        method.id === authorization.personal.oauth.method && method.kind === "device-code";
      if (!browser) return method;
      const state = !active ? "signedOut" as const : active.method === method.id ? "signedIn" as const : undefined;
      return { ...method, browser: true, accounts: state ? [{ id: localAccount, state }] : [] };
    }) }));
  }

  recheckOwner() {
    const active = this.pending;
    if (active && active.client.editing !== active.conversation) active.controller.abort();
  }

  stop() { this.pending?.controller.abort(); }

  cancel(client: Client, choice?: { conversation: string; account: string; attempt?: string }) {
    const active = this.pending;
    if (!active || active.result || active.client !== client || choice && (
      choice.conversation !== active.conversation || choice.account !== localAccount ||
      choice.attempt && choice.attempt !== active.attempt)) return { cancelled: false };
    active.challenge = undefined;
    active.controller.abort();
    return { cancelled: true };
  }

  status(client: Client, attempt: string) {
    const active = this.pending;
    if (!active || client !== active.client || attempt !== active.attempt) throw Error("forbidden");
    this.recheckOwner();
    if (active.result) {
      this.pending = undefined;
      return active.result;
    }
    if (active.controller.signal.aborted) return { state: "waiting" };
    return active.challenge ?? { state: "waiting" };
  }

  async change(client: Client, choice: Choice, action: "login" | "logout", recheck: () => void) {
    const { p } = this.options;
    if (this.busy) throw Error("busy");
    const active = activeOAuth(p);
    if (choice.account !== localAccount || (action === "login" ? !!active : active?.method !== choice.method))
      throw Error("forbidden");
    if (action === "logout") {
      this.signingOut = true;
      try {
        // Remove routing authority in the same turn as the final check. The
        // retired SDK store is private and is never restored after this point.
        const scratch = mkdtempSync(join(p.temp, "oauth-"));
        try {
          recheck();
          renameSync(oauthDirectory(p), join(scratch, "store"));
          await run(this.options, scratch, choice.method, "logout");
          return { account: localAccount, state: "signedOut", remote: "notRequested" };
        } finally { rmSync(scratch, { recursive: true, force: true }); }
      } finally { this.signingOut = false; }
    }

    const pending: Pending = {
      attempt: crypto.randomUUID(), client, conversation: choice.conversation, controller: new AbortController(),
    };
    this.pending = pending;
    void this.enroll(pending, choice.method, recheck).then(() => {
      pending.result = { state: "signedIn", account: localAccount };
    }, () => {
      pending.result = { state: pending.controller.signal.aborted ? "cancelled" : "failed" };
    }).finally(() => { pending.challenge = undefined; });
    return { account: localAccount, state: "authorizing", attempt: pending.attempt };
  }

  private async enroll(pending: Pending, method: string, recheck: () => void) {
    const { p } = this.options;
    const scratch = mkdtempSync(join(p.temp, "oauth-"));
    const directory = join(scratch, "store");
    try {
      mkdirSync(directory, { mode: 0o700 });
      await run(this.options, scratch, method, "login", pending);
      pending.controller.signal.throwIfAborted();
      recheck();
      if (!pending.challenge || !privateFile(oauthDatabase(directory)) || !privateFile(oauthBindingPath(directory)))
        throw Error("not_configured");
      renameSync(directory, oauthDirectory(p));
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  }
}
