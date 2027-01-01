import { join } from "node:path";
import { activeSelection, admittedSelection, current, sessionPath } from "@omp-bot/omp-adapter/history";
import { childEnv, hasModelSource, modelArgs, usesAgent, type Options } from "../profile.ts";
import { configurationKey, isolatedCommand } from "../project.ts";
import authorization from "../authorizations.json";
import { catalog, commands, settingList, type Catalog } from "../protocol.ts";
import { active, blocker } from "./migration.ts";
import type { Preferences } from "./preferences.ts";
import type { Client } from "./review.ts";
import type { Request } from "../protocol.ts";
import { center, draft, draftChoice, type Draft, type DraftChoice, type Filter } from "../model-center.ts";
import { providerHandle, providerList } from "../public-values.ts";
import { pendingEdit, targets, type Choice, type Task } from "./delivery.ts";
import { unpack } from "./uploads.ts";
import type { Ledger } from "./ledger.ts";
import type { ProviderChange } from "../provider-config.ts";
import { LocalWorker } from "./completion.ts";

const selected = catalog.extend(providerList.shape);
const projection = catalog.extend(settingList.shape).extend(commands.shape).extend(providerList.shape);
type Profile = ReturnType<typeof projection.parse>;
type Target = Choice & { taskModel?: string; images?: string[]; conversation: string; mode?: string; request: string };
const empty: Catalog = { items: [], model: "" };

type MenuRequest = Extract<Request, { method: `models.${string}` | "settings.list" | "commands.list"
  | "providers.choose" | "providers.list" }>;
type SettingsCommand = { center?: true; change?: unknown; bindings?: Record<string, string>; query?: string; scratch?: string; edit?: unknown;
  edits?: unknown; secrets?: unknown; customProviders?: true | ProviderChange };
export async function projected(options: Options, query: SettingsCommand) {
  const { p, sdkRoot } = options;
  const child = Bun.spawn([
    ...isolatedCommand(options, options.personal && (query.center || query.customProviders) ? true : "preferences"),
    "--no-env-file", "--no-install", "--config=" + join(sdkRoot, "bunfig.toml"),
    join(import.meta.dir, "../runner/main.ts"), "--preferences", ...modelArgs(options),
  ], {
    cwd: p.home, env: childEnv(options), stdin: Buffer.from(JSON.stringify(query)), stdout: "pipe", stderr: "ignore",
    timeout: 12000, killSignal: "SIGKILL",
  });
  const [status, bytes] = await Promise.all([child.exited, new Response(child.stdout).text()]);
  if (status !== 0 || bytes.length > 256 * 1024) throw Error("unavailable");
  return JSON.parse(bytes) as unknown;
}

// A session pin belongs to a provider. When the saved model leaves the
// filtered SDK catalog, its original authorization still identifies that
// provider. Never use this lookup to make a withdrawn model selectable.
function retainedAccount(items: Catalog["items"], target?: string, saved?: Choice, originalProvider?: string) {
  if (!saved?.account || !target) return;
  const provider = items.find(item => item.id === target)?.provider;
  if (!provider) throw Error("not_configured");
  const prior = items.find(item => item.id === saved.model)?.provider ?? originalProvider;
  if (prior) return prior === provider ? saved.account : undefined;
  const owners = authorization.providers.filter(row => saved.model && row.models.includes(saved.model));
  if (owners.length !== 1) throw Error("not_configured");
  return owners[0]!.id === provider ? saved.account : undefined;
}

export class Models extends LocalWorker {
  private last?: { key: string; result: Promise<Profile> };
  private directory?: Pick<Catalog, "model" | "items">;
  private get current() { return this.directory?.items.find(m => m.id === this.directory?.model); }
  private selection?: { key: string; result: Promise<ReturnType<typeof selected.parse>> };
  constructor(options: Options, private ledger: Ledger) { super(options, "--catalog"); }

  private async browseSDK(query?: object): Promise<unknown> {
    const bytes = await this.request<string>({ query });
    if (typeof bytes !== "string") throw Error("unavailable");
    return JSON.parse(bytes);
  }

