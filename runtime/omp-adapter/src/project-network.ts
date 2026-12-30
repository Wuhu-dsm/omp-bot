import { AsyncLocalStorage } from "node:async_hooks";
import { finishRecall, memoryRequest } from "./project-memory.ts";

type Route = {
  source: string;
  endpoint: string;
  enabled(): boolean;
};
type Grant = Route & { model: string; session: string; available: boolean };
const turn = new AsyncLocalStorage<Grant>();
type Auxiliary = Route & { model: string };
type Permit = Auxiliary & {
  remaining: number; event: number; closed: boolean; session: string; soft: boolean; active: boolean;
};
const maintenance = new AsyncLocalStorage<Permit>();

// SDK summaries run through a side stream, outside the ordinary agent fetch.
// A branch summary is explicitly requested. Other grants last only between the
// SDK start/end events and never outlive this task. The soft compactor has
// separate oneshots for prior history, a split prefix and the short summary.
export function summaryPermit(route: Auxiliary | undefined, branch: boolean, cancelled: () => boolean, session: string) {
  const permit: Permit | undefined = route && {
    ...route, session, soft: false, remaining: branch ? 1 : 0, active: branch, event: 0, closed: false,
    enabled: () => route.enabled() && !cancelled(),
  };
  return {
    run<T>(invoke: () => Promise<T>) {
      return permit ? maintenance.run(permit, invoke) : invoke();
    },
    receive(event: { type: string; reason?: string; action?: string; mode?: string }) {
      if (!permit || permit.closed || branch) return;
      if (!permit.active && (event.type === "manual_compaction_start" || event.type === "auto_compaction_start" &&
          (event.reason === "threshold" || event.reason === "overflow"))) {
        permit.soft = event.action === "context-full" || event.mode === "soft";
        permit.remaining = permit.soft ? 3 : 1;
        permit.active = true;
      }
      if (event.type === "auto_compaction_end" || event.type === "manual_compaction_end") {
        permit.active = false;
        permit.remaining = 0;
        permit.event++;
      }
    },
    close() {
      if (permit) { permit.active = false; permit.remaining = 0; permit.closed = true; }
    },
  };
}
const send = globalThis.fetch;

// The SDK's chat judge does not inherit Agent.streamFn options. Its transport
// uses the process fetch. The project worker has no credentials, no other
// domain, and a kernel network rule allowing only this loopback. Reject every
// request outside an explicitly authorized turn, including background tasks.
export function isolateProjectNetwork() {
  const deny = () => new Response(null, { status: 403 });
  const guarded = Object.assign(async (input: Request | URL | string, init?: RequestInit) => {
    const lookup = memoryRequest(input, init, send);
    if (lookup) return lookup;
    const request = maintenance.getStore(), judge = turn.getStore();
    const grant = request?.active ? request : judge;
    if (!grant || ("closed" in grant ? grant.remaining <= 0 : !grant.available)) return deny();
    const req = new Request(input, init);
    if (req.method !== "POST" || req.url !== grant.source) return deny();
    const event = request?.event;
    if ("closed" in grant) grant.remaining--;
    else grant.available = false;
    const body = await req.text();
    try {
      const post = JSON.parse(body);
      if (post.model !== grant.model || !grant.enabled() || req.signal.aborted ||
          JSON.parse(post.metadata?.user_id ?? "{}").session_id !== grant.session) return deny();
      if ("closed" in grant) {
        if (grant.closed || grant.event !== event || post.stream !== true ||
            !Array.isArray(post.messages) || !post.messages.length ||
            grant.soft && (post.tools || post.messages.length !== 1)) return deny();
      } else if (post.tools || post.messages?.length !== 1) return deny();
    } catch { return deny(); }
    return localPost(grant, body, req.signal);
  }, { preconnect() {} });
  globalThis.fetch = guarded as typeof fetch;
  return () => {
    if (globalThis.fetch === guarded) globalThis.fetch = send;
  };
}

export function classify<T>(grant: Omit<Grant, "available">, run: () => Promise<T>) {
  const access = { ...grant, available: true };
  return turn.run(access, async () => {
    try { return await run(); }
    finally { access.available = false; }
  });
}

export function mainRequest() {
  finishRecall();
  const access = turn.getStore();
  if (access) access.available = false;
}

export function localPost(route: Route, body: BodyInit | null, signal: AbortSignal) {
  if (!route.enabled()) throw Error("permission_changed");
  return send(route.endpoint, {
    method: "POST", body, signal, redirect: "error",
    headers: { "Content-Type": "application/json", source: route.source },
  });
}
