import { beforeAll, test, expect } from "bun:test";
import {
  mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  attach, heldReply, instance, launch, localOnly, preloadSdk, redirectSdk, stopPrivateService, streamReply, withPrivateProfile,
} from "./host.ts";
import { photo, upload } from "./photo.ts";
import { childEnv, modelArgs, type Options } from "../profile.ts";
import { settingList, type Catalog } from "../protocol.ts";
import { allowRecovery, projectHost, rateLimit } from "./project-host.ts";
import { recoverFallback } from "./recovery-reason.ts";
import { compileShell } from "./shell.ts";
import { callTools, command, lastResults, nonce, rows, text, type WirePost } from "./tool-scenario.ts";
import { alive, until } from "./fixture.ts";
import { withoutRunner } from "./parity.ts";

beforeAll(compileShell, 360000);

const start = ["--loopback", "--project"];
const capabilities = ["desktop", "models", "queue", "tools"];

test("bind a project to the authorized worktree and its own local commands", async () => {
  const prompts: WirePost[] = [];
  const sentinel = nonce(), banned = nonce(), reply = nonce();
  const call = command("bash", { command: "/bin/pwd" });
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) {
    expect(req.headers.has("authorization") || req.headers.has("x-api-key")).toBe(false);
    const raw = await req.text();
    expect(raw.includes(banned)).toBe(false);
    prompts.push(JSON.parse(raw));
    return prompts.length === 1 ? callTools(call) : streamReply(reply);
  } });
  try {
    await withPrivateProfile(async base => {
      const { p } = base;
      const opts = { ...base, project: true as const, port: server.port!, idleMs: 60000 };
      const twin = join(p.root, "other", "workspace");
      mkdirSync(twin, { recursive: true });
      writeFileSync(join(twin, "AGENTS.md"), banned);
      writeFileSync(join(p.workspace, "AGENTS.md"), sentinel);
      writeFileSync(join(p.root, "kimi.key"), banned + banned, { mode: 0o600 });
      const shortcut = join(p.root, "link");
      symlinkSync(twin, shortcut);
      expect(await launch(opts, start, { V5_WORKSPACE: shortcut }).exited).not.toBe(0);
      expect(await launch(opts, start).exited).toBe(0);
      expect(await launch(opts, start, { V5_WORKSPACE: twin }).exited).not.toBe(0);
      expect(await launch(opts, ["--loopback"]).exited).not.toBe(0);
      const peer = await attach(opts, "a", capabilities);
      try {
        await withoutRunner(p, async () => {
          expect(await peer.rpc("service.info")).toMatchObject({ project: true, workspace: p.workspace, running: false });
          expect(await peer.rpc("models.list")).toMatchObject({ model: "k3.2-flash", effort: "high" });
        });
        const run = await peer.submit(nonce());
        const request = await until(() => peer.frames.find(f => f.method === "approval.request"), 14000, "pwd approval");
        await Bun.sleep(550);
        peer.answer(request.id as string, "once");
        await peer.wait(run.id);
        expect(prompts).toHaveLength(2);
        const result = lastResults(prompts[1]!)[0]!;
        expect(result.tool_use_id).toBe(call.id);
        expect(result.is_error).not.toBe(true);
        expect(text(result).includes(p.workspace)).toBe(true);
        expect(JSON.stringify(prompts[0]).includes(sentinel)).toBe(true);
        const header = rows(p).find(r => r.type === "session") as { cwd?: string };
        expect(realpathSync(header.cwd!)).toBe(p.workspace);
      } finally { peer.close(); }
      await stopPrivateService(opts);
      expect(await launch(opts, start).exited).toBe(0);
      const reopened = await attach(opts, "a", capabilities);
      try {
        await reopened.wait((await reopened.submit(nonce())).id);
        expect(prompts).toHaveLength(3);
        expect(JSON.stringify(prompts[2]!.messages).includes(reply)).toBe(true);
        expect(readFileSync(join(p.bot, "workspace"), "utf8")).toBe(p.workspace);
      } finally { reopened.close(); }
    });
  } finally { server.stop(true); }
}, 60000);