  async receipt<T extends { id: string; conversation: string; state: string } | null>(task: T) {
    if (!task || task.state !== "completed" || !usesAgent(this.options)) return task;
    const binding = this.ledger.binding(task.conversation);
    const key = this.ledger.db.query<{ id: string; attempt: string; receipt: string }, [string]>(`
      SELECT coalesce(owner.id,r.id) id, coalesce(owner.attempt,r.attempt) attempt,r.receipt
      FROM runs r LEFT JOIN runs owner ON owner.attempt=r.worker AND owner.receipt=r.receipt
        AND owner.conversation=r.conversation
      WHERE r.id=? AND r.receipt IS NOT NULL AND r.state='completed'`).get(task.id);
    if (!binding || !key) return task;
    const confirmed = await admittedSelection(this.options.p.sessions, binding, key).catch(() => undefined);
    return confirmed ? { ...task, ...confirmed } : task;
  }

  private revision(conversation?: string) {
    const key = configurationKey(this.options.p, usesAgent(this.options), this.options.oauth);
    if (!conversation) return key;
    const edit = pendingEdit(this.ledger.db, conversation), binding = this.ledger.binding(conversation);
    if (!edit && !binding) return key;
    const stamp = binding && current(sessionPath(this.options.p.sessions, binding));
    return new Bun.SHA256().update(JSON.stringify([key, conversation, stamp, edit])).digest("hex");
  }

  async menu(client: Client, q: MenuRequest, preferences: Preferences, edit: (conversation: string) => void) {
    const { capabilities } = client;
    if (!client.desktop) throw Error("capability_required");
    if (q.method === "providers.list" || q.method === "providers.choose") {
      if (!capabilities.includes("providers")) throw Error("capability_required");
      if (q.method === "providers.list") return this.providers(q.params.conversation);
      if (q.params.model && !capabilities.includes("models")) throw Error("capability_required");
      return this.providers(q.params.conversation, q.params, () => edit(q.params.conversation));
    }
    if (!capabilities.includes("models")) throw Error("capability_required");
    if (q.method === "commands.list") return { commands: (await this.inspect()).commands };
    if (q.method === "settings.list") {
      const { automatic, settings, preset, roleSource } = await this.inspect();
      return { automatic, settings, preset, roleSource };
    }
    if (q.method === "models.list") return this.list(q.params.conversation);
    if (q.method === "models.choose" && !q.params.role || q.method === "models.reset")
      return this.change(q.params, () => edit(q.params.conversation));
    if (!capabilities.includes("modelCenter")) throw Error("capability_required");
    if (q.method === "models.browse") return this.browse(q.params, () =>
      (!q.params.conversation || q.params.conversation === client.editing) &&
      preferences.canConfigure(client));
    const { conversation } = q.params;
    const authorize = () => edit(conversation);
    authorize();
    const key = this.revision(conversation), saved = await this.saved(conversation);
    const check = () => {
      authorize();
      if (this.revision(conversation) !== key) throw Error("stale_version");
    };
    if (q.method === "models.configure") {
      const { revision, confirm, change, scope } = q.params;
      const local = change.action === "assign" || change.action === "use";
      if (scope === "session" && !local) throw Error("invalid_query");
      if (!preferences.canConfigure(client)) throw Error("read_only");
      if (revision !== key) throw Error("stale_version");
      check();
      if (confirm && local && scope !== "desktop") {
        const choice = draftChoice.safeParse(await this.browseSDK({ change, edit: saved }));
        if (!choice.success) throw Error("invalid_query");
        await this.apply(conversation, choice.data, check, saved);
      } else if (confirm) {
        await preferences.configure(client, { ...q.params, revision: this.revision() }, saved, check);
      }
      return { applied: confirm, revision: this.revision(conversation) };
    }
    const slot = q.method === "models.choose" ? { pick: q.params.role } : { direction: q.params.direction };
    const picked = draftChoice.safeParse(await this.browseSDK({ ...slot, edit: saved }));
    if (!picked.success || !picked.data.role) throw Error("not_configured");
    if (q.method === "models.choose") {
      const { role, model, effort, fromEffort } = q.params;
      if (picked.data.role !== role || picked.data.model !== model) throw Error("not_configured");
      if (fromEffort) picked.data.effort = this.adjusted(picked.data, fromEffort, effort);
      else if (effort !== undefined && picked.data.effort !== effort) throw Error("not_configured");
    }
    return this.apply(conversation, picked.data, check, saved);
  }

