import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { checkedFile, folder } from "../preference-files.ts";
import { join } from "node:path";
import type { Request } from "../protocol.ts";
import { shortcutMap, settingsProjection, type SettingsProjection, type SettingsTicket } from "../preference-values.ts";
import type { Options } from "../profile.ts";
import { configurationKey, projectGrant } from "../project.ts";
import type { Client } from "./review.ts";
import { projected } from "./models.ts";
import { LocalWorker } from "./completion.ts";

type Params<M extends string> = Extract<Request, { method: M }>["params"];
type Stage = Params<"settings.stage">;
type Pending = { ticket: SettingsTicket; preview?: SettingsProjection; committing?: boolean };

export class Preferences extends LocalWorker {
  private pending = new WeakMap<Client, Pending>();
  private observers = new WeakSet<Client>();
  private cache?: { revision: string; data: Promise<SettingsProjection> };
  private projections = 0;

  constructor(options: Options, private alive: (client: Client) => boolean) {
    super(options, "--preferences-reader", 12000);
  }

  invalidate(client: Client) { this.pending.delete(client); }

  selection(client: Client, observing: boolean) {
    this.invalidate(client);
    if (observing) this.observers.add(client);
    else this.observers.delete(client);
  }

  private revision() {
    const { p, project, oauth } = this.options;
    if (!folder(p.agent)) throw Error("read_only");
    const root = join(p.agent, "desktop");
    if (folder(root) && readdirSync(root).some(name => name !== "config.yml")) throw Error("read_only");
    return configurationKey(p, !!(project || this.options.personal), oauth);
  }

  private writable(client: Client) {
    return this.alive(client) && !this.observers.has(client) && !client.blocked && (!client.focus || client.focus === client.editing) &&
      (!this.options.project || !projectGrant(this.options.p).preferences?.readOnly);
  }

  async shortcuts({ bindings }: Params<"settings.shortcuts">) {
    if (this.projections >= 2) throw Error("read_busy");
    this.projections++;
    try { return shortcutMap.parse(await projected(this.options, { bindings })); }
    finally { this.projections--; }
  }

  private async project(query?: string, edits?: Stage["edits"]) {
    if (this.projections >= 2) throw Error("read_busy");
    this.projections++;
    try {
      if (edits || this.projections > 1) return settingsProjection.parse(await projected(this.options, { query, edits }));
      const bytes = await this.request<unknown>({ query: { query } });
      if (typeof bytes !== "string" || bytes.length > 256 * 1024) throw Error("unavailable");
      return settingsProjection.parse(JSON.parse(bytes));
    } finally { this.projections--; }
  }

  private async load(revision: string, query?: string) {
    if (revision !== this.revision()) throw Error("stale_version");
    const cached = this.cache;
    const data = !query && cached?.revision === revision ? cached.data : this.project(query);
    if (!query) this.cache = { revision, data };
    try {
      const projection = await data;
      if (revision !== this.revision()) throw Error("stale_version");
      return projection;
    } catch (error) {
      if (this.cache?.data === data) this.cache = undefined;
      throw error;
    }
  }

  private async candidate(client: Client, token: string, revision: string, query?: string) {
    const current = this.pending.get(client);
    if (!current?.preview || current.committing || current.ticket.token !== token ||
        current.ticket.revision !== revision) throw Error("stale_version");
    this.recheck(client, current);
    if (!query) return current.preview;
    const result = await this.project(query, current.ticket.edits);
    this.recheck(client, current);
    if (current.committing) throw Error("stale_version");
    return result;
  }

  async view(client: Client, { tab, query, offset = 0, revision, preview }: Params<"settings.view">) {
    if ((offset || preview) && !revision) throw Error("version_required");
    const current = revision ?? this.revision();
    const { tabs, items, restrictions } = preview ? await this.candidate(client, preview, current, query?.trim())
      : await this.load(current, query?.trim());
    if (tab && tab !== "internal" && !tabs.includes(tab)) throw Error("invalid_query");
    const candidates = tab ? items.filter(item => item.tab === tab) : items;
    if (offset && offset >= candidates.length) throw Error("bad_offset");
    return { tabs, revision: current, preview, writable: this.writable(client), restrictions,
      total: candidates.length, items: candidates.slice(offset, offset + 64), next: candidates.length > offset + 64 ? offset + 64 : undefined };
  }

