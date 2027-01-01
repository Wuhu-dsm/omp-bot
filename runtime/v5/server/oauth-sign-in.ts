import { renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { childEnv, modelArgs, oauthRevision, type Options } from "../profile.ts";
import { deviceChallenge, signInInput, type deviceStatus, type loginGroups } from "../public-values.ts";
import type { Client } from "./review.ts";

const addAccount = "local";
type Challenge = ReturnType<typeof deviceChallenge.parse>;
type Status = ReturnType<typeof deviceStatus.parse>;
type Groups = ReturnType<typeof loginGroups.parse>;
type Choice = { method: string; account: string; conversation: string };
type Input = ReturnType<typeof signInInput.parse>;
type Pending = {
  attempt: string; client: Client; conversation: string; controller: AbortController;
  challenge?: Challenge; shown?: boolean; input?: Input; responded?: boolean; result?: Status;
  sendAnswer?: (response: { prompt: string; value: string }) => void;
};

function updateRevision({ p }: Options) {
  const revision = oauthRevision(p);
  const stage = join(p.temp, "auth-revision-" + crypto.randomUUID());
  try {
    writeFileSync(stage, "", { flag: "wx", mode: 0o600 });
    renameSync(stage, revision);
  } finally { rmSync(stage, { force: true }); }
}

async function run(options: Options, choice: Choice, action: "login" | "logout",
    controller: AbortController, publish: () => void, pending?: Pending) {
  const { p, sdkRoot } = options;
  let account: string | undefined;
  let failure: unknown;
  let permitted = false;
  const child = Bun.spawn([
    process.execPath, "--no-env-file", "--no-install", "--config=" + join(sdkRoot, "bunfig.toml"),
    join(import.meta.dir, "../runner/main.ts"), "--oauth-account", ...modelArgs(options),
  ], {
    env: childEnv(options), cwd: p.home,
    stdin: Buffer.from(JSON.stringify({ action, method: choice.method, account: choice.account,
      interactive: pending?.client.capabilities.includes("providerInput") === true })),
    stdout: "ignore", stderr: "ignore", signal: controller.signal,
    timeout: action === "login" ? 9 * 60_000 : 12_000, killSignal: "SIGKILL",
    ipc(value, worker) {
      if (controller.signal.aborted) return;
      try {
        if (value === "ready" && !permitted && (!pending || pending.challenge || pending.responded)) {
          publish();
          permitted = true;
          worker.send("commit");
        } else if (permitted && !account && typeof value === "string" && /^[1-9][0-9]{0,15}$/.test(value)) {
          if (action === "logout" && value !== choice.account) throw Error("not_configured");
          account = value;
        } else {
          if (!pending || permitted) throw Error("not_configured");
          const input = signInInput.safeParse(value);
          if (input.success && !pending.input && pending.client.capabilities.includes("providerInput")) {
            pending.input = input.data;
            pending.sendAnswer = response => worker.send(response);
          } else {
            const challenge = deviceChallenge.safeParse(value);
            if (!challenge.success || pending.challenge) throw Error("not_configured");
            pending.challenge = challenge.data;
          }
        }
      } catch (error) {
        failure = error;
        controller.abort();
      }
    },
  });
  if (await child.exited !== 0 || !account) throw failure ?? Error("not_configured");
  return account;
}

export class OAuthSignIn {
  private pending?: Pending;
  private signingOut = false;
  publishing = false;

  constructor(private options: Options) {}

  get busy() { return this.signingOut || !!this.pending && !this.pending.result; }

  methods(groups: Groups, input: boolean): Groups {
    return groups.map(group => ({ ...group, methods: group.methods.map(method => {
      const browser = method.browser;
      const interactive = input && method.interactive;
      if (!browser && !interactive) return { ...method, browser: undefined, interactive: undefined, accounts: [] };
      const accounts = method.accounts;
      return { ...method, browser: browser || undefined, interactive: interactive || undefined, accounts: method.available ?
        [...accounts, { id: addAccount, state: "signedOut" as const }] : accounts };
    }) }));
  }

  recheckOwner() {
    const active = this.pending;
    if (!this.publishing && active && active.client.editing !== active.conversation) active.controller.abort();
  }

  stop() { if (!this.publishing) this.pending?.controller.abort(); }

  cancel(client: Client, choice?: { conversation: string; account: string; attempt?: string }) {
    const active = this.pending;
    if (this.publishing || !active || active.result || active.client !== client || choice && (
      choice.conversation !== active.conversation || choice.account !== addAccount ||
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
    if (active.challenge && !active.shown) {
      active.shown = true;
      return active.challenge;
    }
    return active.input ?? active.challenge ?? { state: "waiting" };
  }

  answer(client: Client, { attempt, prompt, value }: { attempt: string; prompt: string; value: string }) {
    const active = this.pending;
    this.recheckOwner();
    if (!active || active.client !== client || active.attempt !== attempt || active.controller.signal.aborted ||
        active.result || active.input?.id !== prompt || !active.sendAnswer)
      throw Error("forbidden");
    const send = active.sendAnswer;
    active.input = undefined;
    active.sendAnswer = undefined;
    active.responded = true;
    send({ prompt, value });
    return { accepted: true as const };
  }

  async change(client: Client, choice: Choice, action: "login" | "logout", recheck: () => void) {
    if (this.busy) throw Error("busy");
    if (action === "login" ? choice.account !== addAccount : !/^[1-9][0-9]{0,15}$/.test(choice.account))
      throw Error("forbidden");
    if (action === "logout") {
      this.signingOut = true;
      try {
        const account = await this.commit(choice, action, new AbortController(), recheck);
        return { account, state: "signedOut", remote: "notRequested" };
      } finally { this.signingOut = false; }
    }

    const pending: Pending = {
      attempt: crypto.randomUUID(), client, conversation: choice.conversation, controller: new AbortController(),
    };
    this.pending = pending;
    void this.commit(choice, action, pending.controller, recheck, pending).then(account => {
      pending.result = { state: "signedIn", account };
    }, () => {
      pending.result = { state: pending.controller.signal.aborted ? "cancelled" : "failed" };
    }).finally(() => { pending.challenge = undefined; pending.input = undefined; pending.sendAnswer = undefined; });
    return { account: addAccount, state: "authorizing", attempt: pending.attempt };
  }

  private async commit(choice: Choice, action: "login" | "logout",
      controller: AbortController, recheck: () => void, pending?: Pending) {
    try {
      return await run(this.options, choice, action, controller, () => {
        recheck();
        // Fence old model selections even if the server exits during the SDK write.
        updateRevision(this.options);
        this.publishing = true;
      }, pending);
    } finally {
      if (this.publishing) {
        this.publishing = false;
        updateRevision(this.options);
      }
    }
  }
}
