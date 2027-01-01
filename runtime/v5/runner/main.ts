import { permittedProviders, readPrivateKey, loginAccess, readDomain, readProjections, readerChannel } from "./access.ts";
import { inspectAliases, resolveGrants } from "./managed.ts";
import { projectGrant, configurationKey } from "../project.ts";
import { createServer, type Socket } from "node:net";
import { basename, join } from "node:path";
import { randomUUID } from "node:crypto";
import { OmpAdapter } from "@omp-bot/omp-adapter";
import { channel } from "../channel.ts";
import { credential, loadOptions, oauthStore, personalModelsFile, hasModelSource } from "../profile.ts";
import { providerHandle, signInInput } from "../public-values.ts";
import { ownEndpoint } from "../host/endpoint.ts";
import { parallelism, type Command, type Key, type Notice, type Prepare, type Snapshot, type Result } from "../execution.ts";
import { ApprovalQueue } from "./approvals.ts";
import { predict } from "./prediction.ts";
import { diagnostics, trustedDiagnostics } from "./diagnostics.ts";
import { localMcp } from "./local-mcp.ts";

const mode = process.argv[2];
if (mode === "--project-mcp") {
  if (process.argv.length === 5) await localMcp(process.argv[3], process.argv[4]);
  process.exit(0);
}

if (mode === "--diagnostics") {
  await diagnostics();
  process.exit(0);
}

if (mode === "--predict") {
  await predict(loadOptions(["--browse"]), OmpAdapter.predictor);
  process.exit(0);
}

const args = process.argv.slice(
  mode === "--catalog" || mode === "--preferences" || mode === "--preferences-reader" ||
    mode === "--dashboard" || mode === "--mentions" || mode === "--sign-in" || mode === "--oauth-account" ? 3 : 2);
function runnerOptions() {
  const current = loadOptions(args);
  const { p } = current;
  if (process.env.OMP_BOT_HOME !== p.bot || process.env.HOME !== p.home || process.env.OMP_DAEMON_DIR !== p.daemon)
    throw Error("invalid_runner_profile");
  return current;
}
const options = runnerOptions();
const { p, sdkRoot } = options;
const providers = await permittedProviders(options, OmpAdapter.modelFormatter);
const readCredential = () => readPrivateKey(p);

if (mode === "--mentions") {
  const closed = readerChannel(p, "mentions-");
  const provider = OmpAdapter.mentionProvider(sdkRoot, () => readDomain(options, providers));
  process.on("message", async job => {
    const input = job as Parameters<Awaited<typeof provider>>[0] & { id: string };
    const value = await provider.then(run => run(input)).catch(() => undefined);
    if (process.connected) process.send?.({ id: input.id, value });
  });
  await closed;
  process.exit(0);
}

if (mode === "--sign-in") {
  const input = JSON.parse(await Bun.stdin.text());
  const { access, scratch, current } = loginAccess(options, providers, input);
  const value = await OmpAdapter.signIn(sdkRoot, access, input.action ? {
    current, scratch, port: options.port!, action: input.action, method: input.method, account: input.account,
  } : undefined);
  await Bun.write(Bun.stdout, JSON.stringify(value));
  process.exit(0);
}

