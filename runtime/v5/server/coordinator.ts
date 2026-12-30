import { isolatedCommand } from "../project.ts";
import type { Delivery, Task } from "./delivery.ts";
import { spawn } from "node:child_process";
import { connect, type Socket } from "node:net";
import { join } from "node:path";
import { openSync, closeSync, constants, lstatSync } from "node:fs";
import { project } from "@omp-bot/omp-adapter/history";
import { instance, releasedRunner } from "../host/endpoint.ts";
import { channel } from "../channel.ts";
import { childEnv, credential, modelArgs, privateFile, type Options } from "../profile.ts";
import { parallelism } from "../execution.ts";
import type { Decision, ToolSnapshot } from "../protocol.ts";
import type { Command, Grants, Notice, Pending, Snapshot, Key, Result, Prepare, Prediction, McpRequest, McpReply } from "../execution.ts";
import { Ledger, publicTask, receiptFor } from "./ledger.ts";
import type { Hooks } from "./main.ts";

export type Events = {
  grants?: (task: Task) => Grants | undefined;
  push: (event: string, params: unknown) => void;
  pending: (key: Key, prompt: Pending | undefined) => void;
  disconnected: () => void;
};
type Link = {
  socket: Socket;
  send: (cmd: Command) => boolean;
  worker: string;
  pid: number;
  resident: number;
};

const initialProbeDelay = 60;

export class Coordinator {
  private link?: Link;
  private probing = false;
  private pending?: ReturnType<typeof setTimeout>;
  private launched = 0;
  private launches = 0;
  private backoff = initialProbeDelay;
  private closing = false;
  private secret: string;
  constructor(
    private options: Options,
    private db: Ledger,
    private events: Events,
    private hooks: Hooks,
  ) {
    this.secret = credential(options.p, "runner");
  }

  get pid() {
    return this.link?.pid ?? null;
  }
  get resident() {
    return this.link?.resident ?? 0;
  }
  get busy() {
    return this.probing || this.closing;
  }

  get installed() {
    return lstatSync(join(this.options.sdkRoot, "bunfig.toml"), { throwIfNoEntry: false })?.isFile() === true;
  }

  private get hasModel() {
    return !!this.options.personal || !!this.options.port;
  }

  get hasWork() {
    return this.hasModel ? this.db.hasWork() : this.db.live().length > 0;
  }

  private progress = new Map<string, ToolSnapshot>();
  private catalogs = new Map<string, (message?: McpReply) => void>();
  localMcp(conversation: string, request: McpRequest) {
    const link = this.link;
    if (!link) {
      if (request.action === "catalog") return { state: "inactive", servers: [] };
      throw Error("runner_unavailable");
    }
    const id = crypto.randomUUID();
    return new Promise<NonNullable<McpReply["result"]>>((resolve, reject) => {
      const timeout = setTimeout(() => this.catalogs.get(id)?.(), 12000);
      const finish = (message?: McpReply) => {
        clearTimeout(timeout);
        this.catalogs.delete(id);
        if (message?.result) resolve(message.result);
        else reject(Error(message?.error ?? "runner_unavailable"));
      };
      this.catalogs.set(id, finish);
      if (!link.send({ op: "mcp", conversation, id, request })) finish();
    });
  }

  private revocations = new Map<string, (revoked: boolean) => void>();

  tools(conversation: string) {
    return this.progress.get(conversation) ?? { items: [] };
  }

  async revoke(conversation: string) {
    if (!this.link) {
      if (this.busy || instance(this.options.p, "runner")) throw Error("runner_unavailable");
      return { revoked: true };
    }
    const id = crypto.randomUUID();
    const revoked = await new Promise<boolean>(resolve => {
      const timeout = setTimeout(() => this.revocations.get(id)?.(false), 3000);
      const finish = (ok: boolean) => {
        this.revocations.delete(id);
        clearTimeout(timeout);
        resolve(ok);
      };
      this.revocations.set(id, finish);
      // The attempt may still be sending its media before the Runner has a Job.
      const task = this.db.live().find(t => t.conversation === conversation && t.state === "preparing" &&
        t.worker === this.link?.worker);
      const preparing = task?.attempt ? { id: task.id, attempt: task.attempt } : undefined;
      if (!this.link?.send({ op: "revoke", conversation, id, preparing })) finish(false);
    });
    if (!revoked) throw Error("runner_unavailable");
    return { revoked: true };
  }

