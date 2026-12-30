import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import { folder } from "../preference-files.ts";
import { configurationKey } from "../project.ts";
import type { Options } from "../profile.ts";
import type { Request } from "../protocol.ts";
import { inSnapshot, managed, names, stageVault, vaultPath } from "../secret-scope.ts";
import { metadata, type SecretTicket } from "../secret-values.ts";
import { projected } from "./models.ts";
import type { ProtectedInputs } from "./protected-input.ts";
import type { Client } from "./review.ts";

type Query = Extract<Request, { method: "secrets.list" | "secrets.stage" | "secrets.finish" }>;
type Lease = { ticket: SecretTicket; busy?: boolean };

export class NamedSecrets {
  private pending = new WeakMap<Client, Lease>();
  private active = 0;

  constructor(private options: Options, private inputs: ProtectedInputs, private requireOwner: (client: Client, conversation: string) => void) {}

  invalidate(client: Client) { this.pending.delete(client); }

  private verify(client: Client, conversation: string, lease?: Lease) {
    if (!client.desktop || !client.capabilities.includes("namedSecrets")) throw Error("capability_required");
    this.requireOwner(client, conversation);
    // Reject non-project clients before probing any project path, including
    // revision checks on untrusted stage requests.
    if (!this.options.project) throw Error("not_configured");
    if (lease && (this.pending.get(client) !== lease || lease.ticket.expires <= Date.now() ||
        lease.ticket.revision !== configurationKey(this.options.p, true))) throw Error("stale_version");
    const authorized = names(this.options);
    if (lease) {
      const { title, action } = lease.ticket;
      const item = authorized.find(row => row.title === title);
      if (!(action === "delegate" ? item?.delegate && client.capabilities.includes("editor") : item?.manage))
        throw Error("read_only");
    }
    return authorized;
  }

  private async list(client: Client, conversation: string) {
    const authorized = this.verify(client, conversation), revision = configurationKey(this.options.p, true);
    if (this.active >= 2) throw Error("read_busy");
    this.active++;
    try {
      const { items } = await inSnapshot(this.options, true, async scratch =>
        metadata.parse(await projected(this.options, { scratch, secrets: { action: "list" } })));
      this.verify(client, conversation);
      if (revision !== configurationKey(this.options.p, true)) throw Error("stale_version");
      return { revision, items: authorized.map(row => {
        const entry = items.find(item => item.title === row.title);
        if (!entry) throw Error("unavailable");
        return { ...entry, manage: row.manage, delegate: row.delegate && client.capabilities.includes("editor") };
      }) };
    } finally { this.active--; }
  }

  async handle(client: Client, q: Query) {
    if (q.method === "secrets.list") return this.list(client, q.params.conversation);
    if (q.method === "secrets.stage") {
      const { conversation, action, title } = q.params;
      const lease: Lease = { ticket: { ...q.params, token: randomUUID(), expires: Date.now() + 300000 } };
      this.pending.set(client, lease);
      try {
        this.verify(client, conversation, lease);
        const { items } = await this.list(client, conversation);
        this.verify(client, conversation, lease);
        const item = items.find(entry => entry.title === title);
        if (!item || (action === "add" ? !item.available || item.stored : !item.stored)) throw Error("not_found");
        return lease.ticket;
      } catch (error) {
        if (this.pending.get(client) === lease) this.invalidate(client);
        throw error;
      }
    }
    const lease = this.pending.get(client);
    if (!lease || lease.busy || q.params.token !== lease.ticket.token) throw Error("stale_version");
    lease.busy = true;
    const { action, title, conversation, revision } = lease.ticket;
    try {
      this.verify(client, conversation, lease);
      if (!q.params.confirm) return { applied: false, revision };
      if (action === "delegate") {
        const reference = this.inputs.delegate(client, conversation, title);
        return { applied: true, revision, reference };
      }
      await inSnapshot(this.options, action === "add", async scratch => {
        const result = await projected(this.options, { scratch, secrets: { action, title } });
        if (!result || typeof result !== "object" || !("saved" in result) || result.saved !== true)
          throw Error("unavailable");
        const next = stageVault(scratch), file = vaultPath(this.options, managed);
        this.verify(client, conversation, lease);
        if (!folder(dirname(file))) mkdirSync(dirname(file), { mode: 0o700 });
        renameSync(next, file);
      });
      return { applied: true, revision: configurationKey(this.options.p, true) };
    } finally {
      if (this.pending.get(client) === lease) this.invalidate(client);
    }
  }
}