if (mode === "--oauth-account") {
  const { action, account, method: input, interactive } = JSON.parse(await Bun.stdin.text());
  if (!options.oauth || !process.connected || !process.send || process.env.PI_CODING_AGENT_DIR !== p.agent ||
      action !== "login" && action !== "logout") throw Error("invalid_login");
  const method = providerHandle.parse(input);
  const credentialId = action === "logout" ? Number(providerHandle.parse(account)) : undefined;
  if (credentialId !== undefined && (!Number.isSafeInteger(credentialId) || credentialId <= 0 ||
      String(credentialId) !== account)) throw Error("invalid_login");
  const controller = new AbortController();
  process.once("disconnect", () => controller.abort());
  const permit = async () => {
    controller.signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
      process.once("message", message => message === "commit" ? resolve() : reject(Error("forbidden")));
      process.send?.("ready");
    });
    controller.signal.throwIfAborted();
  };
  try {
    const database = oauthStore(p, action === "login");
    if (!database) throw Error("not_configured");
    const grant = { method, interactive: interactive === true };
    const ask: Parameters<typeof OmpAdapter.changeOAuthAccount>[3]["ask"] = (prompt, signal) => {
      const id = crypto.randomUUID();
      const display = signInInput.parse({ state: "input", id, message: prompt.message, secret: prompt.secret === true,
        placeholder: prompt.placeholder, allowEmpty: prompt.allowEmpty ? true : undefined });
      signal.throwIfAborted();
      return new Promise<string>((resolve, reject) => {
        const abort = () => { cleanup(); reject(signal.reason); };
        const answer = (response: { prompt?: string; value?: string } | null) => {
          if (response?.prompt !== id || typeof response.value !== "string") return;
          cleanup();
          resolve(response.value);
        };
        function cleanup() {
          process.off("message", answer);
          signal.removeEventListener("abort", abort);
        }
        signal.addEventListener("abort", abort, { once: true });
        process.on("message", answer);
        process.send?.(display);
      });
    };
    const updated = await OmpAdapter.changeOAuthAccount(sdkRoot, grant,
      { database, agent: p.agent, workspace: p.workspace }, {
        action, signal: controller.signal, permit, credentialId, ask: grant.interactive ? ask : undefined,
        show(challenge) { if (process.connected) process.send?.({ state: "browser", ...challenge }); },
      });
    if (process.connected) process.send?.(String(updated.credentialId));
  } catch { process.exit(1); }
  process.exit(0);
}

if (mode === "--catalog") {
  await readProjections(options, providers, OmpAdapter.catalog);
  process.exit(0);
}
if (mode === "--preferences-reader") {
  await readProjections<{ query?: string; scratch?: string }>(options, providers,
    (root, domain, input) => OmpAdapter.preferences(root, domain, { query: input?.query }), runnerOptions);
  process.exit(0);
}
if (mode === "--preferences") {
  if (process.env.PI_CODING_AGENT_DIR !== p.agent) throw Error("invalid_catalog");
  const input = JSON.parse(await Bun.stdin.text());
  const domain = readDomain(options, providers, input?.scratch);
  if (input.customProviders) {
    if (!options.oauth) throw Error("forbidden");
    const file = domain.modelConfig ?? join(p.agent, "models.yml");
    const staged = input.scratch && join(input.scratch, basename(file));
    try {
      const result = await OmpAdapter.customProviders(sdkRoot, domain, file,
        input.customProviders === true ? undefined : input.customProviders, staged);
      await Bun.write(Bun.stdout, JSON.stringify(result));
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "invalid_query") throw error;
      await Bun.write(Bun.stdout, JSON.stringify({ invalid: true }));
    }
    process.exit(0);
  }
  const result = input.center ? await OmpAdapter.catalog(sdkRoot, domain, input) :
    input.secrets ? await inspectAliases(options, OmpAdapter.named, input.scratch, input.secrets) :
    await OmpAdapter.preferences(sdkRoot, domain, input);
  await Bun.write(Bun.stdout, JSON.stringify(result));
  process.exit(0);
}
if (mode === "--dashboard") {
  const closed = readerChannel(p, "usage-");
  const query = new Promise<{ sources: Parameters<typeof OmpAdapter.dashboard>[2]; refresh: boolean }>(
    resolve => process.once("message", resolve));
  const request = await Promise.race([closed, query]);
  if (request) {
    const database = options.oauth ? oauthStore(p) : undefined;
    const result = await Promise.race([
      closed, OmpAdapter.dashboard(options.sdkRoot, p.sessions, request.sources,
        options.personal && !options.oauth && providers[0]?.usage ?
          { provider: providers[0].id, endpoint: providers[0].usage, key: readCredential } : undefined,
        options.project ? { agent: p.agent, workspace: p.workspace, accounts: projectGrant(p).accounts ?? [] } : undefined,
        database ? { database, agent: p.agent, refresh: request.refresh } : undefined),
    ]);
    if (result && process.connected) process.send?.(result);
  }
  await closed;
  process.exit(0);
}
if ((!options.personal && !options.port) || process.env.PI_CODING_AGENT_DIR !== p.agent)
  throw Error("invalid_runner_profile");

