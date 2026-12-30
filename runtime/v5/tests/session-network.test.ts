import { expect, test } from "bun:test";

test("scope summary requests to one permitted SDK event", async () => {
  const { isolateProjectNetwork, summaryPermit } = await import("../../omp-adapter/src/project-network.ts");
  const received: string[] = [];
  const sink = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(req) {
      expect(req.headers.has("authorization")).toBeFalse();
      expect(req.headers.has("x-api-key")).toBeFalse();
      received.push(new URL(req.url).pathname);
      return new URL(req.url).pathname === "/redirect" ?
        Response.redirect(new URL("/bad", req.url)) : new Response("ok");
    },
  });
  const source = new URL("source", sink.url).href;
  let enabled = true, stopped = false;
  const route = { source, endpoint: new URL("destination", sink.url).href, model: "local", enabled: () => enabled };
  const restore = isolateProjectNetwork();
  const request = async (parts = {}, url = source) => {
    const post = { model: route.model, messages: [{ role: "user", content: "question" }], stream: true,
      metadata: { user_id: JSON.stringify({ session_id: "one" }) }, ...parts };
    const answer = await globalThis.fetch(url, { method: "POST", body: JSON.stringify(post), redirect: "error",
      headers: { authorization: "isolated-placeholder", "x-api-key": "isolated-placeholder" } });
    return answer.status;
  };
  const context = (branch = false, destination = route) =>
    summaryPermit(destination, branch, () => stopped, "one");
  try {
    expect(await request()).toBe(403);
    const pass = context();
    expect(await pass.run(() => request())).toBe(403);
    pass.receive({ type: "auto_compaction_start", reason: "idle" });
    expect(await pass.run(() => request())).toBe(403);
    pass.receive({ type: "auto_compaction_start", reason: "threshold", action: "handoff" });
    expect(await pass.run(() => request({}, source + "/wrong"))).toBe(403);
    expect(await pass.run(() => request())).toBe(200);
    expect(await pass.run(() => request())).toBe(403);
    pass.receive({ type: "auto_compaction_end" });
    expect(await context(true).run(() => request({ model: "other" }))).toBe(403);
    expect(await context(true).run(() => request({ metadata: { user_id: '{"session_id":"two"}' } }))).toBe(403);
    expect(await context(true).run(() => request({ stream: false }))).toBe(403);
    stopped = true;
    expect(await context(true).run(() => request())).toBe(403);
    stopped = false; enabled = false;
    expect(await context(true).run(() => request())).toBe(403);
    enabled = true;
    const manual = context();
    manual.receive({ type: "manual_compaction_start", mode: "handoff" });
    const waiting = manual.run(async () => { await Bun.sleep(10); return request(); });
    manual.receive({ type: "manual_compaction_end" });
    expect(await waiting).toBe(403);
    const scoped = context();
    scoped.receive({ type: "auto_compaction_start", reason: "overflow", action: "context-full" });
    const closed = context(true); closed.close();
    expect(await Promise.all([scoped.run(() => request()), closed.run(() => request()),
      scoped.run(() => request()), scoped.run(() => request()), scoped.run(() => request())]))
      .toEqual([200, 403, 200, 200, 403]);
    scoped.close();
    scoped.receive({ type: "manual_compaction_start", mode: "soft" });
    expect(await scoped.run(() => request())).toBe(403);
    const limited = context();
    limited.receive({ type: "manual_compaction_start", mode: "soft" });
    expect(await limited.run(() => request({ tools: [{}] }))).toBe(403);
    const redirected = context(true, { ...route, endpoint: new URL("redirect", sink.url).href });
    await expect(redirected.run(() => request())).rejects.toThrow();
    expect(received).toEqual(["/destination", "/destination", "/destination", "/destination", "/redirect"]);
  } finally {
    restore();
    sink.stop(true);
  }
});