  private suggestions = new Map<string, (result?: Prediction) => void>();
  sentence(conversation: string, turn: string): Promise<Prediction | undefined> {
    const id = crypto.randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.suggestions.get(id)?.(), 13500);
      this.suggestions.set(id, (result) => {
        clearTimeout(timer);
        this.suggestions.delete(id);
        resolve(result);
      });
      if (!this.link?.send({ op: "sentence", id, conversation, turn })) this.suggestions.get(id)?.();
    });
  }

  private remember(sdk: string, hint: string) {
    try {
      this.db.storeHint(sdk, hint);
    } catch {
      /* A disposable index cannot affect receipt handling. */
    }
  }

  /** Only a free runner lock proves that an unavailable endpoint has lost its owner. */
  private async offline() {
    const guard = releasedRunner(this.options.p);
    if (!guard) {
      this.retry();
      return;
    }
    try {
      for (const task of this.db.live()) {
        let recovered: Result | undefined, offsets: string | undefined;
        const binding = this.db.binding(task.conversation);
        if (binding && task.state !== "preparing") {
          try {
            const page = await project(this.options.p.sessions, binding, task.checkpoint);
            const receipt = receiptFor(task, page.proof);
            if (receipt) {
              recovered = { state: "completed", receipt, reason: page.proof?.reason };
              offsets = page.hint;
            }
          } catch {
            /* Missing, changed or partial evidence never authorizes a retry. */
          }
        }
        this.db.lost(task, recovered, ids => this.changed(...ids));
        if (binding && offsets) this.remember(binding.sdk, offsets);
      }
    } finally {
      guard.close();
    }
    if (!this.hasModel || !this.db.hasWork()) return;
    if (Date.now() - this.launched > 1500) {
      if (!this.installed || this.launches >= 3) {
        this.launches = 0;
        for (const id of this.db.failBeforeDispatch()) this.changed(id);
        return;
      }
      this.launches++;
      this.launched = Date.now();
      const file = join(this.options.p.bot, "runner.log");
      privateFile(file);
      const log = openSync(
        file,
        constants.O_APPEND | constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW,
        0o600,
      );
      try {
        const [executable, ...args] = isolatedCommand(this.options);
        const child = spawn(
          executable!,
          [...args,
            "--no-env-file", "--no-install",
            "--config=" + join(this.options.sdkRoot, "bunfig.toml"),
            join(import.meta.dir, "../runner/main.ts"),
            ...modelArgs(this.options),
          ],
          {
            env: { ...childEnv(this.options), ...this.options.project && { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" } },
            cwd: this.options.personal ? this.options.p.home : this.options.p.workspace,
            detached: true,
            stdio: ["ignore", "ignore", log],
            windowsHide: true,
          },
        );
        child.on("error", () => console.error("runner launch failed"));
        child.unref();
        // The new runner's idle clock starts before attachment.
        this.backoff = initialProbeDelay;
      } finally {
        closeSync(log);
      }
    }
    this.retry();
  }

  private retry() {
    if (!this.pending) {
      this.pending = setTimeout(() => {
        this.pending = undefined;
        this.start();
      }, this.backoff);
      this.backoff = Math.min(this.backoff * 2, 1500);
    }
  }

  start() {
    if (this.link || this.probing) return;
    const owner = instance(this.options.p, "runner");
    if (!owner && !this.hasWork) return;
    this.probing = true;
    const socket = connect(this.options.p.internal);
    let attached = false;
    const handshake = setTimeout(() => socket.destroy(), 5000);
    const send = channel(
      socket,
      (value) => {
        const msg = value as Notice;
        if (!attached) {
          if (msg.op !== "attached" || msg.epoch !== this.db.epoch || msg.pid !== owner?.pid) {
            socket.destroy();
            return;
          }
          clearTimeout(handshake);
          this.link = { socket, send, worker: msg.worker, pid: msg.pid, resident: msg.resident };
          this.probing = false;
          this.backoff = initialProbeDelay;
          this.launches = 0;
          attached = true;
          for (const task of this.db.live()) {
            if (
              task.worker !== msg.worker ||
              !msg.jobs.some((j) => j.attempt === task.attempt && j.id === task.id)
            ) {
              this.db.lost(task, undefined, ids => this.changed(...ids));
            }
          }
          for (const job of msg.jobs) this.update(job);
          this.pump();
          return;
        }
        if (this.link?.socket !== socket) return;
        switch (msg.op) {
          case "steer_queued": {
            const task = this.db.get(msg.id);
            if (task?.state === "queued" && task.reason === "steer" && task.attempt === msg.attempt &&
                task.worker === msg.parent.attempt && this.db.streams(msg.parent.id, msg.parent.attempt, this.link.worker, true))
              this.events.push("run.changed", { ...publicTask(task), reason: msg.op });
            break;
          }
          case "mcp":
            this.catalogs.get(msg.id)?.(msg);
            break;
          case "revoked":
            this.revocations.get(msg.id)?.(true);
            break;
          case "tool": {
            const { id, attempt, progress } = msg;
            const task = this.db.get(id);
            if (!task || task.worker !== this.link.worker || task.attempt !== attempt ||
                !["running", "waiting"].includes(task.state) || progress.id !== id ||
                progress.conversation !== task.conversation) break;
            const snapshot = this.progress.get(progress.conversation);
            if (!snapshot) break;
            const index = snapshot.items.findIndex(item => item.toolCallId === progress.toolCallId);
            if (index >= 0) {
              if (snapshot.items[index]!.seq >= progress.seq) break;
              snapshot.items[index] = progress;
            } else {
              if (snapshot.items.length >= 64) snapshot.items.shift();
              snapshot.items.push(progress);
            }
            this.events.push("tool.changed", progress);
            break;
          }
          case "sentence":
            this.suggestions.get(msg.id)?.(msg.result);
            break;
          case "update":
            this.link.resident = msg.resident;
            this.update(msg.job);
            this.pump();
            break;
          case "delta": {
            if (this.db.streams(msg.id, msg.attempt, this.link.worker))
              this.events.push("message.delta", { id: msg.id, seq: msg.seq, text: msg.text,
                ...(msg.kind && { kind: msg.kind, replaceBytes: msg.replaceBytes }) });
            break;
          }
          case "offsets":
            this.remember(msg.sdk, msg.hint);
            break;
          case "closing":
            this.closing = true;
            break;
        }
      },
      () => {
        clearTimeout(handshake);
        if (attached) {
          if (this.link?.socket !== socket) return;
          this.link = undefined;
          this.progress.clear();
          for (const finish of this.catalogs.values()) finish();
          for (const finish of this.revocations.values()) finish(false);
          for (const finish of this.suggestions.values()) finish();
          this.closing = false;
          this.events.disconnected();
          this.retry();
        } else {
          void this.offline()
            .catch(() => {
              console.error("runner recovery failed");
              this.retry();
            })
            .finally(() => {
              this.probing = false;
              this.pump();
            });
        }
      },
    );
    socket.once("connect", () => {
      if (!owner) return socket.destroy();
      send({ op: "attach", version: 1, token: this.secret, epoch: this.db.epoch });
    });
  }

  private changed(...ids: string[]) {
    for (const id of ids) this.events.push("run.changed", publicTask(this.db.get(id)!));
  }
  private update(view: Snapshot) {
    const link = this.link,
      { id, attempt } = view,
      key = { id, attempt };
    const task = this.db.get(id);
    if (!link || !task) throw Error("owner_mismatch");
    if (task.worker !== link.worker || task.attempt !== attempt) {
      // Resolution may beat a reconnecting worker that missed the previous ACK.
      // Dispose only a matching, already retired terminal result. In particular
      // it cannot clear an approval or finish the new attempt.
      if (view.phase === "ended" && view.result?.state === "uncertain" && this.db.wasRetried(key)) {
        link.send({ op: "ack", ...key });
        return;
      }
      throw Error("owner_mismatch");
    }
    if (view.tools && view.phase !== "ended") this.progress.set(task.conversation, view.tools);
    if (view.phase === "ended" && view.result) {
      this.progress.delete(task.conversation);
      this.events.pending(key, undefined);
      this.hooks.beforeFinish?.();
      this.db.finish(key, view.result, ids => {
        this.hooks.afterFinish?.();
        for (const changed of ids) {
          const row = this.db.get(changed)!;
          this.events.push("run.changed", publicTask(row.state === "completed" ?
            { ...row, model: task.model, effort: task.effort } : row));
        }
      });
      if (view.result.state === "completed" && view.binding && view.hint)
        this.remember(view.binding.sdk, view.hint);
      link.send({ op: "ack", ...key });
      return;
    }
    if (task.state === "cancelling") {
      link.send({ op: "abort", ...key });
      return;
    }
    if (view.phase === "ready" && view.binding) {
      if (task.state === "preparing") {
        if (!this.db.authorize(key, view.binding, view.checkpoint)) return;
        this.hooks.afterAuthorize?.();
        this.changed(id);
      } else if (task.state !== "running") return;
      link.send({ op: "execute", ...key, grants: this.events.grants?.(task) });
    }
    if (view.phase === "executing") {
      if (task.state !== "running" && task.state !== "waiting") throw Error("execution_out_of_order");
      if ((task.state === "waiting") !== !!view.pending) {
        this.db.waiting(key, !!view.pending);
        this.changed(id);
      }
      const decision = view.pending && this.db.decision(attempt, view.pending.call);
      if (view.pending && decision) {
        // Only redeliver to the very same live callback. Old client responses remain invalid.
        link.send({ op: "decision", ...key, call: view.pending.call, decision });
      } else this.events.pending(key, view.pending);
    }
  }

  decide(key: Key, call: string, decision: Decision) {
    if (!this.link || !this.db.decide(key, call, decision)) return false;
    this.hooks.afterDecision?.();
    this.link.send({ op: "decision", ...key, call, decision });
    return true;
  }

  cancel(id: string) {
    const task = this.db.cancel(id);
    if (!task) throw Error("not_found");
    if (task.attempt && task.state === "cancelling") {
      this.events.pending({ id, attempt: task.attempt }, undefined);
      this.link?.send({ op: "abort", id, attempt: task.attempt });
    }
    this.changed(id);
    this.pump();
    return publicTask(task);
  }

  delivery(queue: Delivery, target: { conversation: string; id: string }, steer: boolean) {
    const link = this.link;
    if (steer && link) {
      const job = queue.claim(target, link.worker);
      if (job?.images) void this.sendImages(link, job).catch(() => link.socket.destroy());
      else if (job) link.send({ op: "prepare", job });
    }
    this.changed(target.id);
    setImmediate(() => this.pump());
  }

  private async sendImages(link: Link, source: Prepare) {
    const { images, ...job } = source;
    const bytes = JSON.stringify(images);
    const size = 128 * 1024;
    for (let offset = 0; offset < bytes.length; offset += size) {
      while (!link.socket.destroyed && link.socket.writableLength > 512 * 1024) await Bun.sleep(1);
      if (link !== this.link || !link.send({ op: "images", id: job.id, attempt: job.attempt, offset,
          data: bytes.slice(offset, offset + size) })) return;
    }
    link.send({ op: "prepare", job, mediaBytes: bytes.length });
  }

  pump() {
    if (!this.hasModel || this.busy || this.pending) return;
    if (!this.link) {
      if (this.db.hasWork()) this.start();
      return;
    }
    const link = this.link;
    for (let slots = parallelism - this.db.live().length; slots > 0; slots--) {
      const job = this.db.claim(link.worker);
      if (!job) return;
      let allowed = false;
      try { allowed = this.db.allowed(job.model, job.id); }
      catch { /* A malformed or revoked grant cannot authorize a dispatch. */ }
      if (!allowed) {
        this.db.finish(job, { state: job.rewind ? "uncertain" : "failed", reason: "quota_exceeded" });
        this.changed(job.id);
        slots++;
        continue;
      }
      if (job.images) void this.sendImages(link, job).catch(() => link.socket.destroy());
      else if (!link.send({ op: "prepare", job })) return;
      this.changed(job.id);
    }
  }

  release() {
    if (this.hasWork) throw Error("busy");
    if (this.link && !this.closing) {
      this.closing = true;
      this.link.send({ op: "release" });
    }
  }
}