const listen = ownEndpoint(options, "runner");
const secret = credential(p, "runner");
const adapter = new OmpAdapter({
  ...p,
  sdkRoot: options.sdkRoot,
  project: options.project,
  authorization: options.project ? () => {
    const grant = projectGrant(p);
    if (grant.tools?.includes("lsp") && !trustedDiagnostics(p, options.sdkRoot, import.meta.path))
      grant.tools = grant.tools.filter(name => name !== "lsp");
    return grant;
  } : options.personal ? () => ({}) : undefined,
  diagnosticRunner: options.project || options.personal ? import.meta.path : undefined,
  revision: () => configurationKey(p, !!(options.project || options.personal), options.oauth),
  inventoryChanged(conversation) {
    const job = [...jobs.values()].find(j => j.input.conversation === conversation && j.view.phase === "executing");
    if (!job?.view.tools || job.abort) return;
    job.view.tools.inventory = adapter.tools(conversation);
    publish(job);
  },
  model: options.personal !== undefined ? {
    personal: options.personal, providers, key: readCredential,
    oauthDatabase: options.oauth ? () => oauthStore(p) : undefined,
    modelConfig: options.personal === true ? () => personalModelsFile(p) : undefined,
  } :
    { port: options.port, project: options.project, providers },
  offsets: (sdk, hint) => {
    // The controller may be disconnected at completion. Keep at most one bounded
    // offset list on the job until ACK. A later disposal may refresh it separately.
    const job = [...jobs.values()].find(
      ({ view }) => view.phase === "executing" && view.binding?.sdk === sdk,
    );
    if (job) job.view.hint = hint;
    else current?.send({ op: "offsets", sdk, hint });
  },
});
const worker = randomUUID();
let epoch = 0,
  closing = false,
  idle: ReturnType<typeof setTimeout> | undefined;
let current: { socket: Socket; send: (msg: Notice) => boolean } | undefined;
type Job = {
  input: Prepare;
  view: Snapshot;
  seq: number;
  abort: boolean;
  unlock?: () => void;
  approvals: ApprovalQueue;
  withdrawing: boolean;
  toolSeq: number;
};
const jobs = new Map<string, Job>();
// An image transfer or an older prediction can precede Job registration.
// Consume only the matching attempt. A replacement never inherits this mark.
const unopened = new Map<string, Key>();
const predicting = new Map<string, { controller: AbortController; done: Promise<void> }>();

function suggest(id: string, conversation: string, turn: string) {
  if (predicting.has(conversation) || closing) {
    current?.send({ op: "sentence", id });
    return;
  }
  const client = current;
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]);
  const done = adapter.sentence(conversation, turn, signal)
    .catch(() => undefined)
    .then((result) => {
      predicting.delete(conversation);
      if (client === current) client?.send({ op: "sentence", id, result });
    });
  predicting.set(conversation, { controller, done });
}