  private adjusted(catalog: Catalog, fromEffort: string, effort?: string) {
    if (catalog.effort !== fromEffort) throw Error("not_configured");
    if (!effort || !catalog.items.find(item => item.id === catalog.model)?.levels.includes(effort))
      throw Error("unsupported_effort");
    return effort;
  }

  private keyFor(value: { model: string; effort?: string; session?: Draft; role?: string }) {
    return JSON.stringify([this.revision(), value.session, value.role, value.role && value.model, value.role && value.effort]);
  }

  private async apply(conversation: string, choice: DraftChoice, check: () => void, saved?: Choice, pin?: { account?: string }) {
    const { session, role, providers, ...catalog } = choice;
    const { items, model, effort } = catalog;
    if (!items.some(item => item.id === model)) throw Error("not_configured");
    const account = pin ? pin.account : await this.accountFor(items, model, saved);
    check();
    this.writeChoice(conversation, model, effort, account, session, role);
    this.selection = { key: this.keyFor(choice), result: Promise.resolve({ ...catalog, providers }) };
    return { ...catalog, source: "session" as const };
  }

  private async browse({ conversation, ...query }: Filter, writable: () => boolean) {
    const key = this.revision(conversation);
    const edit = conversation ? await this.saved(conversation) : undefined;
    const result = await this.browseSDK({ ...query, edit });
    const page = center.parse({ ...(result as object), revision: key, writable: writable() });
    if (this.revision(conversation) !== key) throw Error("stale_version");
    return page;
  }

  async inspect() {
    this.directory = undefined;
    const key = this.revision();
    if (!this.last || key !== this.last.key) {
      this.last = { key, result: this.browseSDK().then(data => projection.parse(data)) };
    }
    const pending = this.last;
    try {
      const profile = await pending.result;
      if (pending !== this.last || key !== this.revision()) throw Error("stale_version");
      this.directory = { model: profile.model, items: profile.items };
      return profile;
    } catch (error) {
      if (this.last === pending) this.last = undefined;
      throw error;
    }
  }

  info() {
    const { p } = this.options;
    const project = usesAgent(this.options) || undefined;
    const configured = hasModelSource(this.options);
    const model = configured ? this.current : undefined;
    // A lost default must not lock the user out of choosing a remaining
    // authorized model. Selection still fails closed in select().
    return {
      configured: !!model || !!(project && configured && this.directory?.items.length),
      model: model?.title, vision: model?.vision, project,
      workspace: project ? p.workspace : undefined,
    };
  }

  private async saved(conversation: string) {
    const db = this.ledger.db;
    const edit = pendingEdit(db, conversation);
    if (edit) return edit.model ? edit : undefined;
    const binding = this.ledger.binding(conversation);
    if (!binding || !usesAgent(this.options)) return;
    const active = await activeSelection(this.options.p.sessions, binding, (id, attempt, receipt) =>
      !!db.query("SELECT 1 FROM runs WHERE id=? AND conversation=? AND attempt=? AND receipt=? AND state='completed'")
        .get(id, conversation, attempt, receipt));
    if (active) return { ...active, session: draft.optional().parse(active.session) };
  }

  private async context(conversation?: string) {
    if (!hasModelSource(this.options)) return { catalog: empty, providers: [] };
    const existing = conversation ? await this.saved(conversation) : undefined;
    if (existing && (existing.session !== undefined || existing.role)) {
      // A named preset follows subsequent edits to that definition. Resolve
      // it afresh after a config change, without overriding another session.
      const current = this.revision(), key = this.keyFor(existing);
      if (this.selection?.key !== key) {
        const result = this.browseSDK({ selection: true, edit: existing }).then(v => selected.parse(v));
        this.selection = { key, result };
      }
      const projection = this.selection;
      try {
        const { providers, ...choice } = await projection.result;
        if (this.revision() !== current) throw Error("stale_version");
        return { providers, account: existing.account, catalog: { ...choice, source: "session" as const } };
      } catch (error) {
        if (projection === this.selection) this.selection = undefined;
        throw error;
      }
    }
    const { items, model, effort, roleSource, providers } = await this.inspect();
    if (!existing) {
      if (this.options.oauth && !items.length) return { catalog: empty, providers };
      return { catalog: { items, model, effort, source: roleSource }, providers };
    }
    const current = items.find(item => item.id === existing.model);
    return { providers, account: existing.account, catalog: {
      items, model: existing.model, effort: existing.effort ?? current?.defaultLevel, source: "session" as const,
    } };
  }

