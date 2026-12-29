import { connect } from "node:net";
import { existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { childEnv, credential, type Options } from "../profile.ts";
import { instance as endpoint } from "../host/endpoint.ts";
import { Peer, run, until, alive, type Lab } from "./fixture.ts";

export function launch(options: Options, args: string[] = [], env: Record<string, string> = {}) {
  const localOnly = "(version 1)(allow default)(deny network-outbound (remote ip \"*:*\"))" +
    "(allow network-outbound (remote ip \"localhost:*\"))";
  const usesKimi = args.includes("--kimi") || args.includes("--kimi-pro");
  return Bun.spawn(
    [
      ...(usesKimi ? ["/usr/bin/sandbox-exec", "-p", localOnly] : []),
      process.execPath,
      "--no-env-file",
      join(import.meta.dir, "../host/main.ts"),
      ...args,
    ],
    { cwd: options.p.workspace, env: { ...childEnv(options), ...env }, stdout: "pipe", stderr: "pipe" },
  );
}

export async function start(options: Options, loopback = false) {
  const child = launch(options, loopback ? ["--loopback"] : []);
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

export async function attach(options: Options, conversation?: string, capabilities = ["desktop"]) {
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

export async function withModel(body: Parameters<typeof run>[0], setup?: (lab: Lab) => void | Promise<void>) {
  return run(async (lab) => {
    lab.options.idleMs = 1500;
    await setup?.(lab);
    await start(lab.options, true);
    try {
      await body(lab);
    } catch (error) {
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
  writeFileSync(preload, script);
  writeFileSync(join(sdkRoot, "bunfig.toml"),
    "preload = [" + JSON.stringify(preload) + "]\n" + readFileSync(join(opts.sdkRoot, "bunfig.toml"), "utf8"));
  return sdkRoot;
}

export function redirectSdk(opts: Options, url: URL, pauseRegistration = true) {
  return preloadSdk(opts, `
    import { promises, writeFileSync, existsSync } from "node:fs";
    const write = promises.writeFile;
    const hold = import.meta.dir + "/registration";
    promises.writeFile = async (path, ...rest) => {
      if (${pauseRegistration} && String(path).endsWith("/secret-placeholder.key")) {
        promises.writeFile = write;
        writeFileSync(hold, "");
        const timeout = AbortSignal.timeout(12000);
        while (existsSync(hold)) {
          timeout.throwIfAborted();
          await Bun.sleep(10);
        }
      }
      return write(path, ...rest);
    };
    const send = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      const request = new Request(input, init);
      const source = request.redirect === "error" && request.method === "POST" ? request.url : "unexpected_request";
      return send("${url}", { method: "POST", body: request.body,
        headers: { source, auth: Bun.hash(request.headers.get("authorization") ?? "").toString() } });
    };
  `);
}

export function streamReply(...parts: string[] | [{ type: "redacted_thinking"; data: string }]) {
  const message = { id: "msg-1", type: "message", role: "assistant", model: "k3.2-flash", content: [],
    stop_reason: null, usage: { input_tokens: 8, output_tokens: 0 } };
  const content = typeof parts[0] === "object" ? parts[0] : { type: "text", text: "" };
  const chunks = [
    { type: "message_start", message },
    { type: "content_block_start", index: 0, content_block: content },
    ...parts.filter((item) => typeof item === "string").map((text) =>
      ({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } })),
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 10 } },
    { type: "message_stop" },
  ].map((row) => "event: " + row.type + "\ndata: " + JSON.stringify(row) + "\n\n");
  return new Response(chunks.join(""), { headers: { "content-type": "text/event-stream" } });
}

export function errorReply(type: string, token: string, status?: number) {
  const data = { type: "error", error: { type, message: "Rejected token " + token } };
  return status ? Response.json(data, { status }) :
    new Response("event: error\ndata: " + JSON.stringify(data) + "\n\n", { headers: { "content-type": "text/event-stream" } });
}