function publish(job: Job) {
  const pinned = new Set(
    [...jobs.values()].filter((j) => j.view.phase !== "ended").map((j) => j.input.conversation),
  );
  for (const id of predicting.keys()) pinned.add(id);
  adapter.trim(pinned, parallelism);
  current?.send({ op: "update", job: job.view, resident: adapter.resident });
}
function complete(job: Job, result: Result) {
  job.approvals.close();
  job.unlock?.();
  delete job.unlock;
  job.view.phase = "ended";
  job.view.result = result;
  job.input.input = "";
  delete job.input.images;
  delete job.input.chips;
  delete job.input.replaced;
  // Prefer live redelivery. Without a controller only a durable successful
  // outcome can be handed off to a later scan of the SDK journal.
  publish(job);
  if (!current) armIdle();
}
async function withdrawBeforeDispatch(job: Job) {
  job.withdrawing = false;
  job.approvals.close();
  await adapter.revoke(job.input.conversation, true);
  if (job.view.tools) job.view.tools.inventory = adapter.tools(job.input.conversation);
}
async function prepare(input: Prepare) {
  if (closing) return;
  if (input.parent) {
    const { parent, id, attempt, conversation } = input;
    const owner = jobs.get(parent.id);
    if (owner && !owner.abort && owner.view.phase === "executing" && owner.view.attempt === parent.attempt &&
        owner.input.conversation === conversation && await adapter.steer(conversation, id, input.input, input.images, input.chips, input.replaced))
      current?.send({ op: "steer_queued", id, attempt, parent });
    return;
  }
  const prediction = predicting.get(input.conversation);
  if (prediction) {
    prediction.controller.abort();
    await prediction.done;
    if (closing) return;
  }
  const prior = jobs.get(input.id);
  if (prior) {
    publish(prior);
    return;
  }
  if ([...jobs.values()].some((x) => x.input.conversation === input.conversation)) throw Error("busy");
  clearTimeout(idle);
  const pending = unopened.get(input.conversation);
  unopened.delete(input.conversation);
  const job: Job = {
    input, withdrawing: pending?.id === input.id && pending.attempt === input.attempt,
    toolSeq: 0,
    approvals: new ApprovalQueue(options.approvalMs, head => {
      job.view.pending = head;
      publish(job);
    }),
    seq: 0,
    abort: false,
    view: { id: input.id, attempt: input.attempt, phase: "preparing" },
  };
  jobs.set(input.id, job);
  try {
    // The reviewed evidence may have changed during a restart or while queued.
    // A committed retry is scoped to the version that the reviewer actually saw.
    if (input.rewind && !input.retryVersion) throw Error("stale_version");
    if (input.action && (!(options.project || options.personal) || !input.binding)) throw Error("cannot_open_session");
    if (options.personal && !input.checkout) {
      if (!options.oauth) readCredential();
      else if (!hasModelSource(options)) throw Error("not_configured");
    }
    if (input.binding) job.unlock = adapter.reserve(input.binding);
    job.view.binding = await adapter.prepare(
      input.conversation,
      input.binding,
      input.retryVersion ?? input.action?.version ?? input.checkout?.version,
      input,
    );
    job.unlock ??= adapter.reserve(job.view.binding);
    if (job.withdrawing) await withdrawBeforeDispatch(job);
    job.view.checkpoint = await adapter.checkpoint(input.conversation, input.checkout, input.rewind);
    if (job.abort) {
      complete(job, { state: "cancelled" });
      return;
    }
    const inventory = adapter.tools(input.conversation);
    if (inventory) job.view.tools = { inventory, items: [] };
    job.view.phase = "ready";
    publish(job);
  } catch (e) {
    console.error("prepare failed:", e instanceof Error ? e.name : "unknown");
    const reason =
      e instanceof Error &&
      ["invalid_branch", "stale_version", "missing_checkpoint", "read_only", "not_configured",
        "attachment_unavailable", "unsupported_effort"].includes(e.message)
        ? e.message
        : "cannot_open_session";
    complete(job, { state: input.rewind ? "uncertain" : "failed", reason });
  }
}
async function execute(job: Job, grants?: import("../execution.ts").Grants) {
  if (job.view.phase !== "ready" || job.abort) return;
  job.view.phase = "executing";
  publish(job);
  try {
    if (job.withdrawing) {
      await withdrawBeforeDispatch(job);
      if (job.abort) return complete(job, { state: "cancelled" });
      publish(job);
    }
    const authorized = grants && await resolveGrants(options, OmpAdapter.named, grants).catch(() => null);
    if (job.abort) return complete(job, { state: "cancelled" });
    if (authorized === null) return complete(job, { state: "failed", reason: "attachment_unavailable" });
    const result = await adapter.execute({ ...job.input, grants: authorized }, {
      delta: (text, kind, replaceBytes) => {
        const send = (part: string) => {
          const seq = ++job.seq;
          current?.send({ op: "delta", id: job.view.id, attempt: job.view.attempt, text: part, seq,
            ...(kind && { kind }), ...(kind === "replace" && { replaceBytes }) });
          // Later chunks append to the replacement. Keep the kind for legacy readers.
          replaceBytes = 0;
        };
        if (Buffer.byteLength(text) < 64 * 1024) {
          send(text);
          return;
        }
        // Split an oversized delta immediately, keeping UTF-16 surrogate pairs intact.
        for (let start = 0; start < text.length;) {
          let end = Math.min(start + 16 * 1024, text.length);
          const last = text.charCodeAt(end - 1);
          if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--;
          send(text.slice(start, end));
          start = end;
        }
      },
      approve: (description, id, signal, session) => job.approvals.ask(description, id, signal, session),
      progress: row => {
        const tools = job.view.tools;
        if (!tools || job.abort) return;
        const { id, attempt, conversation } = job.input;
        const progress = { ...row, id, conversation, seq: ++job.toolSeq };
        const index = tools.items.findIndex(item => item.toolCallId === row.toolCallId);
        if (index >= 0) tools.items[index] = progress;
        else {
          if (tools.items.length >= 64) tools.items.shift();
          tools.items.push(progress);
        }
        current?.send({ op: "tool", id, attempt, progress });
      },
      pause: event => {
        const tools = job.view.tools;
        if (!tools) return;
        if (event === "auto_retry_start" || event === "auto_retry_end") {
          tools.retrying = event === "auto_retry_start";
        } else {
          const paused = event === "agent_pause";
          if (!!tools.paused === paused && !tools.retrying) return;
          tools.paused = paused;
          if (paused) tools.pauses = (tools.pauses ?? 0) + 1;
          else tools.retrying = false;
        }
        publish(job);
      },
      cancelled: () => job.abort,
    });
    complete(job, result);
  } catch (e) {
    console.error("execution not confirmed:", e instanceof Error ? e.name : "unknown");
    complete(job, { state: "uncertain", reason: "unconfirmed_turn" });
  }
}

