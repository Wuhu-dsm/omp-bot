import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { childEnv, type Options } from "../profile.ts";
import type { Center } from "../model-center.ts";
import type { ToolSnapshot } from "../protocol.ts";
import { type Peer, until } from "./fixture.ts";
import { attach, heldReply, instance, localOnly, stopPrivateService, streamReply, withPrivateProfile } from "./host.ts";
import type { loginGroups } from "../public-values.ts";
import { page as settingsPage } from "./preference-scenario.ts";
import { configureToolApproval, answer, approval, callTools, command, lastResults, nonce, rows, text, type WirePost } from "./tool-scenario.ts";

// Use the distributed host command from ServiceLaunch.child(.main). The test
// drives the public socket from outside the app and never opens an NSWindow.
async function launch(options: Options) {
  const app = realpathSync(process.env.OMP_TEST_APPLICATION!);
  const contents = join(app, "Contents"), sdkRoot = join(contents, "Resources/sdk");
  const env = { ...childEnv({ ...options, sdkRoot }), PATH: "/usr/bin:/bin:/usr/sbin:/sbin" };
  const checkout = resolve(import.meta.dir, "../../..");
  expect(options.p.workspace.startsWith(checkout + "/")).toBe(false);
  expect(sdkRoot).not.toBe(process.env.V5_SDK_ROOT);
  expect(JSON.stringify(env)).not.toContain(process.env.V5_SDK_ROOT!);
  const child = Bun.spawn([
    "/usr/bin/sandbox-exec", "-p", localOnly,
    join(contents, "Helpers/bun"), "--no-env-file", "--no-install", "--config=" + join(sdkRoot, "bunfig.toml"),
    join(contents, "Resources/service/host/main.ts"),
  ], { cwd: options.p.home, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [status, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  expect(status, stderr.slice(-500)).toBe(0);
}

test("M5.1 open the signed OAuth login directory in an empty local profile", () => withPrivateProfile(async options => {
  await launch(options);
  const peer = await attach(options, "a", ["desktop", "providers", "deviceAuthorization", "providerInput", "models"]);
  try {
    const { groups } = await peer.rpc<{ groups: ReturnType<typeof loginGroups.parse> }>("providers.methods");
    const browser = groups.flatMap(group => group.methods).filter(method => method.browser);
    expect(browser).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "kimi-code", kind: "device-code", accounts: [{ id: "local", state: "signedOut" }] }),
      expect.objectContaining({ id: "openai-codex", kind: "oauth-code", accounts: [{ id: "local", state: "signedOut" }] }),
    ]));
    expect(groups.flatMap(group => group.methods)).toContainEqual(expect.objectContaining({
      id: "github-copilot", kind: "custom", interactive: true,
    }));
    expect(await peer.rpc("models.list")).toEqual({ items: [], model: "" });
    await expect(peer.submit("包内空配置")).rejects.toThrow("not_configured");
    expect(existsSync(options.p.internal)).toBe(false);
    const received: { request: string; auth: boolean }[] = [];
    const supplier = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
      received.push({ request: await request.text(), auth: request.headers.has("x-api-key") || request.headers.has("authorization") });
      return streamReply("签名包通过 SDK 使用自定义供应商");
    } });
    try {
      const { revision } = await peer.rpc<{ revision: string }>("providers.custom");
      expect(await peer.rpc("providers.configureCustom", { conversation: "a", revision, change: {
        action: "add", id: "signed-local", baseUrl: supplier.url.origin, apiKey: null, api: "anthropic-messages",
        models: [{ id: "signed-config", name: "签名包配置模型" }],
      } })).toMatchObject({ items: [{ id: "signed-local", hasKey: false }] });
      const catalog = await peer.rpc<{ model: string }>("models.list");
      expect(catalog.model).toBe("signed-local/signed-config");
      await peer.wait((await peer.submit("普通入口读取模型配置")).id);
      expect((await peer.page()).items.at(-1)?.text).toBe("签名包通过 SDK 使用自定义供应商");
      expect(received.filter(row => row.request.includes("普通入口读取模型配置"))).toEqual([
        { request: expect.stringContaining("普通入口读取模型配置"), auth: false },
      ]);
      expect(received.every(row => !row.auth)).toBe(true);
    } finally { supplier.stop(true); }
  } finally { peer.close(); }
}, { desktop: true }));

