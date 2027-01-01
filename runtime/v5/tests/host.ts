import { connect } from "node:net";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "bun:test";
import { childEnv, credential, oauthStore, profile, type Options } from "../profile.ts";
import { instance as endpoint } from "../host/endpoint.ts";
import { Peer, run, until, alive, type Lab } from "./fixture.ts";

export const localOnly = "(version 1)(allow default)(deny network-outbound (remote ip \"*:*\"))" +
  "(allow network-outbound (remote ip \"localhost:*\"))";

export type FixtureOptions = Options & { port: number };

export function launch(options: Options | FixtureOptions, env: Record<string, string> = {}) {
  const fixture = "port" in options && options.port ? options : undefined;
  const sdkRoot = fixture ? fixtureSdkRoot(fixture) : options.sdkRoot;
  return Bun.spawn(
    [
      ...(!fixture ? ["/usr/bin/sandbox-exec", "-p", localOnly] : []),
      process.execPath,
      "--no-env-file",
      join(import.meta.dir, "../host/main.ts"),
    ],
    { cwd: options.p.workspace, env: { ...childEnv({ ...options, sdkRoot }), ...env }, stdout: "pipe", stderr: "pipe" },
  );
}

export async function start(options: Options | FixtureOptions) {
  const child = launch(options);
  if ((await child.exited) !== 0) throw Error(await new Response(child.stderr).text());
  return JSON.parse(await new Response(child.stdout).text()) as { epoch: number; version: number };
}

export function instance(options: Options, role = "server") {
  return JSON.parse(readFileSync(join(options.p.bot, role + ".instance"), "utf8")) as {
    pid: number;
    supervisor: number;
    stage: string;
    version: number;
  };
}

export async function attach(options: Options, conversation?: string, capabilities = ["desktop", "tools"]) {
  const s = connect(options.p.api);
  await new Promise<void>((ok, fail) => s.once("connect", ok).once("error", fail));
  const peer = new Peer(s);
  await peer.rpc("hello", { version: 1, token: credential(options.p, "server"), capabilities });
  if (conversation) {
    const grant = await peer.rpc<{ access: string }>("sessions.edit", { conversation });
    if (grant.access !== "edit") throw Error("missing editing authority");
    await peer.rpc("approvals.focus", { conversation });
  }
  return peer;
}

export async function withPrivateProfile<T>(testBody: (opts: FixtureOptions) => Promise<T>, { desktop = false } = {}) {
  const root = mkdtempSync(desktop ? "/Users/Shared/ob-host-" : "/private/tmp/ob-host-");
  const p = profile(desktop ? join(root, "Library", "Application Support", "omp-bot", "default") : root);
  const options = { p, sdkRoot: process.env.V5_SDK_ROOT!, port: 0, approvalMs: 5000, idleMs: 1000 };
  let failed = false;
  try {
    return await testBody(options);
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    try {
      if (existsSync(p.api) && existsSync(join(p.bot, "server.instance"))) await stopPrivateService(options);
      rmSync(root, { recursive: true, force: true });
    } catch (error) {
      if (!failed) throw error;
      console.error("fixture shutdown", error);
    }
  }
}

export async function stopPrivateService(options: Options) {
  const peer = await attach(options);
  try {
    await peer.rpc("service.stop");
  } finally { peer.close(); }
  await until(() => !existsSync(options.p.api) && !existsSync(options.p.internal), 10000, "private service stopped");
}

export async function withModel(body: Parameters<typeof run>[0], setup?: (lab: Lab) => void | Promise<void>) {
  return run(async (lab) => {
    lab.options.idleMs = 1500;
    await setup?.(lab);
    await start(lab.options);
    try {
      await body(lab);
    } catch (error) {
      // service.stop drains accepted work. Do not leave it waiting for
      // a synthetic response the failed test can no longer release.
      lab.model.drain();
      if (!existsSync(lab.p.api)) {
        const orphan = endpoint(lab.p, "runner");
        if (orphan && alive(orphan.pid)) {
          process.kill(orphan.pid, "SIGTERM");
          await until(() => !alive(orphan.pid), 3500, "failed test runner cleanup");
        }
      }
      throw error;
    } finally {
      if (existsSync(lab.p.api)) {
        const peer = await attach(lab.options);
        await peer.rpc("service.stop");
        peer.close();
        await until(() => !existsSync(lab.p.api), 12000, "orderly test shutdown");
      }
    }
  });
}

export function preloadSdk(opts: Options, script: string) {
  const sdkRoot = mkdtempSync(join(opts.p.root, "sdk-"));
  symlinkSync(join(opts.sdkRoot, "packages"), join(sdkRoot, "packages"));
  const preload = join(sdkRoot, "preload.ts");
  const inherited = join(opts.sdkRoot, "preload.ts");
  const inheritedLine = "preload = [" + JSON.stringify(inherited) + "]\n";
  const config = readFileSync(join(opts.sdkRoot, "bunfig.toml"), "utf8");
  const layered = config.startsWith(inheritedLine);
  writeFileSync(preload, (layered ? "await import(" + JSON.stringify(inherited) + ");\n" : "") + script);
  writeFileSync(join(sdkRoot, "bunfig.toml"),
    "preload = [" + JSON.stringify(preload) + "]\n" + (layered ? config.slice(inheritedLine.length) : config));
  return sdkRoot;
}

export const loopbackModelRole = "modelRoles:\n  default: kimi-code/k3.2-flash\n";

export function seedLoopbackModels({ agent }: Options["p"]) {
  const models = join(agent, "models.yml");
  if (!existsSync(models) && !existsSync(join(agent, "models.yaml")) && !existsSync(join(agent, "models.json"))) {
    writeFileSync(models, "providers:\n  kimi-code:\n    auth: none\n  openai:\n    auth: none\n", { mode: 0o600 });
  }
}

