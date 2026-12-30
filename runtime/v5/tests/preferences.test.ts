import { beforeAll, expect, test } from "bun:test";
import { api, success } from "../protocol.ts";
import { readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withPrivateProfile } from "./host.ts";
import { compileDesktop, desktop, peer, type Query } from "./desktop.ts";

beforeAll(compileDesktop, 240000);

test("M5.3 negotiate sanitized settings across Swift and TypeScript", async () => {
  const revision = "1".repeat(64), committed = "2".repeat(64), expires = Date.now() + 30000;
  const token = crypto.randomUUID(), resetToken = crypto.randomUUID();
  const row = {
    tab: "model", source: "project", consumer: "session", reload: "next", access: "setting",
    visible: true, stored: false,
  };
  const items = [
    { ...row, id: "includeModelInPrompt", kind: "boolean", effective: true },
    { ...row, id: "temperature", kind: "number", effective: 0.7, stored: true },
    { ...row, id: "defaultThinkingLevel", kind: "enum", effective: "high", choices: ["low", "high"] },
    { ...row, id: "other", kind: "string", access: "readonly", consumer: "disabled", reload: "none" },
  ];
  const page = { revision, tabs: ["model"], writable: true, total: items.length, items, restrictions: [{ tool: "read", effective: "deny" }] };
  const replies = [
    page, { token, revision, edits: [{ key: "defaultThinkingLevel", value: "low" }], expires },
    { applied: false, revision }, { token: resetToken, revision, edits: [{ key: "temperature", reset: true }], expires },
    { applied: true, revision: committed },
  ];
  const observed: { method: string; params: unknown }[] = [];
  const response = (id: number, result: unknown) => ({ jsonrpc: "2.0", id, result });
  const handle = (q: Query, send: (frame: object) => boolean) => {
    observed.push(q);
    const request = api.parse(q);
    if (!("method" in request)) throw Error("expected settings request");
    send(success(request.method as "settings.view" | "settings.stage" | "settings.finish",
      response(q.id, replies[observed.length - 1])));
  };
  expect(await peer("preferences", handle)).toEqual({ unavailable: true });
  expect(observed).toEqual([]);
  expect(await peer("preferences", handle, undefined, ["preferences"]))
    .toEqual({ key: "defaultThinkingLevel", cancelled: true, revision: committed });
  expect(observed.map(q => [q.method, q.params])).toEqual([
    ["settings.view", { tab: "model" }],
    ["settings.stage", { revision, edits: [{ key: "defaultThinkingLevel", value: "low" }] }],
    ["settings.finish", { token, confirm: false }],
    ["settings.stage", { revision, edits: [{ key: "temperature", reset: true }] }],
    ["settings.finish", { token: resetToken, confirm: true }],
  ]);
  for (const change of [{ access: "all" }, { effective: 7 }, { token: crypto.randomUUID() }]) {
    const result = { ...page, items: [{ ...items[0]!, ...change }, ...items.slice(1)] };
    expect(() => success("settings.view", response(1, result))).toThrow();
    expect(await peer("preferences", (q, send) => { send(response(q.id, result)); }, undefined, ["preferences"]))
      .toEqual({ invalid: true });
  }
  for (const invalid of [{ key: "../global", value: true }, { key: "live.apiKey", secret: "not public" },
    { key: "temperature", value: { arbitrary: true } }]) {
    const params = { revision, edits: [invalid] };
    expect(api.safeParse({ jsonrpc: "2.0", id: 1, method: "settings.stage", params }).success).toBeFalse();
  }
}, 30000);

