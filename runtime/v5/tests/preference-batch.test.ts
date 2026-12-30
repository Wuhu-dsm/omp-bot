import { beforeAll, expect, test } from "bun:test";
import { api, success } from "../protocol.ts";
import { compileDesktop, peer } from "./desktop.ts";

beforeAll(compileDesktop, 240000);

test("M5.3 bind Swift setting drafts to their preview and page sequence", async () => {
  const revision = "1".repeat(64), token = crypto.randomUUID(), late = crypto.randomUUID();
  const edits = [{ key: "temperature", value: 0.7 }, { key: "includeModelInPrompt", value: false }];
  const row = {
    tab: "model", source: "global", consumer: "session", reload: "next", access: "setting", visible: true, stored: false,
  };
  const catalog = [
    { ...row, id: "temperature", kind: "number", effective: 0.2 },
    { ...row, id: "includeModelInPrompt", kind: "boolean", effective: true },
    ...Array.from({ length: 63 }, (_, i) => ({ ...row, id: "setting" + i, kind: "boolean", effective: true })),
  ];
  const preview = catalog.map((record, i) => i > 1 ? record : {
    ...record, source: "runtime", stored: true, effective: edits[i]!.value,
  });
  const observed: { method: string; params: unknown }[] = [];
  async function run(fault = "") {
    observed.length = 0;
    let commits = 0;
    return peer("preferences-pages", (q, send) => {
      const request = api.parse(q);
      if (!("method" in request)) throw Error("missing method");
      observed.push(q);
      const data = (result: unknown) => ({ jsonrpc: "2.0", id: q.id, result });
      if (request.method === "settings.view") {
        const { offset = 0, query, preview: ticket } = request.params;
        const source = ticket ? preview : catalog;
        const result = { revision, writable: true, tabs: ["model"], preview: ticket, restrictions: [],
          total: query ? 1 : catalog.length, next: !query && !offset ? 64 : undefined,
          items: query ? [source[query === "old" ? 1 : 0]] : source.slice(offset, offset + 64) };
        if (fault === "duplicate" && offset) send(data({ ...result, items: [catalog[0]] }));
        else if (fault === "missing" && offset) send(data({ ...result, items: [] }));
        else if (fault === "revision" && offset) send(data({ ...result, revision: "2".repeat(64) }));
        else if (fault === "foreign" && ticket) send(data({ ...result, preview: late }));
        else if (fault === "policy" && offset) send(data({ ...result, restrictions: [{ tool: "read", effective: "deny" }] }));
        else if (query === "old") setTimeout(() => send(data(result)), 120);
        else send(success("settings.view", data(result)));
      } else if (request.method === "settings.stage") {
        const ticket = { revision, edits, token: ++commits === 1 ? token : late, expires: Date.now() + 30000 };
        if (fault === "substituted") send(data({ ...ticket, edits: [...edits].reverse() }));
        else if (fault === "private") send(data({ ...ticket, edits: [{ ...edits[0], secret: "forbidden" }, edits[1]] }));
        else if (commits === 2) setTimeout(() => send(data(ticket)), 125);
        else send(success("settings.stage", data(ticket)));
      } else if (request.method === "settings.finish") {
        send(success("settings.finish", data({ revision, applied: false })));
      } else throw Error("unexpected operation");
    }, undefined, ["preferences"]);
  }
  expect(await run()).toEqual({
    current: 65, pending: false, ignored: true, dropped: true, matches: ["temperature"], original: true,
  });
  const calls = (method: string) => observed.filter(q => q.method === method).map(q => q.params);
  expect(calls("settings.view")).toEqual([
    {}, { revision, offset: 64 }, { revision, query: "old" }, { revision, query: "temperature" },
    { revision, preview: token }, { revision, preview: token, offset: 64 },
  ]);
  expect(calls("settings.stage")).toEqual([{ revision, edits }, { revision, edits }]);
  expect(calls("settings.finish")).toEqual([{ token, confirm: false }, { token: late, confirm: false }]);
  for (const fault of ["duplicate", "missing", "revision", "policy", "foreign", "substituted", "private"]) {
    expect(await run(fault), fault).toEqual({ invalid: true, ready: false, preview: false });
    expect(calls("settings.finish").every(call => (call as { confirm: boolean }).confirm === false)).toBe(true);
  }
  const valid = (params: object) => api.safeParse({ jsonrpc: "2.0", id: 1, method: "settings.stage", params }).success;
  for (const change of [{ ...edits[0], reset: true }, { key: "temperature" }, { ...edits[1], credential: "forbidden" }])
    expect(valid({ revision, edits: [edits[0], change] })).toBe(false);
  for (const params of [{ revision, ...edits[0] }, { revision, edits: [] },
    { revision, edits: Array.from({ length: 65 }, () => edits[0]) }]) expect(valid(params)).toBe(false);
}, 45000);
