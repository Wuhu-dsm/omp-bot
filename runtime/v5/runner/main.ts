import { createServer, type Socket } from "node:net";
import { randomUUID } from "node:crypto";
import { constants, openSync, fstatSync, readSync, closeSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { OmpAdapter } from "@omp-bot/omp-adapter";
import { channel } from "../channel.ts";
import { credential, loadOptions, privateKeyFile } from "../profile.ts";
import { ownEndpoint } from "../host/endpoint.ts";
import { parallelism } from "../execution.ts";
import type { Decision } from "../protocol.ts";
import type { Command, Notice, Prepare, Snapshot, Result } from "../execution.ts";

import { predict } from "./prediction.ts";

if (process.argv[2] === "--mentions") {
  const { p, sdkRoot } = loadOptions();
  const isolated = process.env.PI_CODING_AGENT_DIR;
  if (!process.send || !process.connected || !isolated || dirname(isolated) !== p.temp ||
      !basename(isolated).startsWith("mentions-")) throw Error("invalid_completion_profile");
  const provider = OmpAdapter.mentionProvider(sdkRoot, p.workspace, p.agent);
  const closed = new Promise<void>(resolve => process.once("disconnect", resolve));
  process.on("message", async job => {
    const input = job as Parameters<Awaited<typeof provider>>[0] & { id: string };
    const value = await provider.then(run => run(input)).catch(() => undefined);
    if (process.connected) process.send?.({ id: input.id, value });
  });
  await closed;
  process.exit(0);
}

if (process.argv[2] === "--predict") {
  await predict(loadOptions(), OmpAdapter.predictor);
  process.exit(0);
}

const isDashboard = process.argv[2] === "--dashboard";
const options = loadOptions(process.argv.slice(isDashboard ? 3 : 2)),
  { p } = options;

if (process.env.OMP_BOT_HOME !== p.bot || process.env.HOME !== p.home || process.env.OMP_DAEMON_DIR !== p.daemon)
  throw Error("invalid_runner_profile");

// A one-shot read has no execution endpoint, lease, writable session or model.
if (isDashboard) {
  const isolated = process.env.PI_CODING_AGENT_DIR;
  if (!process.send || !process.connected || !isolated || dirname(isolated) !== p.temp ||
      !basename(isolated).startsWith("usage-")) throw Error("invalid_dashboard_profile");
  const closed = new Promise<void>(resolve => process.once("disconnect", resolve));
  const query = new Promise<Parameters<typeof OmpAdapter.dashboard>[2]>(resolve => process.once("message", resolve));
  const sources = await Promise.race([closed, query]);
  if (sources) {
    const result = await Promise.race([
      closed, OmpAdapter.dashboard(options.sdkRoot, p.sessions, sources, options.kimi ? kimiKey : undefined),
    ]);
    if (result && process.connected) process.send(result);
  }
  await closed;
  process.exit(0);
}
if ((!options.kimi && !options.port) || process.env.PI_CODING_AGENT_DIR !== p.agent)
  throw Error("invalid_runner_profile");

function kimiKey() {
  const fd = openSync(join(p.root, "kimi.key"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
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

const listen = ownEndpoint(options, "runner");
const secret = credential(p, "runner");
const adapter = new OmpAdapter({
  ...p,
  sdkRoot: options.sdkRoot,
  model: options.kimi ? { kimiKey, kimiPro: options.kimiPro } : { port: options.port },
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
  settle?: (answer: Decision) => void;
};
const jobs = new Map<string, Job>();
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
  job.settle?.("deny");
  job.unlock?.();
  delete job.unlock;
  job.view.phase = "ended";
  job.view.result = result;
  job.input.input = "";
  delete job.input.images;
  delete job.input.chips;
  // Prefer live redelivery. Without a controller only a durable successful
  // outcome can be handed off to a later scan of the SDK journal.
  publish(job);
  if (!current) armIdle();
}
async function prepare(input: Prepare) {
  if (closing) return;
  if (input.parent) {
    const { parent, id, attempt, conversation } = input;
    const owner = jobs.get(parent.id);
    if (owner && !owner.abort && owner.view.phase === "executing" && owner.view.attempt === parent.attempt &&
        owner.input.conversation === conversation && adapter.steer(conversation, id, input.input, input.images, input.chips))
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
  const job: Job = {
    input,
    seq: 0,
    abort: false,
    view: { id: input.id, attempt: input.attempt, phase: "preparing" },
  };
  jobs.set(input.id, job);
  try {
    // The reviewed evidence may have changed during a restart or while queued.
    // A committed retry is scoped to the version that the reviewer actually saw.
    if (input.rewind && !input.retryVersion) throw Error("stale_version");
    if (options.kimi && !input.checkout) kimiKey();
    if (input.binding) job.unlock = adapter.reserve(input.binding);
    job.view.binding = await adapter.prepare(
      input.conversation,
      input.binding,
      input.retryVersion ?? input.checkout?.version,
    );
    job.unlock ??= adapter.reserve(job.view.binding);
    job.view.checkpoint = await adapter.checkpoint(input.conversation, input.checkout, input.rewind);
    if (job.abort) {
      complete(job, { state: "cancelled" });
      return;
    }
    job.view.phase = "ready";
    publish(job);
  } catch (e) {
    console.error("prepare failed:", e instanceof Error ? e.name : "unknown");
    const reason =
      e instanceof Error &&
      ["invalid_branch", "stale_version", "missing_checkpoint", "read_only"].includes(e.message)
        ? e.message
        : "cannot_open_session";
    complete(job, { state: input.rewind ? "uncertain" : "failed", reason });
  }
}
function ask(job: Job, description: string): Promise<Decision> {
  if (job.abort || job.settle || Buffer.byteLength(description) > 8192) return Promise.resolve("deny");
  const expires = Date.now() + options.approvalMs;
  job.view.pending = { call: randomUUID(), description, expires };
  return new Promise((resolve) => {
    const timer = setTimeout(() => job.settle?.("deny"), options.approvalMs);
    job.settle = (answer) => {
      clearTimeout(timer);
      delete job.view.pending;
      delete job.settle;
      publish(job);
      resolve(!job.abort && Date.now() < expires && answer === "once" ? "once" : "deny");
    };
    publish(job);
  });
}
async function execute(job: Job) {
  if (job.view.phase !== "ready" || job.abort) return;
  job.view.phase = "executing";
  publish(job);
  try {
    const result = await adapter.execute(job.input, {
      delta: (text) => {
        const send = (part: string) => {
          const seq = ++job.seq;
          current?.send({ op: "delta", id: job.view.id, attempt: job.view.attempt, text: part, seq });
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
      approve: (description) => ask(job, description),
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
      void execute(job);
      break;
    case "ack":
      if (job.view.phase === "ended") {
        jobs.delete(cmd.id);
        armIdle();
      }
      break;
    case "decision":
      if (job.view.pending?.call === cmd.call) job.settle?.(cmd.decision);
      break;
    case "abort":
      if (job.view.phase === "ended" || job.abort) return;
      job.abort = true;
      job.settle?.("deny");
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
          // Keep the original approval deadline. Start the disconnected grace
          // period as well when the peer disappeared between completion and ACK.
          if (jobs.size) armIdle();
        }
      },
    );
  }),
);
armIdle();