test("M5.4 negotiate only alias metadata and opaque grants with Swift", async () => {
  const revision = "3".repeat(64), token = crypto.randomUUID(), grant = crypto.randomUUID(), title = "sample";
  const item = { title, stored: true, available: true, manage: false, delegate: true };
  const ticket = { token, revision, conversation: "a", title, action: "delegate", expires: Date.now() + 30000 };
  const frame = (id: number, result: object) => ({ jsonrpc: "2.0", id, result });
  const calls: Query[] = [];
  const exercise = (mode: string, extra = ["namedSecrets", "editor"]) =>
    peer("named-secrets", (q, send) => {
      const value = mode === "leak" ? { ...item, credential: "unused" } : item;
      const reply = q.method === "secrets.list" ? { revision, items: [value] } :
        q.method === "secrets.stage" ? ticket :
          { revision, applied: true, reference: { title: mode === "other" ? "other" : title, grant } };
      if (!api.safeParse(q).success) throw Error("malformed request");
      calls.push(q);
      const response = frame(q.id, reply);
      send(mode === "leak" ? response : success(q.method as "secrets.list" | "secrets.stage" | "secrets.finish", response));
    }, undefined, extra);
  expect(await exercise("plain", [])).toEqual({ unavailable: true });
  expect(calls).toHaveLength(0);
  expect(await exercise("plain", ["namedSecrets"])).toEqual({ forbidden: true });
  expect(calls.map(c => c.method)).toEqual(["secrets.list"]);
  calls.length = 0;
  expect(await exercise("plain")).toEqual({ title, grant });
  expect(calls.map(c => c.method)).toEqual(["secrets.list", "secrets.stage", "secrets.finish"]);
  expect(calls[1]?.params).toEqual({ title, conversation: "a", action: "delegate", revision });
  expect(calls[2]?.params).toMatchObject({ token });
  expect(await exercise("other")).toEqual({ invalid: true });
  expect(await exercise("leak")).toEqual({ invalid: true });
  expect(() => success("secrets.list", frame(1, { revision, items: [{ ...item, value: "unused" }] }))).toThrow();
  expect(api.safeParse({ jsonrpc: "2.0", id: 1, method: "secrets.stage",
    params: { title, conversation: "a", revision, action: "add", value: "unused" } }).success).toBeFalse();
}, 30000);

test("M5.3 preserve native previews cancellation and input routing across restarts", async () => {
  await withPrivateProfile(async ({ p }) => {
    const result = await desktop<Record<string, unknown>>(p.root, "preferences-local");
    const original = {
      mode: "light", motion: true, transparency: false, scenery: true, lightUsesDark: false, darkUsesDark: false,
      size: 15, font: "system", context: true, memory: true,
      returns: ["send", "pass", "newline", "pass", "pass"], ime: "pass", repeatKey: "pass",
    };
    const changed = {
      mode: "system", motion: false, transparency: true, scenery: true, lightUsesDark: false, darkUsesDark: true,
      size: 19, font: "ioskeleyMono", context: false, memory: false,
      returns: ["newline", "send", "newline", "pass", "pass"], ime: "pass", repeatKey: "pass",
    };
    expect(result.obsolete).toBe(false);
    expect(result.original).toEqual(original);
    expect(result.forcedDark).toEqual({ ...original, mode: "dark", lightUsesDark: true, darkUsesDark: true });
    expect(result.changed).toEqual(changed);
    expect(result).toMatchObject({ preview: true, cancel: true, bounds: [12, 20], stale: true });
    const restored = await desktop<Record<string, unknown>>(p.root, "preferences-reopen");
    expect(restored.saved).toEqual(changed);
    expect(restored.other).toBe("keep");
    expect(restored.partial).toEqual({ ...changed, font: "system", memory: true });
    expect(restored.reset).toEqual({ ...original, scenery: false });
    const plist = join(p.root, "desktop.plist"), sentry = join(p.bot, "untouched");
    writeFileSync(sentry, readFileSync(plist), { mode: 0o600 });
    const before = readFileSync(sentry);
    writeFileSync(plist, "broken");
    expect(await desktop(p.root, "preferences-protected")).toEqual({ blocked: true });
    expect(readFileSync(plist, "utf8")).toBe("broken");
    unlinkSync(plist);
    symlinkSync(sentry, plist);
    expect(await desktop(p.root, "preferences-protected")).toEqual({ blocked: true });
    expect(readFileSync(sentry)).toEqual(before);
  });
}, 30000);

