import { InputRefused } from "./submission.ts";
import type { DeliveryTask } from "./delivery.ts";
import type { Agent } from "./session-types.ts";

export type Secret = { type: "secret"; id: string; n: number; ephemeral: true };
export type ProtectedAPI = {
  generateEphemeralSecretId(existing: Set<string>): string;
  typedRichTextRanges(text: string, options: {
    resolveSecret?(): true; resolveModel?(selector: string): { selector: string };
  }): { from: number; to: number; atom: { type: string } }[];
};
export type Grants = { revision: string; entries: { grant: string; value: string }[] };

// Never let a typed string or template silently open the SDK's persistent
// UserSecretStore. Only the explicit ephemeral atoms below carry authority.
export function containsUnbound(api: ProtectedAPI, text: string) {
  return text.includes("@s:") && api.typedRichTextRanges(text, { resolveSecret: () => true })
    .some(part => part.atom.type === "secret");
}

export async function bindProtected(session: Agent, api: ProtectedAPI, task: DeliveryTask,
  authorized: () => boolean): Promise<Map<string, Secret>> {
  const { grants } = task;
  delete task.grants;
  if (!grants || !authorized()) throw new InputRefused();
  const atoms = new Map<string, Secret>(), ids = new Set<string>();
  try {
    // Neither the model nor a tool may resolve the protected value. Retire
    // this session when the run ends, including on abort and failed admission.
    await session.setActiveToolsByName([]);
    if (session.getActiveToolNames().length) throw new InputRefused();
    for (const { grant, value } of grants.entries) {
      if (!authorized() || !task.chips?.some(c => c.reference?.kind === "s" && c.reference.grant === grant))
        throw new InputRefused();
      const id = api.generateEphemeralSecretId(ids);
      ids.add(id);
      const active = await session.registerNamedSecret(id, value, { ephemeral: true }) as
        { id: string; n: number; placeholder: string };
      if (active.id !== id || !Number.isSafeInteger(active.n) || !active.placeholder || active.placeholder.includes(value))
        throw new InputRefused();
      atoms.set(grant, { type: "secret", id, n: active.n, ephemeral: true });
    }
    if (!atoms.size || !authorized() ||
        task.chips?.some(c => c.reference?.kind === "s" && !atoms.has(c.reference.grant ?? "")))
      throw new InputRefused();
    return atoms;
  } catch {
    throw new InputRefused();
  }
}