function idleEligible() {
  if (jobs.size === 0) return true;
  // Do not discard a pending approval, an issued permit or an ambiguous
  // result. Successful receipts were read back from the journal in record().
  return (
    !current &&
    [...jobs.values()].every(
      ({ view }) =>
        view.phase === "ended" &&
        view.result?.state === "completed" &&
        !!view.binding &&
        !!view.result.receipt,
    )
  );
}

async function release() {
  // Another Server may have attached between arming the timer and this tick.
  if (closing || !idleEligible()) return;
  closing = true;
  current?.send({ op: "closing" });
  try {
    for (const value of predicting.values()) value.controller.abort();
    await Promise.allSettled([...predicting.values()].map(value => value.done));
    await adapter.dispose();
  } finally {
    process.exit(0);
  }
}
function armIdle() {
  clearTimeout(idle);
  if (idleEligible()) idle = setTimeout(() => void release(), options.idleMs);
}
function command(cmd: Exclude<Command, { op: "attach" | "images" }>) {
  if (cmd.op === "mcp") {
    const client = current;
    const { id, request, conversation } = cmd;
    void adapter.mcp(conversation, request).then(result => {
      if (client === current) client?.send({ op: "mcp", id, result });
    }, error => {
      if (client === current) client?.send({ op: "mcp", id, error: error?.message === "busy" ? "busy" : "forbidden" });
    });
    return;
  }
  if (cmd.op === "revoke") {
    const owner = current, stopped = adapter.revoke(cmd.conversation);
    if (cmd.preparing && !jobs.has(cmd.preparing.id)) unopened.set(cmd.conversation, cmd.preparing);
    for (const job of jobs.values()) if (job.input.conversation === cmd.conversation) {
      job.approvals.close();
      if (job.view.phase === "preparing" || job.view.phase === "ready") job.withdrawing = true;
    }
    void Promise.resolve(stopped).then(() => owner?.send({ op: "revoked", id: cmd.id }),
      () => owner?.socket.destroy());
    return;
  }
  if (cmd.op === "sentence") return suggest(cmd.id, cmd.conversation, cmd.turn);
  if (cmd.op === "release") {
    void release();
    return;
  }
  if (cmd.op === "prepare") {
    void prepare(cmd.job).catch(() => current?.socket.destroy());
    return;
  }
  const job = jobs.get(cmd.id);
  if (!job || job.input.attempt !== cmd.attempt) return;
  switch (cmd.op) {
    case "execute":
      void execute(job, cmd.grants);
      break;
    case "ack":
      if (job.view.phase === "ended") {
        jobs.delete(cmd.id);
        armIdle();
      }
      break;
    case "decision":
      job.approvals.decide(cmd.call, cmd.decision);
      break;
    case "abort":
      if (job.view.phase === "ended" || job.abort) return;
      job.abort = true;
      job.approvals.close();
      if (job.view.phase === "ready") complete(job, { state: "cancelled" });
      else if (job.view.phase === "executing")
        void adapter.abort(job.input.conversation).catch(() => console.error("abort not confirmed"));
      break;
  }
}

