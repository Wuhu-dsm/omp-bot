import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { Transcripts } from "@omp-bot/omp-adapter/transcript";
import { Reviews } from "./review.ts";
import { Pages, current, sessionPath } from "@omp-bot/omp-adapter/history";
import { channel } from "../channel.ts";
import { credential, loadOptions, ownEndpoint } from "../profile.ts";
import { api, errors, event, failure, success, type Request } from "../protocol.ts";
import type { Pending, Key } from "../execution.ts";
import { Coordinator } from "./coordinator.ts";
import { Ledger, publicTask } from "./ledger.ts";

type Client = Parameters<Reviews["open"]>[0] & { desktop: boolean; send: (data: unknown) => boolean };
type Route = {
  key: Key;
  conversation: string;
  prompt: Pending;
  owner?: Client;
  token?: string;
  visible?: number;
};
export type Hooks = {
  diagnostics?: boolean;
  afterSubmit?: () => void;
  afterAuthorize?: () => void;
  beforeFinish?: () => void;
  afterFinish?: () => void;
  afterDecision?: () => void;
  beforeResolution?: () => void;
  duringResolution?: () => void;
  afterResolution?: () => void;
};

/** Test injection happens at construction only. No fault-control methods exist on either wire. */
export function serve(hooks: Hooks = {}) {
  const options = loadOptions(),
    { p } = options;
  const endpoint = ownEndpoint(p, "server");
  const secret = credential(p, "server");
  const db = new Ledger(p.db),
    reviews = new Reviews(db, p.sessions, hooks),
    transcripts = new Transcripts(p.sessions, p.agent),
    pages = new Pages(p.sessions, (b) => db.hint(b));
  const clients = new Set<Client>(),
    approvals = new Map<string, Route>();
  const initiators = new Map<string, Client>();
  const notify = (method: string, params: unknown) => event.parse({ jsonrpc: "2.0", method, params });

  function route(r: Route) {
    if (r.owner || r.prompt.expires <= Date.now()) return;
    const matches = (c: Client) => c.focus === undefined || c.focus === r.conversation;
    const initiator = initiators.get(r.key.id);
    const owner = initiator && matches(initiator) ? initiator : [...clients].find(matches);
    if (!owner) return;
    r.token = randomUUID();
    r.owner = owner;
    r.visible = performance.now();
    owner.send(event.parse({
      jsonrpc: "2.0",
      method: "approval.request",
      id: r.token,
      params: {
        id: r.key.id,
        conversation: r.conversation,
        description: r.prompt.description,
        expires: r.prompt.expires,
      },
    }));
  }
  function clearApproval(id: string) {
    const r = approvals.get(id);
    if (r?.owner) r.owner.send(notify("approval.closed", { id, token: r.token }));
    approvals.delete(id);
  }
  const coordinator = new Coordinator(
    options,
    db,
    {
      push: (method, params) => {
        if (method === "run.changed") {
          const run = params as ReturnType<typeof publicTask>;
          if (["completed", "cancelled", "uncertain", "failed"].includes(run.state))
            initiators.delete(run.id);
        }
        for (const client of clients) client.send(notify(method, params));
      },
      pending: (key, prompt) => {
        if (!prompt) {
          clearApproval(key.id);
          return;
        }
        if (approvals.get(key.id)?.prompt.call === prompt.call) return;
        clearApproval(key.id);
        const row = { key, prompt, conversation: db.get(key.id)!.conversation };
        approvals.set(key.id, row);
        route(row);
      },
      disconnected: () => {
        for (const id of approvals.keys()) clearApproval(id);
      },
    },
    hooks,
  );

  async function invoke(client: Client, q: Request) {
    if ("result" in q) {
      const r = [...approvals.values()].find((x) => x.token === q.id && x.owner === client);
      if (
        !r ||
        r.visible === undefined ||
        (q.result.decision === "once" && performance.now() - r.visible < 500) ||
        r.prompt.expires <= Date.now() ||
        !coordinator.decide(r.key, r.prompt.call, q.result.decision)
      ) {
        client.send(notify("approval.rejected", { token: q.id }));
      } else clearApproval(r.key.id);
      return;
    }
    if ((q.method === "service.status" || q.method === "runner.release") && (!hooks.diagnostics || client.desktop))
      throw Error("forbidden");
    switch (q.method) {
      case "hello":
        throw Error("already_connected");
      case "sessions.checkout":
      case "runs.submit": {
        const task = db.submit(q.params, (version) => {
          const b = db.binding(q.params.conversation);
          if (!b) throw Error("not_found");
          let stamp: string;
          try {
            stamp = current(sessionPath(p.sessions, b));
          } catch {
            throw Error("history_unavailable");
          }
          if (stamp !== version) throw Error("stale_version");
        });
        if (!task.duplicate) initiators.set(task.id, client);
        hooks.afterSubmit?.();
        setImmediate(() => coordinator.pump());
        return task;
      }
      case "runs.list":
        return db.runs(q.params);
      case "runs.lookup":
        if (!client.desktop) throw Error("capability_required");
        return db.lookup(q.params.request);
      case "runs.forget":
        if (!client.desktop) throw Error("capability_required");
        return db.forget(q.params.id);
      case "runs.get": {
        const task = db.get(q.params.id);
        if (!task) throw Error("not_found");
        return publicTask(task);
      }
      case "runs.review":
        return reviews.open(client, q.params.id);
      case "runs.resolve": {
        const outcome = reviews.decide(client, q.params);
        if (!outcome.duplicate) {
          if (outcome.action === "retry") initiators.set(outcome.id, client);
          const updated = publicTask(db.get(outcome.id)!);
          for (const c of clients) c.send(notify("run.changed", updated));
          setImmediate(() => coordinator.pump());
        }
        return outcome;
      }
      case "runs.cancel":
        return coordinator.cancel(q.params.id);
      case "approvals.focus": {
        if (client.focus !== q.params.conversation) delete client.review;
        client.focus = q.params.conversation;
        for (const r of approvals.values()) {
          if (r.owner === client && client.focus !== r.conversation) {
            client.send(notify("approval.closed", { id: r.key.id, token: r.token }));
            delete r.owner;
            delete r.token;
            delete r.visible;
          }
          route(r);
        }
        return { conversation: client.focus };
      }
      case "sessions.page":
        if (!client.desktop) throw Error("capability_required");
        return db.page(q.params);
      case "sessions.list":
        return db.list();
      case "sessions.history":
      case "sessions.branches":
      case "sessions.search": {
        const { conversation } = q.params;
        if ("leaf" in q.params && q.params.leaf && !conversation) throw Error("invalid_branch");
        const mode =
          q.method === "sessions.history"
            ? "history"
            : q.method === "sessions.branches"
              ? "branches"
              : "search";
        return transcripts.list(() => db.sources(conversation), mode, q.params);
      }
      case "sessions.detail":
      case "attachments.read":
        return transcripts.part(db.sources(q.params.conversation)[0]!, q.params);
      case "sessions.snapshot": {
        const binding = db.binding(q.params.conversation);
        if (!binding) return { items: [], version: null };
        try {
          return await pages.read(binding);
        } catch (error) {
          if (error instanceof Error && error.message === "read_busy") throw error;
          throw Error("history_unavailable");
        }
      }
      case "service.info":
        if (!client.desktop) throw Error("capability_required");
        return {
          configured: !!options.port,
          running: coordinator.pid !== null,
          stopping: false,
          active: db.live().length,
          model: options.port ? "loopback" : undefined,
          memoryMiB: Math.round(process.memoryUsage.rss() / 1048576),
        };
      case "service.status":
        return {
          epoch: db.epoch,
          pid: process.pid,
          runnerPid: coordinator.pid,
          resident: coordinator.resident,
          indexHits: pages.hits,
          changes: db.db.query<{ n: number }, []>("SELECT total_changes() AS n").get()!.n,
        };
      case "runner.release":
        coordinator.release();
        return { requested: true };
    }
  }

  coordinator.start();
  return createServer((socket) => {
    const timer = setTimeout(() => socket.destroy(), 3000);
    let outstanding = 0;
    const client: Client = {
      desktop: false,
      send: channel(
        socket,
        (raw) => {
          const parsed = api.safeParse(raw);
          if (!parsed.success) {
            socket.destroy();
            return;
          }
          const q = parsed.data;
          if (!clients.has(client)) {
            if (!("method" in q) || q.method !== "hello" || q.params.token !== secret) {
              socket.destroy();
              return;
            }
            clearTimeout(timer);
            client.desktop = q.params.capabilities?.includes("desktop") === true;
            if (client.desktop) client.focus = null;
            clients.add(client);
            const result = { version: 1, epoch: db.epoch,
              ...(q.params.capabilities && { capabilities: client.desktop ? ["desktop"] : [] }),
            };
            client.send(success("hello", { jsonrpc: "2.0", id: q.id, result }));
            for (const r of approvals.values()) route(r);
            return;
          }
          if (++outstanding > 64) {
            socket.destroy();
            return;
          }
          void invoke(client, q)
            .then((result) => {
              if ("method" in q) client.send(success(q.method, { jsonrpc: "2.0", id: q.id, result }));
            })
            .catch((e) => {
              const message = e instanceof Error && errors.some(code => code === e.message) ? e.message : "unavailable";
              client.send(failure.parse({ jsonrpc: "2.0", id: q.id, error: { code: -32000, message } }));
            })
            .finally(() => --outstanding);
        },
        () => {
          clearTimeout(timer);
          clients.delete(client);
          delete client.review;
          for (const [id, initiator] of initiators) if (initiator === client) initiators.delete(id);
          for (const r of approvals.values())
            if (r.owner === client) {
              delete r.owner;
              delete r.token;
              route(r);
            }
        },
      ),
    };
  }).listen(endpoint);
}

if (import.meta.main) serve();