async function registered(options: Options) {
  const file = join(options.sdkRoot, "packages/coding-agent/src/config/all-settings.ts");
  const child = Bun.spawn([
    "/usr/bin/sandbox-exec", "-p", localOnly, process.execPath, "--no-env-file", "--no-install",
    "--config=" + join(options.sdkRoot, "bunfig.toml"), "--eval",
    "const {orderedSettings} = await import(" + JSON.stringify(file) + ");" +
    "await Bun.write(Bun.stdout, JSON.stringify(orderedSettings().map(s => [s.id, JSON.stringify(s.default)])));",
  ], { cwd: options.p.workspace, env: childEnv(options), stdin: "ignore", stdout: "pipe", stderr: "inherit" });
  const raw = await new Response(child.stdout).text();
  expect(await child.exited).toBe(0);
  const keys: [string, string | null][] = JSON.parse(raw);
  expect(keys).toHaveLength(728);
  expect(new Set(keys.map(k => k[0])).size).toBe(keys.length);
  return keys;
}

test("account for every registered setting without disclosing its value", async () => {
  const sentinel = nonce();
  const config = "steeringTarget: aside\nmodelRoles:\n  other: " + sentinel + "\ntui:\n  titlePrefix: " + sentinel + "\n";
  const project = "steeringTarget: steer\nretry:\n  enabled: true\n";
  for (const mode of ["browse", "kimi", "project"]) {
    await withPrivateProfile(async ({ port, p, sdkRoot, approvalMs }) => {
      const options: Options = { p, sdkRoot, approvalMs, idleMs: 60000, ...(mode === "project" ? { port, project: true } :
        mode === "kimi" ? { personal: "kimi-code/k3.2-flash" } : { port: 0 }) };
      if (options.personal) writeFileSync(join(p.root, "kimi.key"), nonce() + nonce(), { mode: 0o600 });
      writeFileSync(join(p.agent, "config.yml"), config, { mode: 0o600 });
      const file = join(p.workspace, ".omp", "config.yml");
      mkdirSync(join(p.workspace, ".omp"), { recursive: true });
      writeFileSync(file, project);
      const keys = await registered(options);
      expect(await launch(options, modelArgs(options)).exited).toBe(0);
      const peer = await attach(options, undefined, capabilities);
      const legacy = await attach(options);
      try {
        await withoutRunner(p, async () => {
          await expect(legacy.rpc("settings.list")).rejects.toThrow("capability_required");
          for (const layer of ["project", "global", "default"]) {
            if (layer === "global") unlinkSync(file);
            if (layer === "default") unlinkSync(join(p.agent, "config.yml"));
            const result = settingList.parse(await peer.rpc("settings.list"));
            expect(JSON.stringify(result).includes(sentinel)).toBe(false);
            expect(result.settings.map(s => [s.id, s.defaultJSON ?? null])).toEqual(keys);
            const origin = !options.project && layer === "project" ? "global" : layer;
            const settings = new Map(result.settings.map(s => [s.id, s]));
            expect(settings.get("steeringTarget")).toMatchObject({ source: origin, consumer: "aside" });
            expect(result.automatic).toBe(origin === "global");
            expect(settings.get("tui.titlePrefix")).toMatchObject({ consumer: "terminal", reason: "terminal-only" });
            expect(settings.get("tools.approvalMode")?.consumer).toBe(mode === "browse" ? "disabled" : "policy");
            expect(settings.get("retry.enabled")?.reason).toBe(mode === "browse" ? "not-authorized" : "host-limit");
            expect(settings.get("disabledProviders")?.consumer).toBe(options.project ? "session" : "disabled");
            expect(settings.get("magicKeywords.enabled")?.consumer).toBe(options.project ? "session" : "disabled");
            for (const { consumer, reload, reason } of settings.values()) {
              const unused = consumer === "terminal" || consumer === "disabled";
              expect(reload).toBe(unused ? "none" : "next");
              expect(!!reason).toBe(unused || consumer === "policy");
            }
          }
        });
      } finally { peer.close(); legacy.close(); }
    });
  }
}, 90000);

