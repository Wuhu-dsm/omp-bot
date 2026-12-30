import { AsyncLocalStorage } from "node:async_hooks";
import type { Domain } from "./configuration.ts";

export function projectMemory({ workspace, project, grant, port }: Domain) {
  if (!project || !port || !grant?.memory) return;
  const base = "http://127.0.0.1:" + port;
  const bank = "project-" + new Bun.SHA256().update(workspace).digest("hex").slice(0, 24);
  return { base, bank, url: base + "/v1/default/banks/" + bank + "/memories/recall" };
}

type Access = { url: string; enabled(): boolean; available: boolean; closed: boolean };
const recall = new AsyncLocalStorage<Access>();

// Hindsight owns the prompt, lookup timing and persistence. The project only
// grants transport to its own read endpoint for the current primary turn.
export function recallDuring<T>(url: string | undefined, enabled: () => boolean, invoke: () => Promise<T>) {
  if (!url) return invoke();
  const permit = { url, enabled, available: true, closed: false };
  return recall.run(permit, async () => {
    try { return await invoke(); }
    finally { permit.closed = true; }
  });
}

export function finishRecall() {
  const permit = recall.getStore();
  if (permit) permit.closed = true;
}

export function memoryRequest(input: Request | URL | string, init: RequestInit | undefined, send: typeof fetch) {
  const permit = recall.getStore();
  if (!permit || (input instanceof Request ? input.url : String(input)) !== permit.url) return;
  const req = new Request(input, init);
  const valid = () => !permit.closed && !req.signal.aborted && permit.enabled();
  if (!permit.available || !valid() || req.method !== "POST" || req.headers.has("authorization") ||
      req.headers.has("x-api-key")) return new Response(null, { status: 403 });
  permit.available = false;
  return send(permit.url, {
    method: "POST", body: req.body, signal: req.signal, redirect: "error",
    headers: { "content-type": "application/json" },
  }).then(async response => {
    const body = await response.arrayBuffer();
    if (!valid()) throw Error("permission_changed");
    return new Response(body, { status: response.status, headers: { "content-type": "application/json" } });
  });
}
