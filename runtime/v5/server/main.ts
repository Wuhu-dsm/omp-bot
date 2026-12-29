import { Dashboards } from "./dashboard.ts";
import { Delivery, queueCommand } from "./delivery.ts";
import { listAsides, saveAside } from "./asides.ts";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { Transcripts } from "@omp-bot/omp-adapter/transcript";
import { Uploads } from "./uploads.ts";
import { Reviews, type Client, type Route } from "./review.ts";
import { Pages, current, sessionPath, externalWriter, sessionReference } from "@omp-bot/omp-adapter/history";
import { channel } from "../channel.ts";
import { configuredModel, credential, loadOptions } from "../profile.ts";
import { ownEndpoint } from "../host/endpoint.ts";
import { Predictions, Mentions } from "./completion.ts";
import { Lifetime } from "./lifetime.ts";
import { api, desktopCapabilities, errors, event, failure, success, type Request } from "../protocol.ts";
import { Coordinator } from "./coordinator.ts";
import { Ledger, publicTask } from "./ledger.ts";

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
export function serve(hooks: Hooks = {}, options = loadOptions(hooks.diagnostics ? ["--loopback"] : [])) {
  const { p } = options;
  const listen = ownEndpoint(options, "server");
  const secret = credential(p, "server");
  const db = new Ledger(p.db, binding => sessionReference(p.sessions, binding)),
    dashboards = new Dashboards(options), queue = new Delivery(db),
    reviews = new Reviews(db, p.sessions, hooks),
    transcripts = new Transcripts(p.sessions, p.agent),
    pages = new Pages(p.sessions, (b) => db.hint(b));
  const clients = new Set<Client>(),
    approvals = new Map<string, Route>();
  const initiators = new Map<string, Client>();
  const notify = (method: string, params: unknown) => event.parse({ jsonrpc: "2.0", method, params });

  function route(r: Route) {
    if (r.owner || r.prompt.expires <= Date.now()) return;
    const editor = ownerOf(r.conversation);
    const matches = (c: Client) =>
      editor
        ? c === editor && c.focus === r.conversation
        : !c.desktop && (c.focus === undefined || c.focus === r.conversation);
    const initiator = initiators.get(r.key.id);
    const owner = initiator && matches(initiator) ? initiator : [...clients].find(matches);
    if (!owner) return;
    r.token = randomUUID();
    r.owner = owner;
    r.visible = performance.now();
    owner.send(
      event.parse({
        jsonrpc: "2.0",
        method: "approval.request",
        id: r.token,
        params: {
          id: r.key.id,
          conversation: r.conversation,
          description: r.prompt.description,
          expires: r.prompt.expires,
        },
      }),
    );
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

  const predictions = new Predictions(options), mentions = new Mentions(options, db);
  const lifetime = new Lifetime(options, db, coordinator, clients);

  function serviceInfo() {
    const model = configuredModel(options);
    return {
      configured: !!model,
      vision: model ? true : undefined,
      running: coordinator.pid !== null,
      stopping: lifetime.stopping,
      active: db.live().length,
      model,
      chatOnly: options.kimi,
      memoryMiB: Math.round(process.memoryUsage.rss() / 1048576),
    };
  }

  function ownerOf(conversation: string) {
    return [...clients].find((c) => c.editing === conversation);
  }

  function focus(client: Client, conversation: string | null) {
    if (client.focus !== conversation) delete client.review;
    client.focus = conversation;
    for (const r of approvals.values()) {
      const editor = ownerOf(r.conversation);
      if (
        r.owner &&
        ((r.owner === client && conversation !== r.conversation) || (editor && editor !== r.owner))
      ) {
        r.owner.send(notify("approval.closed", { id: r.key.id, token: r.token }));
        delete r.owner;
        delete r.token;
        delete r.visible;
      }
      route(r);
    }
  }

  function locked(conversation: string) {
    const binding = db.binding(conversation);
    if (!binding || db.live().some((row) => row.conversation === conversation)) return false;
    try {
      return externalWriter(p.sessions, binding);
    } catch {
      throw Error("history_unavailable");
    }
  }

  function revoke(client: Client, access: "observe" | "locked") {
    client.uploads?.clear();
    const conversation = client.editing;
    delete client.editing;
    client.blocked = conversation;
    focus(client, null);
    client.send(notify("sessions.access", { conversation, access }));
  }

  function edit(client: Client, conversation: string | null, takeover = false) {
    if (client.editing && client.editing !== conversation) {
      client.uploads?.clear();
      delete client.editing;
      focus(client, null);
    }
    if (client.blocked !== conversation) delete client.blocked;
    if (!conversation) return { conversation, access: "observe" };
    const editor = ownerOf(conversation);
    if (locked(conversation)) {
      if (editor) revoke(editor, "locked");
      client.blocked = conversation;
      return { conversation, access: "locked" };
    }
    if (editor === client) return { conversation, access: "edit" };
    if (!takeover && (editor || client.blocked)) return { conversation, access: "observe" };
    client.editing = conversation;
    delete client.blocked;
    if (editor) revoke(editor, "observe");
    focus(client, null);
    return { conversation, access: "edit" };
  }

  function requireEdit(client: Client, conversation?: string, writing = false) {
    if (!conversation) return;
    const editor = ownerOf(conversation);
    if (client.desktop ? editor !== client : editor !== undefined) throw Error("read_only");
    if (writing && client.desktop && locked(conversation)) {
      revoke(client, "locked");
      throw Error("read_only");
    }
  }

  const validate = (conversation: string) => (version: string) => {
    const b = db.binding(conversation);
    if (!b) throw Error("not_found");
    let stamp: string;
    try {
      stamp = current(sessionPath(p.sessions, b));
    } catch {
      throw Error("history_unavailable");
    }
    if (stamp !== version) throw Error("stale_version");
  };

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
    if (
      (q.method === "service.status" || q.method === "runner.release") &&
      (!hooks.diagnostics || client.desktop)
    )
      throw Error("forbidden");
    if ((q.method === "runs.submit" || q.method === "queue.add" || q.method === "queue.edit") && q.params.chips) {
      requireEdit(client, q.params.conversation, true);
      if (q.method === "queue.edit" || !db.lookup(q.params.request)) await mentions.verify(q.params.text, q.params.chips);
      if (!clients.has(client)) throw Error("disconnected");
    }
    switch (q.method) {
      case "hello":
        throw Error("already_connected");
      case "attachments.put":
        lifetime.ensureAccepting();
        if (!client.desktop) throw Error("capability_required");
        requireEdit(client, q.params.conversation, true);
        if (!configuredModel(options)) throw Error("attachment_unavailable");
        return (client.uploads ??= new Uploads()).put(q.params);
      case "queue.list":
      case "queue.add":
      case "queue.edit":
      case "queue.remove":
      case "queue.advance":
      case "runs.retry": {
        if (!client.desktop || !client.capabilities.includes("queue")) throw Error("capability_required");
        const { conversation } = q.params;
        if (q.method !== "queue.list") lifetime.ensureAccepting();
        requireEdit(client, conversation, q.method !== "queue.list");
        return queueCommand(q, queue, configuredModel(options), client.uploads, validate(conversation), (id, steer) => {
          if (q.method === "queue.add" || q.method === "runs.retry") initiators.set(id, client);
          coordinator.delivery(queue, { conversation, id }, steer);
        });
      }
      case "sessions.checkout":
      case "runs.submit": {
        lifetime.ensureAccepting();
        requireEdit(client, q.params.conversation, true);
        if (q.method === "runs.submit" && q.params.model && q.params.model !== configuredModel(options)) {
          client.uploads?.clear();
          throw Error("not_configured");
        }
        const manifest = q.method === "runs.submit" ? q.params.images : undefined;
        if (!manifest) client.uploads?.clear();
        const images = manifest && client.uploads?.take(q.params.conversation, q.params.request, manifest);
        if (manifest && (!images || !configuredModel(options))) throw Error("attachment_unavailable");
        const task = db.submit(q.params, validate(q.params.conversation), images);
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
      case "runs.forget": {
        if (!client.desktop) throw Error("capability_required");
        const task = db.get(q.params.id);
        if (task?.state === "failed") requireEdit(client, task.conversation);
        return db.forget(q.params.id);
      }
      case "runs.get": {
        const task = db.get(q.params.id);
        if (!task) throw Error("not_found");
        return publicTask(task);
      }
      case "runs.review":
        requireEdit(client, db.get(q.params.id)?.conversation);
        return reviews.open(client, q.params.id);
      case "runs.resolve": {
        if (q.params.action === "retry") lifetime.ensureAccepting();
        requireEdit(client, db.get(q.params.id)?.conversation, q.params.action === "retry");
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
        requireEdit(client, db.get(q.params.id)?.conversation);
        return coordinator.cancel(q.params.id);
      case "sessions.edit":
        if (!client.desktop) throw Error("capability_required");
        return edit(client, q.params.conversation, q.params.takeover);
      case "approvals.focus":
        if (q.params.conversation) requireEdit(client, q.params.conversation);
        focus(client, q.params.conversation);
        return { conversation: client.focus };
      case "asides.list":
        if (!client.desktop) throw Error("capability_required");
        return listAsides(db, p.agent, q.params.before);
      case "asides.save":
        if (!client.desktop) throw Error("capability_required");
        lifetime.ensureAccepting();
        requireEdit(client, q.params.conversation, true);
        return saveAside(db, q.params);
      case "editor.complete":
      case "editor.mentions":
        if (!client.desktop) throw Error("capability_required");
        return q.method === "editor.mentions" ? mentions.search(q.params) : mentions.names(q.params.scope, q.params.query);
      case "editor.feedback":
        if (!client.desktop) throw Error("capability_required");
        return predictions.feedback(client, q.params);
      case "editor.predict": {
        if (!client.desktop) throw Error("capability_required");
        lifetime.ensureAccepting();
        return predictions.complete(client, q.params);
      }
      case "editor.sentence": {
        if (!client.desktop) throw Error("forbidden");
        lifetime.ensureAccepting();
        const { conversation, turn } = q.params;
        requireEdit(client, conversation);
        const last = db.runs({ conversation, limit: 1 })[0] as { id: string; state: string } | undefined;
        if (last?.id !== turn || last.state !== "completed" || client.prediction === turn) return {};
        client.prediction = turn;
        const result = await coordinator.sentence(conversation, turn);
        if (!result || !clients.has(client) || client.editing !== conversation || client.prediction !== turn) return {};
        const hint = result.text ? await predictions.complete(client, { before: "", prefix: "" }, result.text) : {};
        return { ...hint, usage: result.usage };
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
      case "service.stop": {
        if (!client.desktop) throw Error("capability_required");
        const alreadyStopping = lifetime.stopping;
        const receipt = lifetime.stop();
        if (!alreadyStopping) {
          const notice = notify("service.stopping", serviceInfo());
          for (const peer of clients) if (peer.capabilities.includes("serviceStop")) peer.send(notice);
        }
        return receipt;
      }
      case "usage.dashboard":
        if (!client.desktop || !client.capabilities.includes("usageDashboard")) throw Error("capability_required");
        return dashboards.load(db.sources(), q.params.refresh);
      case "service.info":
        if (!client.desktop) throw Error("capability_required");
        return serviceInfo();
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
  return listen(
    createServer((socket) => {
      const timer = setTimeout(() => socket.destroy(), 3000);
      let outstanding = 0;
      const client: Client = {
        desktop: false,
        capabilities: [],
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
              const requested = q.params.capabilities;
              client.desktop = requested?.includes("desktop") === true;
              if (client.desktop) {
                client.focus = null;
                client.capabilities = desktopCapabilities.filter((c) => requested?.includes(c));
              }
              clients.add(client);
              lifetime.activity();
              const result = {
                version: 1,
                epoch: db.epoch,
                ...(requested && { capabilities: client.capabilities }),
              };
              client.send(success("hello", { jsonrpc: "2.0", id: q.id, result }));
              if (lifetime.stopping && client.capabilities.includes("serviceStop"))
                client.send(notify("service.stopping", serviceInfo()));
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
                const message =
                  e instanceof Error && errors.some((code) => code === e.message) ? e.message : "unavailable";
                client.send(failure.parse({ jsonrpc: "2.0", id: q.id, error: { code: -32000, message } }));
              })
              .finally(() => --outstanding);
          },
          () => {
            clearTimeout(timer);
            client.uploads?.clear();
            if (clients.delete(client)) lifetime.activity();
            const last = ![...clients].some(c => c.desktop);
            predictions.release(client, last);
            mentions.stop(last);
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
    }),
  );
}

if (import.meta.main) {
  try {
    serve({}, loadOptions(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "startup_failed");
    process.exit(78);
  }
}