  async list(conversation?: string): Promise<Catalog> {
    return (await this.context(conversation)).catalog;
  }

  private async providers(conversation?: string, change?: { provider: string; account?: string; model?: string },
    authorize?: () => void) {
    const { providers, account, catalog } = await this.context(conversation);
    const model = change?.model ?? catalog.model;
    const provider = catalog.items.find(item => item.id === model)?.provider;
    if (!change || !conversation) return { providers, provider, account };
    authorize!();
    if (!provider || provider !== change.provider) throw Error("not_configured");
    const target = providers.find(row => row.id === provider);
    if (target?.method !== "accounts" || change.account && !target.accounts.some(row =>
        row.id === change.account && row.state === "available" && row.pinnable !== false)) throw Error("not_configured");
    await this.change({ conversation, model, effort: model === catalog.model ? catalog.effort : undefined },
      authorize!, { account: change.account });
    return { providers, provider, account: change.account };
  }

  private async change(target: { conversation: string; model?: string; effort?: string; fromEffort?: string }, authorize: () => void,
    pin?: { account?: string }) {
    const { conversation, model, effort } = target;
    const key = this.revision(conversation), saved = await this.saved(conversation);
    const check = () => {
      authorize();
      if (this.revision(conversation) !== key) throw Error("stale_version");
    };
    if (target.fromEffort) {
      const catalog = await this.list(conversation);
      check();
      if (catalog.model !== model) throw Error("not_configured");
      const next = this.adjusted(catalog, target.fromEffort, effort);
      // A pending direct assignment must still install the default selector.
      // Otherwise keep the active SDK slot without editing the preset.
      const role = saved?.role ?? ((this.options.project || this.options.personal) && (!saved || saved.session !== undefined) ? "default" : undefined);
      this.writeChoice(conversation, model, next, saved?.account, saved?.session, role);
      return { ...catalog, effort: next, source: "session" as const };
    }
    // Resetting a role must not unpin its provider. Resolve the restored
    // default before deciding which account and other roles still apply.
    const retain = saved?.account || Object.keys(saved?.session?.roles ?? {}).some(key => key !== "default");
    if ((this.options.project || this.options.personal) && saved && (model ? saved.session !== undefined || saved.role : retain)) {
      check();
      if (pin && model === saved.model) {
        this.writeChoice(conversation, model, saved.effort, pin.account, saved.session, saved.role);
        return;
      }
      const change = model ? { action: "assign", role: "default", model, effort: effort === "default" ? undefined : effort }
        : { action: "reset" };
      const choice = draftChoice.safeParse(await this.browseSDK({ change, edit: saved }));
      if (!choice.success) throw Error(effort ? "unsupported_effort" : "not_configured");
      return this.apply(conversation, choice.data, check, saved, pin);
    }
    const catalog = await this.list();
    const account = pin ? pin.account : await this.accountFor(catalog.items, model, saved);
    check();
    return this.choose(catalog, target, account);
  }

  private async accountFor(items: Catalog["items"], model?: string, saved?: Choice) {
    const originalProvider = model && saved?.account && saved.model && this.options.personal === true &&
        !items.some(item => item.id === saved.model)
      ? providerHandle.nullable().parse(await this.browseSDK({ modelOwner: saved.model })) ?? undefined
      : undefined;
    return retainedAccount(items, model, saved, originalProvider);
  }

  select(available: Catalog, target: Choice): Required<Pick<Choice, "model">> & Choice {
    const id = target.model ?? available.model;
    const item = available.items.find(m => m.id === id);
    if (!item) throw Error("not_configured");
    const inherited = item.id === available.model ? available.effort : item.defaultLevel;
    const effort = target.effort === "default" ? item.defaultLevel : target.effort ?? inherited;
    if (effort && !item.levels.includes(effort)) throw Error("unsupported_effort");
    return { model: item.id, effort };
  }