const gestures = {
  quick: { key: "p", id: "alt+p", modifiers: ["alt"] },
  backward: { key: "p", id: "ctrl+shift+p", modifiers: ["ctrl", "shift"] },
};
function shortcutDefaults() {
  const command = (key: string) => ({ id: "super+" + key, key, modifiers: ["super"] });
  const defaults = {
    models: { id: "shift+super+m", key: "m", modifiers: ["shift", "super"] },
    temporary: { id: "ctrl+m", key: "m", modifiers: ["ctrl"] },
    cycle: { id: "ctrl+p", key: "p", modifiers: ["ctrl"] }, settings: command(","),
    usage: { id: "shift+super+u", key: "u", modifiers: ["shift", "super"] }, sidebar: command("b"),
  };
  return { defaults, command };
}

test("M5.3 reject stale shortcut changes and malformed key events", async () => {
  const { defaults, command } = shortcutDefaults();
  const recorded = { ...defaults, models: command("j") };
  const calls: string[] = [];
  const run = (first: object, capabilities = ["preferences"]) =>
    peer("shortcuts-wait", (query, send) => {
      calls.push(query.method);
      const result = { jsonrpc: "2.0", id: query.id, result: { ...gestures, defaults, bindings: first } };
      if (calls.length === 2) setTimeout(() => send({ ...result, result: { ...gestures, defaults, bindings: defaults } }), 100);
      else send(result);
    }, undefined, capabilities);
  expect(await run(recorded, [])).toEqual({ unsupported: true });
  expect(calls).toEqual([]);
  expect(await run(recorded)).toEqual({ busy: true, accepted: false, writes: 0, pending: false, key: "super+j" });
  expect(calls).toEqual(["settings.shortcuts", "settings.shortcuts"]);
  for (const row of [{ ...recorded, models: { ...command("j"), token: "unauthorized" } },
    { ...recorded, models: { ...command("k"), id: "super+j" } }, { ...recorded, usage: undefined }]) {
    calls.length = 0;
    expect(await run(row)).toEqual({ invalid: true });
    expect(calls).toEqual(["settings.shortcuts"]);
    expect(() => success("settings.shortcuts", { jsonrpc: "2.0", id: 1, result: { ...gestures, defaults, bindings: row } })).toThrow();
  }
  for (const bindings of [{ models: "j" }, { settings: "shift+x" }, { unexpected: "ctrl+f" }]) {
    expect(api.safeParse({ jsonrpc: "2.0", id: 1, method: "settings.shortcuts", params: { bindings } }).success).toBeFalse();
  }
}, 30000);

test("M5.3 keep native paste and approval shortcuts scoped while recording", async () => {
  const { defaults, command } = shortcutDefaults();
  const chord = (key: string, modifiers: string[]) => ({ key, modifiers, id: [...modifiers, key].join("+") });
  const paste = [["ctrl"], ["super"], ["ctrl", "super"]].flatMap(keys =>
    [[], ["shift"], ["alt"], ["alt", "shift"]].map(other => chord("v", [...keys, ...other].sort())));
  const events = [command("i"), command("j"), chord("o", ["ctrl"]), chord("q", ["ctrl"]), ...paste];
  const answer = await peer("shortcuts-scope", (request, send) => {
    const query = api.parse(request);
    if (!("method" in query) || query.method !== "settings.shortcuts") throw Error("unexpected call");
    const changes = query.params.bindings;
    const bindings = { ...defaults, ...Object.fromEntries(Object.entries(changes).map(([name, id]) =>
      [name, events.find(event => event.id === id)])) };
    const reply = success(query.method, { jsonrpc: "2.0", id: request.id, result: { ...gestures, defaults, bindings } });
    if (changes.usage === "super+i") setTimeout(() => send(reply), 125);
    else send(reply);
  }, undefined, ["preferences"]);
  expect(paste).toHaveLength(12);
  expect(answer).toEqual({
    paste: paste.map(item => item.id).sort(), writes: 1, before: ["", "", "cycle"],
    approval: ["", "", "cycle"], ordinary: ["models", "usage", "cycle"], scope: "scope", approve: "approve",
  });
}, 15000);