  private validate(base: SettingsProjection, edits: Stage["edits"], preview?: SettingsProjection) {
    const seen = new Set<string>();
    for (const { key, value, reset, tool } of edits) {
      const id = key + ":" + (tool ?? "");
      if (seen.has(id)) throw Error("invalid_query");
      seen.add(id);
      const before = base.items.find(item => item.id === key);
      const row = preview ? preview.items.find(item => item.id === key) : before;
      // Resets remove an existing, visible override. A write must be
      // visible in the final SDK candidate, irrespective of array order.
      if (!before || !row || ((reset || !preview && edits.length === 1) && !before.visible) ||
          (preview && !reset && !row.visible)) throw Error("read_only");
      if (tool) {
        const target = base.restrictions.find(item => item.tool === tool);
        if (!target || key !== "tools.approval" ||
            (reset ? !target.restriction : value !== "prompt" && value !== "deny")) throw Error("read_only");
      } else {
        if (before.access !== "setting" || row.access !== "setting") throw Error("read_only");
        // Preserve the SDK's declared initial number as an explicit override.
        // Removing the local layer may reveal a different project value.
        const initial = row.kind === "number" && row.choices?.includes("default") && value === row.initial;
        if (reset ? !before.stored : typeof value !== (row.kind === "enum" ? "string" : row.kind) ||
            row.choices && !initial && !row.choices.includes(String(value))) throw Error("invalid_query");
      }
    }
  }

  async stage(client: Client, params: Stage) {
    if (!this.writable(client)) throw Error("read_only");
    const state: Pending = { ticket: { ...params, token: randomUUID(), expires: Date.now() + 300000 } };
    this.pending.set(client, state);
    try {
      const base = await this.load(params.revision);
      this.recheck(client, state);
      this.validate(base, params.edits);
      const preview = await this.project(undefined, params.edits);
      this.recheck(client, state);
      this.validate(base, params.edits, preview);
      state.preview = preview;
      return state.ticket;
    } catch (error) {
      if (this.pending.get(client) === state) this.invalidate(client);
      throw error;
    }
  }

  private recheck(client: Client, current: Pending) {
    if (this.pending.get(client) !== current || current.ticket.expires <= Date.now() ||
        current.ticket.revision !== this.revision()) throw Error("stale_version");
    if (!this.writable(client)) throw Error("read_only");
  }

  async finish(client: Client, { token, confirm }: Params<"settings.finish">) {
    const current = this.pending.get(client);
    if (!current?.preview || current.committing || current.ticket.token !== token) throw Error("stale_version");
    current.committing = true;
    try {
      this.recheck(client, current);
      if (confirm) {
        await this.publish({ edits: current.ticket.edits }, () => this.recheck(client, current));
      }
      return { applied: confirm, revision: this.revision() };
    } finally {
      if (this.pending.get(client) === current) this.invalidate(client);
    }
  }

  canConfigure(client: Client) {
    return !!(this.options.project || this.options.personal) && this.writable(client);
  }

  async configure(client: Client, { revision, confirm, change }: Params<"models.configure">, edit: unknown,
    authorize: () => void) {
    const check = () => {
      authorize();
      if (!this.canConfigure(client)) throw Error("read_only");
      if (revision !== this.revision()) throw Error("stale_version");
    };
    check();
    if (confirm) await this.publish({ center: true, change, edit }, check);
    return { applied: confirm, revision: this.revision() };
  }

  private async publish(command: { edits: Stage["edits"] } | { edit: unknown; center: true; change: unknown }, validate: () => void) {
    const { p } = this.options, root = join(p.agent, "desktop"), target = join(root, "config.yml");
    if (!folder(p.temp)) throw Error("read_only");
    const scratch = mkdtempSync(join(p.temp, "prefs-")), staged = join(scratch, "config.yml");
    try {
      // The SDK alone decodes, validates, mutates and serializes its settings.
      // A superseded writer can only touch its own temporary copy.
      if (lstatSync(target, { throwIfNoEntry: false }))
        writeFileSync(staged, checkedFile(target)!, { mode: 0o600, flag: "wx" });
      const result = await projected(this.options, { scratch, ...command });
      if (result && typeof result === "object" && "invalid" in result) throw Error("invalid_query");
      if (!result || typeof result !== "object" || !("saved" in result) || result.saved !== true)
        throw Error("unavailable");
      checkedFile(staged, true);
      // Commit synchronously after the last check so two confirmations for
      // one generation cannot both replace the same file.
      validate();
      if (!folder(root)) mkdirSync(root, { mode: 0o700 });
      renameSync(staged, target);
      this.cache = undefined;
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  }
}