  private choose(catalog: Catalog, target: { conversation: string; model?: string; effort?: string }, account?: string) {
    const { conversation } = target;
    const selected = target.model && this.select(catalog, { model: target.model, effort: target.effort ?? "default" });
    this.writeChoice(conversation, selected ? selected.model : "",
      selected && target.effort && target.effort !== "default" ? selected.effort : undefined, account);
    return selected ? { items: catalog.items, ...selected, source: "session" as const } : catalog;
  }

  private writeChoice(conversation: string, model: string, effort?: string, account?: string, session?: Draft, role?: string) {
    const db = this.ledger.db;
    db.transaction(() => {
      if (db.query("SELECT 1 FROM runs WHERE conversation=? AND state IN " + blocker).get(conversation)) throw Error("busy");
      if (!model && !this.ledger.binding(conversation)) {
        db.run("DELETE FROM model_choices WHERE scope='edit' AND subject=?", [conversation]);
        return;
      }
      db.run("INSERT INTO model_choices VALUES('edit',?,?,?,?,?) ON CONFLICT(scope,subject) DO UPDATE " +
        "SET model=excluded.model, effort=excluded.effort, account=excluded.account, session=excluded.session",
        [conversation, model, effort ?? null, account ?? null,
          session === undefined && !role ? null : JSON.stringify({ session, role })]);
    }).immediate();
  }

  async validateEdit(change: { id: string; conversation: string; images?: string[]; keepImages?: number[] }) {
    const item = this.ledger.get(change.id);
    if (!item || item.conversation !== change.conversation || item.state !== "queued" || !item.input)
      throw Error("not_found");
    if (!(change.images?.length || (change.keepImages?.length ?? unpack(item.input).images?.length))) return;
    const available = await this.list(change.conversation);
    const current = available.items.find(m => m.id === (item.model ?? available.model));
    if (!current?.vision) throw Error("attachment_unavailable");
  }

  async resolve(intent: Target, selectable: boolean): Promise<Choice | undefined> {
    if (!selectable && (intent.taskModel || intent.effort || intent.model && this.options.project)) throw Error("capability_required");
    // The ledger checks the original intent even if that model has since been revoked.
    if (this.ledger.lookup(intent.request)) return;
    if (!this.options.personal && !this.options.project && !intent.model && !intent.effort && !intent.images) return;
    const { conversation, images } = intent;
    const { catalog: available, providers, account } = await this.context(conversation);
    // The original v1 field constrains the single configured non-project model.
    if (!selectable && intent.model && intent.model !== this.current?.title) throw Error("not_configured");
    if (intent.taskModel) {
      if (intent.mode === "steer") throw Error("request_conflict");
      if (!available.items.some(item => item.id === intent.taskModel)) throw Error("not_configured");
    }
    const parent = intent.mode === "steer" && this.ledger.db.query<Task, [string]>(
      "SELECT model,effort,account FROM runs " + targets + " WHERE conversation=? AND state IN " + active,
    ).get(conversation);
    if (parent && (intent.model || intent.effort)) throw Error("request_conflict");
    // A temporary switch must be able to restore the SDK session model.
    const current = available.items.find(m => m.id === available.model);
    if (intent.model && !current) throw Error("not_configured");
    const inherited = parent || undefined;
    const choice = this.select(available, {
      model: (selectable ? intent.model : undefined) ?? inherited?.model ?? undefined,
      effort: intent.effort ?? inherited?.effort ?? undefined,
    });
    const model = available.items.find(m => m.id === choice.model);
    if (images && !model?.vision) throw Error("attachment_unavailable");
    const pinned = inherited ? inherited.account : current?.provider === model?.provider ? account : undefined;
    if (pinned) {
      const actual = providers.find(p => p.id === model?.provider);
      if (!actual?.accounts.some(a => a.id === pinned && a.state === "available")) throw Error("not_configured");
      choice.account = pinned;
    }
    if (!this.options.personal && !this.options.project && !intent.model && !intent.effort) return;
    return choice;
  }
}