const fixtureRoots = new Map<string, string>();

export function fixtureSdkRoot(options: FixtureOptions, local = new URL("http://127.0.0.1:" + options.port)) {
  if (local.protocol !== "http:" || local.hostname !== "127.0.0.1" || !Number(local.port) ||
      local.username || local.password)
    throw Error("SDK transport fixture requires a local HTTP service");
  const key = JSON.stringify([options.p.root, options.sdkRoot, local.origin]);
  const existing = fixtureRoots.get(key);
  if (existing) return existing;
  const sdkRoot = preloadSdk(options, `
    const send = globalThis.fetch;
    const local = ${JSON.stringify(local.origin)};
    const endpoints = new Map([
      ["https://api.kimi.com/coding/v1/messages", "/v1/messages"],
      ["https://api.openai.com/v1/responses", "/v1/responses"],
    ]);
    globalThis.fetch = (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const endpoint = request.method === "POST" && endpoints.get(url.origin + url.pathname);
      if (endpoint) return send(local + endpoint, {
        method: request.method, redirect: "error", body: request.body, signal: request.signal,
        headers: { source: url.origin + url.pathname, "content-type": "application/json" },
      });
      if (url.origin === local && url.pathname.startsWith("/v1/default/banks/")) {
        const headers = new Headers(request.headers);
        headers.delete("authorization");
        headers.delete("x-api-key");
        return send(request, { headers, redirect: "error" });
      }
      return Promise.resolve(new Response(null, { status: 403 }));
    };
  `);
  fixtureRoots.set(key, sdkRoot);
  return sdkRoot;
}

export function redirectSdk(opts: Options, url: URL, reads: readonly string[] = []) {
  return preloadSdk(opts, `
    const send = globalThis.fetch;
    const readEndpoints = new Set(${JSON.stringify(reads)});
    globalThis.fetch = (input, init) => {
      const request = new Request(input, init);
      const expected = request.method === "POST" || request.method === "GET" && readEndpoints.has(request.url);
      const address = new URL(request.url);
      const source = expected ? request.url :
        request.method + " " + address.origin + address.pathname + " [" + request.redirect + "]";
      const headers = { source, auth: Bun.hash(request.headers.get("authorization") ?? "").toString() };
      const encoding = request.headers.get("content-encoding");
      if (encoding) headers["content-encoding"] = encoding;
      return send("${url}", { method: "POST", redirect: request.redirect, body: request.body, headers });
    };
  `);
}

type ReplyParts = string[] | [{ type: "redacted_thinking"; data: string }];
function replyChunks(parts: ReplyParts, model = "k3.2-flash") {
  const message = { id: "msg-1", type: "message", role: "assistant", model, content: [],
    stop_reason: null, usage: { input_tokens: 8, output_tokens: 0 } };
  const content = typeof parts[0] === "object" ? parts[0] : { type: "text", text: "" };
  return [
    { type: "message_start", message },
    { type: "content_block_start", index: 0, content_block: content },
    ...parts.filter((item) => typeof item === "string").map((text) =>
      ({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } })),
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 10 } },
    { type: "message_stop" },
  ].map((row) => "event: " + row.type + "\ndata: " + JSON.stringify(row) + "\n\n");
}

export function modelReply(model: string | undefined, ...parts: ReplyParts) {
  return new Response(replyChunks(parts, model).join(""), { headers: { "content-type": "text/event-stream" } });
}

export function streamReply(...parts: ReplyParts) {
  return modelReply(undefined, ...parts);
}

export function heldReply(first: string, rest: string, displayed: () => Promise<void>) {
  const chunks = replyChunks([first, rest]), bytes = new TextEncoder();
  const body = new ReadableStream({
    async start(sink) {
      // Start the message, open its text block, send only the first delta.
      sink.enqueue(bytes.encode(chunks.slice(0, 3).join("")));
      await displayed();
      sink.enqueue(bytes.encode(chunks.slice(3).join("")));
      sink.close();
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

export function errorReply(type: string, token: string, status?: number) {
  const data = { type: "error", error: { type, message: "Rejected token " + token } };
  return status ? Response.json(data, { status }) :
    new Response("event: error\ndata: " + JSON.stringify(data) + "\n\n", { headers: { "content-type": "text/event-stream" } });
}

export async function seedCredentials(options: Options,
  credentials: ({ provider: string } & ({ access: string } | { key: string }))[], replaceProvider?: string) {
  if (replaceProvider && credentials.some(row => row.provider !== replaceProvider))
    throw Error("SDK fixture credential has a different provider");
  const storage = join(options.sdkRoot, "packages/ai/src/auth/sqlite-credential-store.ts");
  const child = Bun.spawn([process.execPath, "--no-env-file", "--no-install", "-e", `
    import { SqliteAuthCredentialStore } from ${JSON.stringify(storage)};
    const store = await SqliteAuthCredentialStore.open(${JSON.stringify(oauthStore(options.p, true))});
    try {
      const entries = ${JSON.stringify(credentials)};
      const replaceProvider = ${JSON.stringify(replaceProvider)};
      const credential = entry => "key" in entry ? { type: "api_key", key: entry.key, source: "login" } : {
        type: "oauth", access: entry.access, refresh: entry.access, expires: Date.now() + 3600000,
      };
      if (replaceProvider) await store.replaceAuthCredentials(replaceProvider, entries.map(credential));
      else for (const entry of entries) await store.upsertAuthCredential(entry.provider, credential(entry));
    } finally { store.close(); }
  `], { env: childEnv(options), cwd: options.p.home, stderr: "pipe" });
  expect(await child.exited, await new Response(child.stderr).text()).toBe(0);
}