const provider = "signed-test";
const model = "k3.2-flash";
const selector = `${provider}/${model}`;

type SignedPost = WirePost & { system?: { type: string; text: string }[] };
type SignedFixture = {
  options: Options; peer: Peer; posts: SignedPost[]; restart(): Promise<Peer>;
};

async function signedLoopback(files: Record<string, string>, reply: (index: number) => Response | Promise<Response>,
    exercise: (fixture: SignedFixture) => Promise<void>) {
  await withPrivateProfile(async ({ p, sdkRoot }) => {
    const options: Options = { p, sdkRoot, approvalMs: 15000, idleMs: 90000 };
    const posts: SignedPost[] = [];
    let invalid = false;
    const local = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 45, async fetch(request) {
      if (request.method !== "POST" || new URL(request.url).pathname !== "/v1/messages" ||
          request.headers.has("authorization") || request.headers.has("x-api-key") || request.headers.has("source")) {
        invalid = true;
        return new Response(null, { status: 403 });
      }
      const post = await request.json() as SignedPost;
      if (post.model !== model || posts.length >= 8) {
        invalid = true;
        return new Response(null, { status: 400 });
      }
      posts.push(post);
      return reply(posts.length - 1);
    } });
    let peer: Peer | undefined;
    const connect = () => attach(options, "a", ["desktop", "models", "queue", "tools", "richReply", "editor"]);
    try {
      writeFileSync(join(p.agent, "models.yml"), JSON.stringify({ providers: { [provider]: {
        baseUrl: local.url.origin, api: "anthropic-messages", auth: "none", models: [{
          id: model, name: "Signed loopback", reasoning: false, input: ["text"], contextWindow: 128000,
          maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        }],
      } } }), { mode: 0o600 });
      writeFileSync(join(p.agent, "config.yml"), [
        "modelRoles:", `  default: ${selector}`,
        "composer:", "  predictions: false", "launch:", "  enabled: false", "models:", "  offline: true",
        "  noJudge: true", "  noSpotlight: true", "retry:", "  enabled: false", "",
      ].join("\n"), { mode: 0o600 });
      for (const [name, data] of Object.entries(files)) {
        const path = join(p.workspace, name);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, data, { mode: 0o600 });
      }
      await launch(options);
      peer = await connect();
      await exercise({ options, peer, posts, async restart() {
        peer?.close();
        await stopPrivateService(options);
        await launch(options);
        return peer = await connect();
      } });
      expect(invalid, "credential-free requests through the signed SDK").toBe(false);
    } finally {
      peer?.close();
      local.stop(true);
    }
  });
}

function signedToolRound() {
  const note = nonce(), match = nonce();
  const read = command("read", { path: "note.txt" });
  const grep = command("grep", { path: "search.txt", pattern: "signed_probe" });
  const first = Promise.withResolvers<Response>();
  return {
    files: { "note.txt": note, "search.txt": "signed_probe " + match },
    markers: [note, match],
    response: first.promise,
    async run(peer: Peer, posts: WirePost[], question: string) {
      const initial = await peer.submit(question);
      // Keep the first request open. The SDK only publishes its live inventory during a turn.
      let names: string[];
      try {
        const request = await until(() => posts[0]);
        const { inventory } = await peer.rpc<ToolSnapshot>("tools.list", { conversation: "a" });
        names = request.tools.map(t => t.name);
        expect(inventory?.active).toEqual(names);
        expect(names).toContain(read.name);
        expect(names).toContain(grep.name);
        for (const marker of [note, match]) expect(JSON.stringify(request)).not.toContain(marker);
      } finally { first.resolve(callTools(read, grep)); }
      await peer.wait(initial.id);
      expect(posts).toHaveLength(2);
      expect(posts[1]!.tools.map(t => t.name)).toEqual(names);
      const results = lastResults(posts[1]!);
      expect(results.map(row => row.tool_use_id)).toEqual([read.id, grep.id]);
      expect(results.some(row => row.is_error)).toBe(false);
      expect(text(results[0]!)).toContain(note);
      expect(text(results[1]!)).toContain(match);
      expect(peer.frames.some(f => f.method === "approval.request")).toBe(false);
      return names;
    },
  };
}