test("revalidate selected vision capabilities before admission and dispatch", async () => {
  const flash = "k3.2-flash", text = "gpt-4", conversation = "a";
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const answer = (_: unknown, i: number) => i ? streamReply(nonce()) : heldReply("opening", "done", () => hold);
  await projectHost({ answer, config: "images:\n  noAutoResize: true\n" }, async ({ peer, posts, grant, p }) => {
    const choice = () => peer.rpc<Catalog>("models.list", { conversation });
    const choose = (model: string) => peer.rpc("models.choose", { conversation, model });
    async function picture(model: string) {
      const part = upload(photo(32), conversation, nonce());
      await peer.rpc("attachments.put", part);
      return { part, intent: { conversation, request: part.request, text: nonce(), images: [part.sha256], model } };
    }
    try {
      const list = await choice();
      expect(list.items.find(item => item.id === flash)?.vision).toBe(true);
      expect(list.items.find(item => item.id === text)?.vision).toBe(false);
      await choose(text);
      const rejected = await picture(text);
      await expect(peer.rpc("runs.submit", rejected.intent)).rejects.toThrow("attachment_unavailable");
      await expect(peer.rpc("queue.add", { ...(await picture(text)).intent, mode: "followUp" }))
        .rejects.toThrow("attachment_unavailable");
      grant({ models: ["absent"] });
      expect((await choice()).items).toHaveLength(0);
      const unavailable = await peer.rpc<{ configured: boolean; model?: string; vision?: boolean }>("service.info");
      expect(unavailable.configured).toBe(false);
      expect(unavailable.model).toBeUndefined();
      expect(unavailable.vision).toBeUndefined();
      await expect(peer.rpc("runs.submit", (await picture("absent")).intent)).rejects.toThrow("not_configured");
      expect(posts).toHaveLength(0);
      grant({ models: [flash, text] });
      await choose(flash);
      const { part, intent } = await picture(flash);
      const file = join(p.agent, "config.yml"), config = readFileSync(file, "utf8");
      writeFileSync(file, config + "  blockImages: true\n");
      expect((await choice()).items.find(item => item.id === flash)?.vision).toBe(false);
      expect((await peer.rpc<{ vision?: boolean }>("service.info")).vision).toBe(false);
      await expect(peer.rpc("runs.submit", intent)).rejects.toThrow("attachment_unavailable");
      expect(await peer.rpc("runs.lookup", { request: intent.request })).toBeNull();
      await expect(peer.rpc("queue.add", { ...(await picture(flash)).intent, mode: "followUp" }))
        .rejects.toThrow("attachment_unavailable");
      expect(posts).toHaveLength(0);
      writeFileSync(file, config);
      expect((await choice()).items.find(item => item.id === flash)?.vision).toBe(true);
      await peer.rpc("attachments.put", part);
      const active = await peer.rpc<{ id: string }>("runs.submit", intent);
      await until(() => posts.length === 1, 15000, "authorized picture");
      const block = posts[0]!.messages.at(-1)!.content.find(b => b.type === "image");
      expect(block).toMatchObject({ type: "image", source: { data: part.data, media_type: "image/png" } });
      await expect(choose(text)).rejects.toThrow("busy");
      type Items = { items: { id: string; text: string; images: number; model: string }[] };
      const onlyText = await peer.rpc<Items>("queue.add", { conversation, mode: "followUp", request: nonce(),
        text: "text only", model: text });
      const other = onlyText.items[0]!;
      const addition = await picture(text);
      await expect(peer.rpc("queue.edit", { conversation, id: other.id, request: addition.intent.request,
        images: addition.intent.images, text: "replace" })).rejects.toThrow("attachment_unavailable");
      expect((await peer.rpc<Items>("queue.list", { conversation })).items[0]).toMatchObject({ text: other.text, images: 0 });
      await expect(peer.rpc("queue.advance", { conversation, id: other.id })).rejects.toThrow("request_conflict");
      await peer.rpc("queue.remove", { conversation, id: other.id });
      const next = await picture(flash);
      const queue = await peer.rpc<Items>("queue.add", { ...next.intent, mode: "followUp" });
      const queued = queue.items[0]!;
      expect(queued).toMatchObject({ text: next.intent.text, images: 1, model: flash });
      grant({ models: [text] });
      expect((await choice()).items.map(i => i.id)).toEqual([text]);
      await peer.rpc("attachments.put", next.part);
      expect((await peer.rpc<Items>("queue.add", { ...next.intent, mode: "followUp" })).items).toEqual(queue.items);
      await peer.rpc("attachments.put", next.part);
      await expect(peer.rpc("queue.add", { ...next.intent, mode: "followUp", model: text })).rejects.toThrow("request_conflict");
      release();
      await peer.wait(active.id);
      expect(await peer.wait(queued.id, "failed")).toMatchObject({ reason: "not_configured" });
      expect(posts).toHaveLength(1);
      grant({ models: [flash] });
      const retry = await peer.rpc<{ id: string }>("runs.retry", { conversation, id: queued.id, request: nonce() });
      await peer.wait(retry.id);
      expect(posts).toHaveLength(2);
      expect(JSON.stringify(posts[1]!.messages.at(-1))).toContain(next.part.data);
    } finally { release(); }
  });
}, 60000);