listen(
  createServer((socket) => {
    const timeout = setTimeout(() => socket.destroy(), 3000);
    let authenticated = false;
    const uploads = new Map<string, string>();
    const send = channel(
      socket,
      (value) => {
        const msg = value as Command;
        if (!authenticated) {
          if (
            closing ||
            msg.op !== "attach" ||
            msg.version !== 1 ||
            msg.token !== secret ||
            !Number.isSafeInteger(msg.epoch) ||
            msg.epoch < epoch ||
            (msg.epoch === epoch && current)
          ) {
            socket.destroy();
            return;
          }
          clearTimeout(timeout);
          epoch = msg.epoch;
          authenticated = true;
          current?.socket.destroy();
          current = { socket, send };
          current.send({
            op: "attached",
            worker,
            pid: process.pid,
            epoch,
            resident: adapter.resident,
            jobs: [...jobs.values()].map((j) => j.view),
          });
        } else if (socket === current?.socket && msg.op !== "attach" && !closing) {
          if (msg.op === "images") {
            const key = msg.id + ":" + msg.attempt;
            const prior = uploads.get(key) ?? "";
            if (prior.length !== msg.offset || prior.length + msg.data.length > 28 * 1024 * 1024)
              throw Error("bad_images");
            uploads.set(key, prior + msg.data);
            return;
          }
          if (msg.op === "prepare" && msg.mediaBytes) {
            const key = msg.job.id + ":" + msg.job.attempt;
            const raw = uploads.get(key);
            uploads.delete(key);
            if (raw?.length !== msg.mediaBytes) throw Error("missing_images");
            msg.job.images = JSON.parse(raw);
          }
          command(msg);
        }
      },
      () => {
        clearTimeout(timeout);
        if (current?.socket === socket) {
          current = undefined;
          for (const { input, view } of jobs.values()) {
            if (view.phase === "executing" && input.chips?.some(chip => chip.reference?.grant))
              command({ op: "abort", id: input.id, attempt: input.attempt });
          }
          // Keep the original approval deadline. Start the disconnected grace
          // period as well when the peer disappeared between completion and ACK.
          if (jobs.size) armIdle();
        }
      },
    );
  }),
);
armIdle();
