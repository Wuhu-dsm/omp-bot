import { NamedSecrets } from "./named-secrets.ts";
import { Preferences } from "./preferences.ts";
import { customProviders } from "./provider-config.ts";
import { Models } from "./models.ts";
import { SignIn } from "./sign-in.ts";
import { Dashboards } from "./dashboard.ts";
import { Delivery, queueCommand, type Choice } from "./delivery.ts";
import { listAsides, saveAside } from "./asides.ts";
import { projectGrant } from "../project.ts";
import { createServer } from "node:net";
import { sessionAuthority } from "./authority.ts";
import { Transcripts } from "@omp-bot/omp-adapter/transcript";
import { Uploads } from "./uploads.ts";
import { Reviews, type Client } from "./review.ts";
import { Pages, sessionReference } from "@omp-bot/omp-adapter/history";
import { channel } from "../channel.ts";
import { hasModelSource, credential, loadOptions, usesAgent } from "../profile.ts";
import { ownEndpoint } from "../host/endpoint.ts";
import { Predictions, Mentions } from "./completion.ts";
import { Lifetime } from "./lifetime.ts";
import { api, desktopCapabilities, errors, notify, failure, success, type Request } from "../protocol.ts";
import { ProtectedInputs } from "./protected-input.ts";
import { Coordinator } from "./coordinator.ts";
import { Ledger, publicTask } from "./ledger.ts";
import { mayUpgradeBrowseStore } from "./migration.ts";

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
  const listen = ownEndpoint(options, "server", () => mayUpgradeBrowseStore(p.db));
  const secret = credential(p, "server");
  const db = new Ledger(p.db, binding => sessionReference(p.sessions, binding),
    options.project ? model => projectGrant(p).limits?.[model] : undefined),
    models = new Models(options, db), dashboards = new Dashboards(options, db), queue = new Delivery(db),
    reviews = new Reviews(db, p.sessions, hooks),
    transcripts = new Transcripts(p.sessions, p.agent),
    pages = new Pages(p.sessions, (b) => db.hint(b));
  const signIn = new SignIn(options);
  const clients = new Set<Client>();
  const protectedInputs = new ProtectedInputs(options, db);
  const initiators = new Map<string, Client>();
  const runChanged = (run: ReturnType<typeof publicTask>) => {
    const sessionSummary = queue.sidebarSummary(run.conversation);
    return notify("run.changed", sessionSummary ? { ...run, sessionSummary } : run);
  };

  const coordinator: Coordinator = new Coordinator(
    options,
    db,
    {
      grants: task => protectedInputs.issue(task, initiators.get(task.id)),
      push: (method, params) => {
        if (method === "run.changed") {
          const run = params as ReturnType<typeof publicTask>;
          if (["completed", "cancelled", "uncertain", "failed"].includes(run.state)) {
            protectedInputs.ended(run.id, run.state === "completed");
            initiators.delete(run.id);
          }
        }
        const frame = method === "run.changed" ? runChanged(params as ReturnType<typeof publicTask>) : notify(method, params);
        const delta = frame.method === "message.delta" && frame.params.kind ? frame.params : undefined;
        // Older clients only know appends. Maintain sequence continuity without
        // appending the summary or duplicating a revised answer in their body.
        const legacy = delta && notify(method, { id: delta.id, seq: delta.seq, text: "" });
        for (const client of clients)
          if (method !== "tool.changed" || client.capabilities.includes("tools"))
            client.send(legacy && !client.capabilities.includes("richReply") ? legacy : frame);
      },
      pending: (key, prompt) => authority.pending(key, prompt),
      disconnected: () => authority.disconnected(),
    },
    hooks,
  );

  const predictions = new Predictions(options), mentions = new Mentions(options, db);
  const authority = sessionAuthority(options, db, clients, initiators, coordinator, predictions, protectedInputs);
  const { edit, focus, requireEdit, clearProtected, validate, resources } = authority;
  const lifetime = new Lifetime(options, db, coordinator, clients, signIn);
  const activeClient = (client: Client) => clients.has(client) && !lifetime.stopping;
  const preferences = new Preferences(options, activeClient);
  const secrets = new NamedSecrets(options, protectedInputs, (client, conversation) => {
    if (!activeClient(client) || client.focus !== conversation) throw Error("read_only");
    requireEdit(client, conversation, true);
  });

  function serviceInfo() {
    return {
      ...models.info(),
      running: coordinator.pid !== null,
      stopping: lifetime.stopping,
      active: db.live().length,
      memoryMiB: Math.round(process.memoryUsage.rss() / 1048576),
    };
  }

  async function invoke(client: Client, q: Request) {
    if ("result" in q) return authority.answer(client, q);
    if (
      (q.method === "service.status" || q.method === "runner.release") &&
      (!hooks.diagnostics || client.desktop)
    )
      throw Error("forbidden");
    if ((q.method === "runs.submit" || q.method === "queue.add") && q.params.taskModel &&
        (!usesAgent(options) || !client.desktop || !client.capabilities.includes("modelCenter"))) throw Error("capability_required");
    if ((q.method === "runs.submit" || q.method === "queue.add" || q.method === "queue.edit") && q.params.chips) {
      requireEdit(client, q.params.conversation, true);
      if (q.method === "queue.edit" || !db.lookup(q.params.request)) {
        const catalog = q.params.chips.some(item => item.reference?.kind === "int")
          ? await resources(client, q.params.conversation) : undefined;
        await mentions.verify(q.params.text, q.params.chips, catalog);
      }
      if (!clients.has(client)) throw Error("disconnected");
    }
    switch (q.method) {
      case "hello":
        throw Error("already_connected");
      case "secrets.list":
      case "secrets.stage":
      case "secrets.finish": return secrets.handle(client, q);
      case "settings.view":
      case "settings.shortcuts":
      case "settings.stage":
      case "settings.finish": {
        if (!client.desktop || !client.capabilities.includes("preferences")) throw Error("capability_required");
        if (q.method === "settings.view") return preferences.view(client, q.params);
        if (q.method === "settings.shortcuts") return preferences.shortcuts(q.params);
        if (q.method === "settings.stage") return preferences.stage(client, q.params);
        return preferences.finish(client, q.params);
      }
      case "providers.methods":
      case "providers.login":
      case "providers.logout":
      case "providers.deviceStatus":
      case "providers.cancel":
      case "providers.answer": {
        if (!client.desktop || !client.capabilities.includes("providers")) throw Error("capability_required");
        if (q.method === "providers.methods") return signIn.methods(client.capabilities.includes("deviceAuthorization"), client.capabilities.includes("providerInput"));
        if (q.method === "providers.cancel") return signIn.cancel(client, q.params);
        if (q.method === "providers.deviceStatus") return signIn.deviceStatus(client, q.params.attempt);
        if (q.method === "providers.answer") return signIn.answer(client, q.params);
        return signIn.change(client, q.params, () => {
          if (lifetime.stopping) throw Error("stopping");
          requireEdit(client, q.params.conversation, true);
          if (options.oauth && q.method === "providers.logout" && db.hasWork()) throw Error("busy");
        });
      }
      case "providers.custom":
      case "providers.configureCustom": {
        if (!client.desktop || !client.capabilities.includes("providers")) throw Error("capability_required");
        if (q.method === "providers.custom") return customProviders(options, () => preferences.canConfigure(client));
        return customProviders(options, () => {
          if (!preferences.canConfigure(client)) return false;
          requireEdit(client, q.params.conversation, true);
          return true;
        }, q.params);
      }
      case "providers.list":
      case "providers.choose":
      case "commands.list":
      case "settings.list":
      case "models.browse":
      case "models.configure":
      case "models.cycle":
      case "models.list":
      case "models.reset":
      case "models.choose":
        return models.menu(client, q, preferences, conversation => {
          lifetime.ensureAccepting();
          requireEdit(client, conversation, true);
        });
      case "attachments.put":
        lifetime.ensureAccepting();
        if (!client.desktop) throw Error("capability_required");
        requireEdit(client, q.params.conversation, true);
        if (!hasModelSource(options)) throw Error("attachment_unavailable");
        return (client.uploads ??= new Uploads()).put(q.params);
      case "queue.list":
      case "queue.add":
      case "queue.edit":
      case "queue.remove":
      case "queue.advance":
      case "runs.retry": {
        if (!client.desktop || !client.capabilities.includes("queue")) throw Error("capability_required");
        const { conversation } = q.params;
        let resolved: Choice | undefined;
        if (q.method !== "queue.list") lifetime.ensureAccepting();
        if (q.method === "queue.edit") {
          requireEdit(client, conversation, true);
          try { await models.validateEdit(q.params); }
          catch (error) { client.uploads?.clear(); throw error; }
          lifetime.ensureAccepting();
        } else if (q.method === "queue.add") {
          requireEdit(client, conversation, true);
          try { resolved = await models.resolve(q.params, client.capabilities.includes("models")); }
          catch (error) { client.uploads?.clear(); throw error; }
          lifetime.ensureAccepting();
        }
        requireEdit(client, conversation, q.method !== "queue.list");
        if (q.method === "queue.add" || q.method === "queue.edit") {
          try { protectedInputs.check(client, q.params); }
          catch (error) { client.uploads?.clear(); throw error; }
        }
        const result = queueCommand(q, queue, hasModelSource(options), client.uploads, validate(conversation), (id, steer) => {
          // Dispatch checks the grant against the editor who committed this revision.
          if (q.method === "queue.add" || q.method === "queue.edit" || q.method === "runs.retry") initiators.set(id, client);
          coordinator.delivery(queue, { conversation, id }, steer);
        }, resolved);
        return "duplicate" in result && result.duplicate ? models.receipt(result) : result;
      }
      case "sessions.checkout":
      case "sessions.manage":
      case "runs.submit": {
        lifetime.ensureAccepting();
        requireEdit(client, q.params.conversation, true);
        const operation = q.method === "sessions.manage" ? q.params.operation : undefined;
        const summarize = q.method === "sessions.checkout" && q.params.summarize;
        if ((operation || summarize) && (!usesAgent(options) || !client.desktop ||
            !client.capabilities.includes("sessionActions"))) throw Error("capability_required");
        let resolved: Choice | undefined;
        if (q.method === "runs.submit" || operation || summarize) {
          try {
            resolved = operation && operation !== "compact" && operation !== "handoff"
              ? db.lookup(q.params.request) ? undefined : models.select(await models.list(q.params.conversation), {})
              : await models.resolve(q.params, client.capabilities.includes("models"));
          }
          catch (error) { client.uploads?.clear(); throw error; }
          lifetime.ensureAccepting();
          requireEdit(client, q.params.conversation, true);
        }
        const manifest = q.method === "runs.submit" ? q.params.images : undefined;
        if (!manifest) client.uploads?.clear();
        const images = manifest && client.uploads?.take(q.params.conversation, q.params.request, manifest);
        if (manifest && (!images || !hasModelSource(options))) throw Error("attachment_unavailable");
        if (q.method === "runs.submit") protectedInputs.check(client, q.params);
        const task = db.submit(q.params, validate(q.params.conversation), images, resolved);
        if (!task.duplicate) initiators.set(task.id, client);
        hooks.afterSubmit?.();
        setImmediate(() => coordinator.pump());
        return task.duplicate ? models.receipt(task) : task;
      }
      case "runs.list":
        return Promise.all(db.runs(q.params).map(task => models.receipt(task)));
      case "runs.lookup":
        if (!client.desktop) throw Error("capability_required");
        return models.receipt(db.lookup(q.params.request));
      case "runs.forget": {
        if (!client.desktop) throw Error("capability_required");
        const task = db.get(q.params.id);
        if (task?.state === "failed") requireEdit(client, task.conversation);
        return db.forget(q.params.id);
      }
      case "runs.get": {
        const task = db.get(q.params.id);
        if (!task) throw Error("not_found");
        return models.receipt(publicTask(task));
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
          const frame = runChanged(publicTask(db.get(outcome.id)!));
          for (const c of clients) c.send(frame);
          setImmediate(() => coordinator.pump());
        }
        return outcome;
      }
      case "runs.cancel":
        requireEdit(client, db.get(q.params.id)?.conversation);
        return coordinator.cancel(q.params.id);
      case "sessions.edit": {
        if (!client.desktop) throw Error("capability_required");
        const access = edit(client, q.params.conversation, q.params.takeover);
        secrets.invalidate(client);
        signIn.recheckOwner();
        preferences.selection(client, !!q.params.conversation && access.access !== "edit");
        return access;
      }
      case "mcp.catalog":
      case "mcp.prompt":
      case "mcp.reconnect": return authority.mcp(client, q);
      case "tools.revoke":
      case "tools.list":
        if (!client.desktop || !client.capabilities.includes("tools")) throw Error("capability_required");
        if (q.method === "tools.list") return coordinator.tools(q.params.conversation);
        if (!usesAgent(options)) throw Error("unavailable");
        requireEdit(client, q.params.conversation);
        clearProtected(client);
        return coordinator.revoke(q.params.conversation);
      case "approvals.focus":
        if (client.focus !== q.params.conversation) {
          preferences.invalidate(client);
          secrets.invalidate(client);
        }
        if (q.params.conversation) requireEdit(client, q.params.conversation);
        focus(client, q.params.conversation);
        return { conversation: client.focus };
      case "asides.routing": {
        if (!client.desktop) throw Error("capability_required");
        const { automatic, commands } = await models.inspect();
        const files = commands.filter(row => row.kind === "side" && !row.reason).map(row => row.name);
        return { automatic, files };
      }
      case "asides.list":
        if (!client.desktop) throw Error("capability_required");
        return listAsides(db, await models.inspect().then(data => data.automatic, () => false), q.params.before);
      case "asides.save":
        if (!client.desktop) throw Error("capability_required");
        lifetime.ensureAccepting();
        requireEdit(client, q.params.conversation, true);
        return saveAside(db, q.params);
      case "editor.protect":
      case "editor.protected":
        if (!client.desktop) throw Error("capability_required");
        lifetime.ensureAccepting();
        requireEdit(client, q.params.conversation, true);
        return q.method === "editor.protect" ? protectedInputs.protect(client, q.params)
          : protectedInputs.list(client, q.params.conversation);
      case "editor.complete":
      case "editor.mentions":
        if (!client.desktop) throw Error("capability_required");
        if (q.method === "editor.complete") return mentions.names(q.params.scope, q.params.query);
        return mentions.search(q.params, await resources(client, q.params.conversation));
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
        if (!usesAgent(options) && options.oauth) return {};
        lifetime.ensureAccepting();
        const { conversation, turn } = q.params;
        requireEdit(client, conversation);
        const last = db.runs({ conversation, limit: 1 })[0] as { id: string; state: string } | undefined;
        if (last?.id !== turn || last.state !== "completed" || client.prediction === turn) return {};
        client.prediction = turn;
        const prediction = coordinator.sentence(conversation, turn);
        // Reserve the ticket before the model reply. A newer edit or a switch
        // away and back can then retire the in-flight suggestion as well.
        const [result, hint] = await Promise.all([prediction,
          predictions.complete(client, { before: "", prefix: "" }, prediction.then(item => item?.text))]);
        if (!result || !clients.has(client) || client.editing !== conversation || client.prediction !== turn) return {};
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
        if (q.params.details && !client.capabilities.includes("usageDetails")) throw Error("capability_required");
        return dashboards.load(db.sources(), q.params.refresh, q.params.details);
      case "service.info":
        if (!client.desktop) throw Error("capability_required");
        if (hasModelSource(options)) await models.inspect().catch(() => undefined);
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
                client.capabilities = desktopCapabilities.filter((c) => requested?.includes(c) &&
                  (!["deviceAuthorization", "providerInput"].includes(c) || options.oauth));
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
              authority.available();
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
            signIn.cancel(client);
            preferences.invalidate(client);
            secrets.invalidate(client);
            clearProtected(client);
            if (clients.delete(client)) lifetime.activity();
            const last = ![...clients].some(c => c.desktop);
            predictions.release(client);
            mentions.stop(last);
            models.stop(last);
            if (client.capabilities.includes("preferences"))
              preferences.stop(![...clients].some(peer => peer.desktop && peer.capabilities.includes("preferences")));
            delete client.review;
            authority.detached(client);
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