test("rotate private credentials without forwarding them to project traffic", async () => {
  const keys = [nonce() + nonce(), nonce() + nonce()];
  const leaks = (data: string | Buffer) => keys.some(value => data.includes(value));
  const auth: string[] = [], sources: string[] = [];
  let redirected = 0, exposed = false;
  const endpoint = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) {
    const address = new URL(req.url);
    if (address.pathname !== "/") { redirected++; return new Response("", { status: 403 }); }
    const body = await req.text();
    exposed ||= req.headers.has("authorization") || req.headers.has("x-api-key") || leaks(body);
    sources.push(req.headers.get("source")!);
    auth.push(req.headers.get("auth")!);
    if (auth.length === 3) return new Response(null, { status: 307, headers: { location: "/foreign" } });
    return streamReply(nonce());
  } });
  try {
    await withPrivateProfile(async base => {
      const { p } = base, key = join(p.root, "kimi.key");
      const options = { ...base, port: 0, idleMs: 90000, sdkRoot: redirectSdk(base, endpoint.url, false) };
      writeFileSync(key, keys[0]!, { mode: 0o600 });
      writeFileSync(join(p.agent, "config.yml"),
        "retry:\n  enabled: true\n  modelFallback: true\nmodelRoles:\n  default: openai/gpt-4\n");
      expect(await launch(options, ["--personal"]).exited).toBe(0);
      const peer = await attach(options, "a", capabilities);
      try {
        await expect(peer.rpc("models.choose", { conversation: "a", model: "gpt-4" })).rejects.toThrow("not_configured");
        expect(sources).toHaveLength(0);
        await peer.wait((await peer.submit(nonce())).id);
        writeFileSync(key, keys[1]!);
        await peer.wait((await peer.submit(nonce())).id);
        expect(auth).toEqual(keys.map(k => Bun.hash("Bearer " + k).toString()));
        for (const pid of [instance(options).pid, instance(options, "runner").pid]) {
          const child = Bun.spawnSync(["/bin/ps", "eww", "-p", String(pid), "-o", "command="], {
            env: childEnv(options), cwd: p.home, stdout: "pipe", stderr: "ignore",
          });
          expect(child.exitCode).toBe(0);
          expect(child.stdout.includes(p.root)).toBe(true);
          expect(leaks(child.stdout)).toBe(false);
        }
        await peer.wait((await peer.submit(nonce())).id, "uncertain");
        expect(redirected).toBe(0);
        expect(auth).toHaveLength(3);
        expect(auth[2]).toBe(auth[1]);
        expect(sources).toEqual(Array(3).fill("https://api.kimi.com/coding/v1/messages"));
        expect(exposed || leaks(JSON.stringify(peer.frames))).toBe(false);
      } finally { peer.close(); }
      await stopPrivateService(options);
      unlinkSync(key);
      expect(await launch(options, ["--personal"]).exited).toBe(0);
      const cancelled = await attach(options, "b", capabilities);
      try {
        await expect(cancelled.submit(nonce(), "b")).rejects.toThrow("not_configured");
        expect(await cancelled.rpc("service.info")).toMatchObject({ configured: false, running: false });
        expect(await launch(base, start).exited).not.toBe(0);
      } finally { cancelled.close(); }
      await stopPrivateService(options);
      const inspect = (directory: string) => {
        for (const item of readdirSync(directory, { withFileTypes: true })) {
          const path = join(directory, item.name);
          if (item.isDirectory()) inspect(path);
          else if (item.isFile()) expect(leaks(readFileSync(path)), "secret in private fixture").toBe(false);
        }
      };
      inspect(p.root);
      expect(auth).toHaveLength(3);
    });
    await projectHost({ prepare: p => writeFileSync(join(p.root, "kimi.key"), keys[0]!, { mode: 0o600 }) },
      async ({ peer, posts }) => {
        await peer.wait((await peer.submit(nonce())).id);
        expect(leaks(JSON.stringify([posts, peer.frames]))).toBe(false);
        expect(posts).toHaveLength(1);
      });
  } finally { endpoint.stop(true); }
}, 60000);

