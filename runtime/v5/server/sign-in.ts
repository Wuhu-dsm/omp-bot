import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { childEnv, modelArgs, type Options } from "../profile.ts";
import { configurationKey, isolatedCommand, loginFile, loginScope } from "../project.ts";
import { loginGroups, signedIn, signedOut } from "../public-values.ts";
import type { Request } from "../protocol.ts";
import type { Client } from "./review.ts";

type Choice = Extract<Request, { method: "providers.login" | "providers.logout" }>["params"];
type Job = Pick<Choice, "method" | "account" | "revision"> & { action: "login" | "logout" };
type Pending = { client: Client; conversation: string; account: string; controller: AbortController };

// Separate from the execution Runner and its lease. The worker has no
// credential file, no write access to the profile, and no general egress.
async function run(options: Options, job?: Job, abort?: AbortSignal) {
  const { p, sdkRoot, idleMs, approvalMs } = options;
  const target = options.project ? options : { p, sdkRoot, idleMs, approvalMs, port: 0 };
  const scratch = mkdtempSync(join(p.temp, "login-"));
  try {
    const child = Bun.spawn([
      ...isolatedCommand(target, true, job?.action === "login"),
      "--no-env-file", "--no-install", "--config=" + join(sdkRoot, "bunfig.toml"),
      join(import.meta.dir, "../runner/main.ts"), "--sign-in", ...modelArgs(target),
    ], {
      cwd: p.home, env: { ...childEnv(target), PI_CODING_AGENT_DIR: scratch },
      stdin: Buffer.from(JSON.stringify(job ?? {})), stdout: "pipe", stderr: "ignore",
      timeout: 12000, killSignal: "SIGKILL", signal: abort,
    });
    const [status, output] = await Promise.all([child.exited, new Response(child.stdout).text()]);
    if (status !== 0 || output.length > 256 * 1024) throw Error("unavailable");
    return JSON.parse(output) as unknown;
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}

export class SignIn {
  private pending?: Pending;
  private reading?: { revision: string; groups: Promise<ReturnType<typeof loginGroups.parse>> };

  constructor(private options: Options) {}

  private revision() { return configurationKey(this.options.p, this.options.project); }

  async methods() {
    const revision = this.revision();
    if (this.reading?.revision !== revision) {
      const groups = run(this.options).then(data => loginGroups.parse(data))
        .finally(() => { if (this.reading?.groups === groups) this.reading = undefined; });
      this.reading = { revision, groups };
    }
    const groups = await this.reading.groups;
    if (revision !== this.revision()) throw Error("stale_version");
    return { revision, groups };
  }

  recheckOwner() {
    if (this.pending && this.pending.client.editing !== this.pending.conversation) this.pending.controller.abort();
  }

  cancel(client: Client, choice?: { conversation: string; account: string }) {
    const active = this.pending;
    if (!active || active.client !== client || choice && (active.conversation !== choice.conversation ||
        active.account !== choice.account)) return { cancelled: false };
    active.controller.abort();
    return { cancelled: true };
  }

  async change(client: Client, params: Choice, authorize: () => void) {
    const { p, project } = this.options;
    const { method, account, revision, conversation } = params;
    const action = "scope" in params ? "logout" : "login";
    authorize();
    if (!project || "scope" in params && params.scope !== "local") throw Error("forbidden");
    if (this.pending) throw Error("busy");
    if (revision !== this.revision()) throw Error("stale_version");
    const { generation, accounts } = loginScope(p);
    const target = accounts.find(row => row.id === account && row.login === method);
    if (!generation || !target || target.linked !== (action === "logout") ||
        target.expiresAt && target.expiresAt <= Date.now()) throw Error("forbidden");
    const controller = new AbortController();
    this.pending = { client, account, conversation, controller };
    const recheck = () => {
      if (controller.signal.aborted) throw Error("not_configured");
      authorize();
      if (revision !== this.revision()) throw Error("stale_version");
    };
    try {
      const result = await run(this.options, { method, account, revision, action }, controller.signal)
        .catch(() => { recheck(); throw Error("not_configured"); });
      recheck();
      const reply = action === "login" ? signedIn.parse(result) : signedOut.parse(result);
      if (reply.account !== account) throw Error("not_configured");
      // Publish only nonsecret aliases to an operator-owned location. A grant
      // change invalidates the entire set even if the same ids later reappear.
      const active = accounts.filter(row => row === target ? action === "login" : row.linked).map(row => row.id);
      const file = loginFile(p), temp = file + "." + crypto.randomUUID();
      try {
        writeFileSync(temp, JSON.stringify({ generation, accounts: active }), { flag: "wx", mode: 0o600, flush: true });
        recheck();
        renameSync(temp, file);
      } finally { rmSync(temp, { force: true }); }
      return reply;
    } finally { this.pending = undefined; }
  }
}
