import { configurationKey, projectGrant } from "../project.ts";
import type { Options } from "../profile.ts";
import type { PromptChip } from "../protocol.ts";
import type { Client } from "./review.ts";
import type { Ledger } from "./ledger.ts";
import { payload, type Task } from "./delivery.ts";

type Entry = { title: string; grant: string; temporary: boolean } & ({ value: string } | { managed: string });
type Scope = { owner: Client; revision: string; entries: Entry[] };
const denied = "attachment_unavailable";

/** Never serialize a scope. Only its opaque handle can be part of a pending draft. */
export class ProtectedInputs {
  private scopes = new Map<string, Scope>();
  private active = new Map<string, { scope: Scope; editor: Client }>();

  constructor(private options: Options, private ledger: Ledger) {}

  private current(conversation: string, owner?: Client) {
    const scope = this.scopes.get(conversation);
    const { project, p } = this.options;
    const revision = project && projectGrant(p).protectedInput && configurationKey(p, true);
    if (scope && (scope.revision !== revision || scope.owner.editing !== conversation))
      this.scopes.delete(conversation);
    if (!revision) return;
    if (owner && owner.editing === conversation && !this.scopes.has(conversation))
      this.scopes.set(conversation, { owner, revision, entries: [] });
    return this.scopes.get(conversation);
  }

  protect(editor: Client, { conversation, title, value }: { conversation: string; title: string; value: string }) {
    const scope = this.current(conversation, editor);
    if (!scope || scope.owner !== editor) throw Error("unavailable");
    const grant = crypto.randomUUID(), temporary = !title;
    if (temporary) title = "临时-" + grant.slice(0, 8);
    const existing = scope.entries.find(entry => entry.title === title);
    if (existing && "value" in existing && !existing.temporary && existing.value === value) return { title, grant: existing.grant };
    const clean = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
    const label = clean(title), body = clean(value);
    if (label === "providerkey" || (label.length >= 8 && (body.includes(label) || label.includes(body))) ||
        (value.length > 3 && title.includes(value)) || scope.entries.some(e => e.title === title) ||
        scope.entries.length >= 32 || scope.entries.reduce((n, e) => n + ("value" in e ? e.value.length : 0), value.length) > 32768)
      throw Error(denied);
    scope.entries.push({ grant, title, value, temporary });
    return { grant, title };
  }

  delegate(editor: Client, conversation: string, title: string) {
    const scope = this.current(conversation, editor);
    if (!scope || scope.owner !== editor || scope.entries.some(entry => entry.title === title) ||
        scope.entries.length >= 32) throw Error(denied);
    const grant = crypto.randomUUID();
    scope.entries.push({ grant, title, managed: title, temporary: false });
    return { title, grant };
  }

  list(editor: Client, conversation?: string) {
    const enabled = !!this.options.project && projectGrant(this.options.p).protectedInput === true;
    const scope = conversation ? this.current(conversation) : undefined;
    const items = scope?.owner === editor ? scope.entries.filter(e => !e.temporary)
      .map(({ title, grant }) => ({ title, grant })) : [];
    return { enabled, items };
  }

  check(editor: Client, { conversation, chips }: { conversation: string; chips?: PromptChip[] }) {
    if (!chips?.some(chip => chip.reference?.kind === "s" || chip.reference?.grant)) return;
    if (!this.options.project) {
      if (chips.some(chip => chip.reference?.grant)) throw Error(denied);
      return; // Literal, display-only aliases in private chat.
    }
    const parent = this.ledger.asideParent(conversation) ?? conversation;
    const scope = this.current(parent);
    if (!scope || editor.editing !== conversation || (parent === conversation && scope.owner !== editor))
      throw Error(denied);
    const selected = new Set<Entry>();
    for (const { reference: ref } of chips) {
      if (!ref || (ref.kind !== "s" && !ref.grant)) continue;
      const entry = scope.entries.find(e => e.grant === ref.grant && e.title === ref.title);
      if (!entry || ref.kind !== "s" || "managed" in entry &&
          (conversation !== parent || editor !== scope.owner)) throw Error(denied);
      selected.add(entry);
    }
    const grants = [...selected].map(entry => "managed" in entry
      ? { grant: entry.grant, managed: entry.managed } : { grant: entry.grant, value: entry.value });
    return { scope, grants };
  }

  // Revalidate at the last instant, after durable authorization. Losing the
  // editing connection leaves an inert chip, never a lookup by alias.
  issue(task: Task, editor?: Client) {
    if (!editor || !this.scopes.size || task.kind !== "prompt" || !task.input || typeof task.input === "string") return;
    try {
      const result = this.check(editor, { conversation: task.conversation, chips: payload(task).chips });
      if (result) {
        this.active.set(task.id, { scope: result.scope, editor });
        return { revision: result.scope.revision, entries: result.grants };
      }
    } catch { /* A protected prompt missing its binding fails before dispatch. */ }
  }

  ended(id: string, completed: boolean) {
    const item = this.active.get(id);
    if (!item) return;
    this.active.delete(id);
    if (!completed) for (const [name, scope] of this.scopes) if (scope === item.scope) this.scopes.delete(name);
  }

  release(editor: Client, abort: (id: string) => void) {
    for (const [name, scope] of this.scopes) if (scope.owner === editor) this.scopes.delete(name);
    for (const [id, { scope, editor: issuer }] of this.active) if (scope.owner === editor || issuer === editor) {
      this.active.delete(id);
      abort(id);
    }
  }
}