test("reset the SDK turn budget without granting auxiliary calls", async () => {
  await projectHost({}, async ({ peer, posts, restart }) => {
    const cases = [
      ["+2k", 2000, false], ["+2k!", 2000, true], ["file/+2k!/nested", null, false],
      ["+1!", 1, true], ["ordinary", null, false],
    ] as const;
    let current = peer;
    for (const [i, [token, total, hard]] of cases.entries()) {
      if (i === 2) current = await restart();
      const question = nonce() + " " + token;
      await current.wait((await current.submit(question)).id);
      const page = await current.rpc<{ usage: { budget: unknown } }>("sessions.snapshot", { conversation: "a" });
      expect(page.usage.budget).toEqual({ total, hard, spent: 10 });
      expect(posts).toHaveLength(i + 1);
      const body = posts.at(-1)!;
      expect(body.max_tokens).toBe(131072);
      expect(body.tools.map(t => t.name)).not.toContain("eval");
      expect(JSON.stringify(body.messages.at(-1))).toContain(question);
    }
    const again = await restart();
    expect(await again.rpc("sessions.snapshot", { conversation: "a" }))
      .toMatchObject({ usage: { budget: { total: null, spent: 10, hard: false } } });
    expect(posts).toHaveLength(cases.length);
  });
}, 60000);

test("finish authorized deferred discovery once and release retired sessions", async () => {
  const cancelled = nonce(), original = nonce(), changed = nonce();
  const files = { "workspace/AGENTS.md": original, "workspace/.omp/prompts/mark.md": nonce() };
  await projectHost({ files, before(options) {
    options.sdkRoot = preloadSdk(options, [
      'import { channel } from "node:diagnostics_channel";',
      'import { appendFileSync } from "node:fs";',
      'if (!process.argv.includes("--catalog")) {',
      '  channel("omp-bot.project.session").subscribe(phase => appendFileSync(process.env.TMPDIR + "/phases", phase + "\\n"));',
      '  await Bun.sleep(300);',
      '}',
    ].join("\n"));
  } }, async ({ peer, p, posts, options, restart }) => {
    const file = join(p.temp, "phases");
    const phases = () => readFileSync(file, "utf8").trim().split("\n");
    const count = (name: string) => phases().filter(phase => phase === name).length;
    const catalog = () => peer.rpc<Catalog>("models.list");
    const cold = await withoutRunner(p, catalog);
    const first = await peer.submit(cancelled);
    await until(async () => (await peer.get(first.id)).state === "preparing", 14000, "initial preparation");
    await peer.rpc("runs.cancel", { id: first.id });
    await peer.wait(first.id, "cancelled");
    expect(posts).toHaveLength(0);
    const ask = async () => peer.wait((await peer.submit(nonce())).id);
    await ask();
    const initial = count("ready");
    expect(initial).toBeGreaterThan(0);
    expect(count("catalog")).toBe(initial);
    expect(count("ready") - count("closed")).toBe(1);
    await ask();
    expect(count("ready")).toBe(initial);
    expect(await catalog()).toEqual(cold);
    writeFileSync(join(p.workspace, "AGENTS.md"), changed);
    await ask();
    expect(count("ready")).toBe(initial + 1);
    expect(JSON.stringify(posts[0]!.system)).toContain(original);
    expect(JSON.stringify(posts[2]!.system)).toContain(changed);
    expect(JSON.stringify(posts[2]!.system)).not.toContain(original);
    writeFileSync(join(p.workspace, ".omp/prompts/mark.md"), nonce());
    await ask();
    expect(count("ready")).toBe(initial + 2);
    expect(count("closed")).toBe(initial + 1);
    expect(count("ready") - count("closed")).toBe(1);
    expect(count("catalog")).toBe(count("ready"));
    expect(count("provider")).toBe(count("ready"));
    expect(count("extensions")).toBe(count("ready"));
    expect(await catalog()).toEqual(cold);
    const previous = instance(options, "runner").pid;
    const reopened = await restart();
    await until(() => !alive(previous), 10000, "released worker");
    expect(count("closed")).toBe(count("ready"));
    expect(posts).toHaveLength(4);
    expect(JSON.stringify(posts)).not.toContain(cancelled);
    await withoutRunner(p, async () => {
      expect(await reopened.rpc("models.list")).toEqual(cold);
      expect((await reopened.page()).items).toHaveLength(8);
    });
    expect(instance(options).pid).toBeGreaterThan(0);
    expect(posts).toHaveLength(4);
  });
}, 60000);

