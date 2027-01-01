import { randomUUID } from "node:crypto";
import { projectGrant } from "../project.ts";
import { current, sessionPath, externalWriter } from "@omp-bot/omp-adapter/history";
import { usesAgent, type Options } from "../profile.ts";
import { event, notify, type Request } from "../protocol.ts";
import type { Key, Pending } from "../execution.ts";
import type { Ledger } from "./ledger.ts";
import type { Client } from "./review.ts";
import type { Coordinator } from "./coordinator.ts";
import type { Predictions } from "./completion.ts";
import type { ProtectedInputs } from "./protected-input.ts";

type Route = {
  key: Key;
  conversation: string;
  prompt: Pending;
  owner?: Client;
  token?: string;
  visible?: number;
};

// One editor for each conversation. Moving focus or losing the connection
// retires its prompt token before another editor can start the 500 ms wait.
export function sessionAuthority(options: Options, db: Ledger, clients: Set<Client>, initiators: Map<string, Client>,
    coordinator: Coordinator, predictions: Predictions, protectedInputs: ProtectedInputs) {
  const approvals = new Map<string, Route>();

  function route(r: Route) {
    if (r.owner || r.prompt.expires <= Date.now()) return;
    const editor = ownerOf(r.conversation);
    const matches = (c: Client) =>
      (!usesAgent(options) || c.capabilities.includes("tools")) && (editor
        ? c === editor && c.focus === r.conversation
        : !c.desktop && (c.focus === undefined || c.focus === r.conversation));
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
          ...(r.prompt.toolCallId && { toolCallId: r.prompt.toolCallId }),
          ...(r.prompt.session && { session: true }),
        },
      }),
    );
  }
  function clearApproval(id: string) {
    const r = approvals.get(id);
    if (r?.owner) r.owner.send(notify("approval.closed", { id, token: r.token }));
    approvals.delete(id);
  }

  function ownerOf(conversation: string) {
    return [...clients].find((c) => c.editing === conversation);
  }

  function focus(client: Client, conversation: string | null) {
    if (client.focus !== conversation) {
      delete client.review;
      predictions.invalidate(client);
    }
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
      return externalWriter(options.p.sessions, binding);
    } catch {
      throw Error("history_unavailable");
    }
  }

  function clearProtected(client: Client) {
    protectedInputs.release(client, id => {
      if (db.get(id)?.state === "running") coordinator.cancel(id);
    });
  }

  function revoke(client: Client, access: "observe" | "locked") {
    predictions.invalidate(client);
    client.uploads?.clear();
    clearProtected(client);
    const conversation = client.editing;
    delete client.editing;
    client.blocked = conversation;
    focus(client, null);
    client.send(notify("sessions.access", { conversation, access }));
  }

  function edit(client: Client, conversation: string | null, takeover = false) {
    if ((client.editing ?? null) !== conversation) predictions.invalidate(client);
    if (client.editing && client.editing !== conversation) {
      client.uploads?.clear();
      clearProtected(client);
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
      stamp = current(sessionPath(options.p.sessions, b));
    } catch {
      throw Error("history_unavailable");
    }
    if (stamp !== version) throw Error("stale_version");
  };

  async function catalog(client: Client, conversation: string) {
    requireEdit(client, conversation);
    if (!options.project) return { state: "disabled" as const, servers: [] };
    const result = await coordinator.localMcp(conversation, { action: "catalog" });
    requireEdit(client, conversation);
    return projectGrant(options.p).mcp?.servers.length ? result : { state: "disabled" as const, servers: [] };
  }

  async function resources(client: Client, conversation?: string) {
    if (!options.project || !conversation || !client.capabilities.includes("tools") || !projectGrant(options.p).mcp?.servers.length) return;
    const data = await catalog(client, conversation);
    if ("generation" in data && data.state === "ready" && data.generation) return data;
  }

  async function mcp(client: Client, q: Extract<Request, { method: `mcp.${string}` }>) {
    if (!client.desktop || !client.capabilities.includes("tools")) throw Error("capability_required");
    const { conversation } = q.params;
    if (q.method === "mcp.catalog") return catalog(client, conversation);
    requireEdit(client, conversation);
    if (!options.project) throw Error("forbidden");
    const { server, generation } = q.params;
    const response = await coordinator.localMcp(conversation, q.method === "mcp.prompt"
      ? { action: "prompt", server, generation, tokens: q.params.tokens, prompt: q.params.prompt }
      : { action: "reconnect", server, generation });
    requireEdit(client, conversation);
    return response;
  }

  function answer(client: Client, q: Extract<Request, { result: unknown }>) {
    const r = [...approvals.values()].find((x) => x.token === q.id && x.owner === client);
    if (
      !r ||
      r.visible === undefined ||
      (q.result.decision === "session" && !r.prompt.session) ||
      (q.result.decision !== "deny" && performance.now() - r.visible < 500) ||
      r.prompt.expires <= Date.now() ||
      !coordinator.decide(r.key, r.prompt.call, q.result.decision)
    ) {
      if (r && r.prompt.expires <= Date.now()) clearApproval(r.key.id);
      client.send(notify("approval.rejected", { token: q.id }));
    } else clearApproval(r.key.id);
  }

  return {
    edit, requireEdit, focus, answer, clearProtected, validate, resources, mcp,
    pending(key: Key, prompt?: Pending) {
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
    disconnected() {
      for (const id of approvals.keys()) clearApproval(id);
    },
    available() {
      for (const r of approvals.values()) route(r);
    },
    detached(client: Client) {
      for (const [id, initiator] of initiators) if (initiator === client) initiators.delete(id);
      for (const r of approvals.values())
        if (r.owner === client) {
          delete r.owner;
          delete r.token;
          route(r);
        }
    },
  };
}