test("run the signed application outside the checkout and reopen after a stopped stream", async () => {
  // Check the actual signed outputs. A name absent even as a token cannot
  // be consumed by the service. The IPC journey below verifies behavior.
  const resources = join(process.env.OMP_TEST_APPLICATION!, "Contents/Resources");
  const sdk = readFileSync(join(resources, "sdk/packages/natives/native/sdk.js"));
  const names = new Bun.Transpiler({ loader: "js" }).scan(sdk).exports;
  const modules = new Bun.Glob("**/*.ts").scanSync({ cwd: join(resources, "service"), absolute: true });
  const tokens = new Set(Array.from(modules, path => readFileSync(path, "utf8")).join("\n").match(/[\w$]+/g));
  expect(names.length).toBeGreaterThan(0);
  expect(names.filter(name => !tokens.has(name))).toEqual([]);

  const rule = nonce(), skill = nonce(), privateBody = nonce(), privateMatch = nonce();
  const first = nonce(), prefix = nonce(), stale = nonce(), finish = nonce();
  const probe = signedToolRound();
  const policies = (["deny", "prompt"] as const).map(policy => ({
    policy, call: command("grep", { path: "private.txt", pattern: "signed_probe" }),
  }));
  const held = Promise.withResolvers<void>();
  const files = {
    "AGENTS.md": "Workspace rule " + rule,
    ".omp/skills/atlas/SKILL.md": "---\nname: atlas\ndescription: " + skill + "\n---\n" + privateBody,
    "private.txt": "signed_probe " + privateMatch,
    ...probe.files,
  };
  try {
    await signedLoopback(files, i => {
      if (!i) return probe.response;
      if (i === 1) return streamReply(first);
      if (i === 2) return heldReply(prefix, stale, () => held.promise);
      if (i === 3) return streamReply(finish);
      return i % 2 ? streamReply(nonce()) : callTools(policies[(i - 4) / 2]!.call);
    }, async ({ peer, posts, restart, options }) => {
      const { p } = options;
      const running = async (client: typeof peer) => (await client.rpc<{ running: boolean }>("service.info")).running;
      const initialServer = instance(options).pid;
      expect(await running(peer)).toBe(false);
      expect(existsSync(p.internal)).toBe(false);
      // The bundled SDK is a read-only module namespace. Source-only
      // tests cannot detect accidental assignments into that namespace.
      const reader = await attach(options, undefined, ["desktop", "models", "modelCenter", "preferences"]);
      try {
        const page = await reader.rpc<Center>("models.browse", { conversation: "a", provider });
        const catalog = await reader.rpc<{ model: string }>("models.list", { conversation: "a" });
        expect(catalog.model).toBe(selector);
        expect(page.writable).toBe(false);
        expect(page.items.find(row => row.id === catalog.model)).toMatchObject({
          selector, kind: "chat", provider,
        });
        expect(page.roles.find(row => row.id === "default")?.section).toBe("chat");
        const config = join(p.agent, "config.yml"), original = readFileSync(config, "utf8");
        const route = async (value: string) => {
          writeFileSync(config, original + "steeringTarget: " + value + "\n");
          const settings = await settingsPage(reader, { query: "steeringTarget" });
          expect(settings.items.find(row => row.id === "steeringTarget")).toMatchObject({
            configured: value, effective: value, source: "global",
          });
          return settings.revision;
        };
        try {
          const revision = await route("steer");
          expect(await route("aside")).not.toBe(revision);
        } finally { writeFileSync(config, original); }
        expect(await running(peer)).toBe(false);
        expect(existsSync(p.internal)).toBe(false);
        expect(posts).toHaveLength(0);
      } finally { reader.close(); }
      const prediction = await peer.rpc<{ suffix: string; ticket: string }>("editor.predict", { before: "Thank ", prefix: "yo" });
      expect(prediction.suffix).toBe("u");
      expect(prediction.ticket).toBeTruthy();
      expect(posts).toHaveLength(0);
      const question = nonce();
      const baseline = await probe.run(peer, posts, question);
      const initialRunner = instance(options, "runner").pid;
      expect(await running(peer)).toBe(true);
      expect(JSON.stringify(posts[0]!.system)).toContain(rule);
      expect(JSON.stringify(posts[0]!.system)).toContain(skill);
      expect(JSON.stringify(posts[0])).not.toContain(privateBody);
      const active = await peer.submit(nonce());
      const delta = await peer.event("message.delta", f => f.params?.id === active.id);
      expect(delta.params?.text).toBe(prefix);
      expect((await peer.get(active.id)).state).toBe("running");
      await peer.rpc("runs.cancel", { id: active.id });
      await peer.wait(active.id, "cancelled");
      held.resolve();
      const reopened = await restart();
      expect(instance(options).pid).not.toBe(initialServer);
      expect(await running(reopened)).toBe(false);
      expect((await reopened.get(active.id)).state).toBe("cancelled");
      const history = (await reopened.page()).items.map(i => i.text);
      expect(history).toContain(first);
      expect(history.join("")).not.toContain(stale);
      expect(await running(reopened)).toBe(false);
      expect(existsSync(p.internal)).toBe(false);
      expect(posts).toHaveLength(3);
      const follow = await reopened.submit(nonce());
      await reopened.wait(follow.id);
      expect(instance(options, "runner").pid).not.toBe(initialRunner);
      expect(posts).toHaveLength(4);
      const continuation = JSON.stringify(posts[3]!.messages);
      for (const token of [question, ...probe.markers, first]) expect(continuation).toContain(token);
      expect(continuation).not.toContain(stale);
      expect(JSON.stringify(rows(p))).not.toContain(stale);
      expect(posts[3]!.tools.map(t => t.name)).toEqual(baseline);
      expect((await reopened.page()).items.map(i => i.text)).toContain(finish);

      // An SDK policy can reject a declared tool. Check the refusal on its provider result.
      for (const { policy, call } of policies) {
        configureToolApproval(p, { [call.name]: policy });
        const before = posts.length;
        const run = await reopened.submit(nonce());
        if (policy === "prompt") {
          const card = await approval(reopened, call.id);
          expect(card.params?.id).toBe(run.id);
          expect(posts).toHaveLength(before + 1);
          await answer(reopened, card.id, "deny");
        }
        await reopened.wait(run.id);
        expect(posts).toHaveLength(before + 2);
        for (const request of posts.slice(before)) expect(request.tools.map(t => t.name)).toEqual(baseline);
        const denied = lastResults(posts[before + 1]!);
        expect(denied).toMatchObject([{ tool_use_id: call.id, is_error: true }]);
        expect(text(denied[0]!)).toContain(policy === "deny" ? "blocked by user policy" : "denied by user");
        expect(reopened.frames.filter(f => f.method === "approval.request")).toHaveLength(policy === "prompt" ? 1 : 0);
        expect(JSON.stringify(posts)).not.toContain(privateMatch);
        expect(JSON.stringify(rows(p))).not.toContain(privateMatch);
        expect(JSON.stringify(await reopened.page())).not.toContain(privateMatch);
      }
    });
  } finally {
    held.resolve();
  }
}, 90000);