test("bound retry and fallback to confirmed outcomes and permitted targets", async () => {
  const primary = "k3.2-flash", spare = "k3.1-pro";
  const question = nonce(), result = nonce();
  const grant = { models: [primary, spare], fallback: { [primary]: [spare] } };
  for (const policy of [undefined, grant]) {
    const release = Promise.withResolvers<void>();
    const first = nonce(), steering = nonce(), request = nonce(), conversation = "a";
    await projectHost({ grant: policy, prepare: allowRecovery, answer: (_, i) => i === 0 ?
      heldReply(first, "done", () => release.promise) : i === 1 ? rateLimit() : streamReply(result) },
    async ({ peer, posts, restart, p }) => {
      try {
        const run = await peer.submit(question);
        await peer.event("message.delta");
        await peer.rpc("queue.add", { conversation, request, text: steering, mode: "steer" });
        const child = await peer.rpc<{ id: string }>("runs.lookup", { request });
        await peer.event("run.changed", f => f.params?.id === child.id && f.params?.reason === "steer_queued");
        release.resolve();
        await peer.wait(run.id, "uncertain");
        await peer.wait(child.id, "uncertain");
        expect(posts.map(post => post.model)).toEqual([primary, primary]);
        expect(JSON.stringify(posts[1]!.messages.at(-1))).toContain(steering);
        expect(JSON.stringify(posts[1]!.messages)).toContain(first);
        expect(rows(p).filter(row => row.message?.role === "user")).toHaveLength(2);
        const reopened = await restart();
        for (const id of [run.id, child.id]) {
          expect((await reopened.get(id)).state).toBe("uncertain");
          await expect(reopened.rpc("runs.retry", { conversation, id, request: nonce() })).rejects.toThrow("unsafe_retry");
        }
        expect(posts).toHaveLength(2);
      } finally { release.resolve(); }
    });
  }
  await recoverFallback(grant);
  await projectHost({ grant, files: { "workspace/.omp/config.yml": "retry:\n  enabled: true\n  modelFallback: true\n" },
    answer: (_, i) => i === 0 ? rateLimit() : streamReply(result) }, async ({ peer, posts }) => {
    const original = await peer.submit(question);
    expect(await peer.wait(original.id, "failed")).toMatchObject({ reason: "provider_rejected" });
    expect(posts.map(p => p.model)).toEqual([primary]);
    const retry = await peer.rpc<{ id: string }>("runs.retry", { id: original.id, conversation: "a", request: nonce() });
    expect(retry.id).not.toBe(original.id);
    await peer.wait(retry.id);
    expect(posts.map(p => p.model)).toEqual([primary, primary]);
    expect(JSON.stringify(posts[1]!.messages.at(-1))).toContain(question);
    expect((await peer.get(original.id)).state).toBe("failed");
  });
  await projectHost({ prepare: allowRecovery, answer: (_, i) => i ? streamReply(result) : rateLimit() },
    async ({ peer, posts, p }) => {
      const run = await peer.submit(question);
      await peer.wait(run.id);
      expect(posts.map(p => p.model)).toEqual([primary, primary]);
      expect(rows(p).filter(row => row.message?.role === "user")).toHaveLength(1);
      expect(rows(p).filter(row => row.data?.id === run.id)).toHaveLength(1);
      const outputs = rows(p).filter(row => row.message?.role === "assistant");
      expect(outputs).toHaveLength(1);
      expect(outputs[0]!.message).toMatchObject({ providerRetries: [{ attempt: 1, status: 429 }] });
    });
  await projectHost({ grant, prepare: allowRecovery, answer: (_, i) => i ? streamReply(result) : rateLimit() },
    async ({ peer, posts, restart, p }) => {
      const run = await peer.submit(question);
      const done = await peer.wait(run.id);
      expect(posts.map(p => p.model)).toEqual([primary, spare]);
      expect(done).toMatchObject({ model: primary, reason: "model_fallback" });
      const answers = rows(p).filter(row => row.message?.role === "assistant");
      expect(answers).toHaveLength(2);
      expect(answers[0]!.message).toMatchObject({ model: primary, stopReason: "error" });
      expect(answers[1]!.message).toMatchObject({ model: spare, stopReason: "stop" });
      expect(answers[0]!.message).not.toHaveProperty("providerRetries");
      expect(rows(p).filter(row => row.message?.role === "user")).toHaveLength(1);
      const after = await restart();
      expect(await after.rpc("sessions.snapshot", { conversation: "a" })).toMatchObject({ usage: { model: spare } });
      await after.wait((await after.submit(nonce())).id);
      expect(posts.map(p => p.model)).toEqual([primary, spare, primary]);
    });
  for (const scope of [{ models: [primary] }, { limits: { [spare]: 0 } },
    { fallback: { [primary]: ["gpt-5.4-mini"] }, models: [primary, "gpt-5.4-mini"] }]) {
    await projectHost({ grant: { ...grant, ...scope }, prepare: allowRecovery, answer: rateLimit },
      async ({ peer, posts }) => {
        await peer.wait((await peer.submit(question)).id, "failed");
        expect(posts.map(p => p.model)).toEqual([primary, primary]);
      });
  }
  for (const when of ["before", "after", "write"]) {
    const partial = nonce(), path = nonce() + ".txt", contents = nonce();
    const call = command("write", { path, content: contents, i: "保存已批准的样例" });
    await projectHost({ grant, prepare: allowRecovery, async answer(_, i) {
      if (when === "write" && !i) return callTools(call);
      const body = streamReply(partial, result);
      const chunks = (await body.text()).split("\n\n");
      return new Response(chunks.slice(0, when === "after" ? 3 : 1).join("\n\n") + "\n\n", { headers: body.headers });
    } }, async ({ peer, posts, p, restart }) => {
      const run = await peer.submit(nonce());
      if (when === "write") {
        const approval = await peer.event("approval.request");
        await Bun.sleep(550);
        peer.answer(approval.id, "once");
      }
      await peer.wait(run.id, "uncertain");
      expect(posts.map(p => p.model)).toEqual(when === "write" ? [primary, primary] : [primary]);
      if (when === "after") expect(JSON.stringify(peer.frames)).toContain(partial);
      const again = await restart();
      expect((await again.get(run.id)).state).toBe("uncertain");
      await expect(again.rpc("runs.retry", { conversation: "a", id: run.id, request: nonce() })).rejects.toThrow("unsafe_retry");
      if (when === "write") {
        expect(readFileSync(join(p.workspace, path), "utf8").trim()).toBe(contents);
        expect(rows(p).filter(row => row.message?.toolCallId === call.id)).toHaveLength(1);
        expect(lastResults(posts[1]!)[0]).toMatchObject({ tool_use_id: call.id, is_error: false });
      }
      expect(posts.length).toBe(when === "write" ? 2 : 1);
    });
  }
}, 120000);
