import { expect, test } from "bun:test";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { childEnv, type Options } from "../profile.ts";
import type { Center } from "../model-center.ts";
import { attach, heldReply, instance, localOnly, streamReply, withPrivateProfile } from "./host.ts";
import type { loginGroups } from "../public-values.ts";
import authorization from "../authorizations.json";
import { page as settingsPage } from "./preference-scenario.ts";
import { projectHost } from "./project-host.ts";
import { callTools, command, lastResults, nonce, rows, text } from "./tool-scenario.ts";

// Use the distributed host command from ServiceLaunch.child(.main). The test
// drives the public socket from outside the app and never opens an NSWindow.
async function launch(options: Options, args = ["--loopback", "--project"]) {
  const app = realpathSync(process.env.OMP_TEST_APPLICATION!);
  const contents = join(app, "Contents"), sdkRoot = join(contents, "Resources/sdk");
  const env = { ...childEnv({ ...options, sdkRoot }), PATH: "/usr/bin:/bin:/usr/sbin:/sbin" };
  const checkout = resolve(import.meta.dir, "../../..");
  expect(options.p.workspace.startsWith(checkout + "/")).toBe(false);
  expect(sdkRoot).not.toBe(process.env.V5_SDK_ROOT);
  expect(JSON.stringify(env)).not.toContain(process.env.V5_SDK_ROOT!);
  const child = Bun.spawn([
    ...(args.length === 0 ? ["/usr/bin/sandbox-exec", "-p", localOnly] : []),
    join(contents, "Helpers/bun"), "--no-env-file", "--no-install", "--config=" + join(sdkRoot, "bunfig.toml"),
    join(contents, "Resources/service/host/main.ts"), ...args,
  ], { cwd: options.p.workspace, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [status, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  expect(status, stderr.slice(-500)).toBe(0);
}

test("M5.1 open the signed OAuth login directory in an empty local profile", () => withPrivateProfile(async base => {
  const options = { ...base, port: 0 };
  await launch(options, []);
  const peer = await attach(options, "a", ["desktop", "providers", "deviceAuthorization", "providerInput", "models"]);
  try {
    const { groups } = await peer.rpc<{ groups: ReturnType<typeof loginGroups.parse> }>("providers.methods");
    const browser = groups.flatMap(group => group.methods).filter(method => method.browser);
    expect(browser).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: authorization.personal.oauth.method, kind: "device-code", accounts: [{ id: "local", state: "signedOut" }] }),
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
      received.push({ request: await request.text(), auth: request.headers.has("x-api-key") });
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

  const rule = nonce(), skill = nonce(), privateBody = nonce(), marker = nonce();
  const first = nonce(), prefix = nonce(), stale = nonce(), finish = nonce();
  const read = command("read", { path: "note.txt" });
  const held = Promise.withResolvers<void>();
  const files = {
    "workspace/AGENTS.md": "Project rule " + rule,
    "workspace/.omp/skills/atlas/SKILL.md": "---\nname: atlas\ndescription: " + skill + "\n---\n" + privateBody,
    "workspace/note.txt": marker,
  };
  try {
    await projectHost({
      launch, files, grant: { tools: ["read"] },
      answer(_, i) {
        if (!i) return callTools(read);
        if (i === 1) return streamReply(first);
        if (i === 2) return heldReply(prefix, stale, () => held.promise);
        return streamReply(finish);
      },
    }, async ({ peer, posts, restart, p, options }) => {
      const running = async (client: typeof peer) => (await client.rpc<{ running: boolean }>("service.info")).running;
      const initialServer = instance(options).pid;
      expect(await running(peer)).toBe(false);
      expect(existsSync(p.internal)).toBe(false);
      // The bundled SDK is a read-only module namespace. Source-only
      // tests cannot detect accidental assignments into that namespace.
      const reader = await attach(options, undefined, ["desktop", "models", "modelCenter", "preferences"]);
      try {
        const page = await reader.rpc<Center>("models.browse", { conversation: "a", provider: "kimi-code" });
        const catalog = await reader.rpc<{ model: string }>("models.list", { conversation: "a" });
        expect(page.writable).toBe(false);
        expect(page.items.find(row => row.id === catalog.model)).toMatchObject({
          selector: "kimi-code/" + catalog.model, kind: "chat", provider: "kimi-code",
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
      const question = nonce(), initial = await peer.submit(question);
      await peer.wait(initial.id);
      const initialRunner = instance(options, "runner").pid;
      expect(await running(peer)).toBe(true);
      expect(posts).toHaveLength(2);
      expect(posts[0]!.tools.map(t => t.name)).toEqual(["read"]);
      expect(JSON.stringify(posts[0]!.system)).toContain(rule);
      expect(JSON.stringify(posts[0]!.system)).toContain(skill);
      expect(JSON.stringify(posts[0])).not.toContain(privateBody);
      expect(JSON.stringify(posts[0])).not.toContain(marker);
      const results = lastResults(posts[1]!);
      expect(results).toHaveLength(1);
      expect(results[0]!.tool_use_id).toBe(read.id);
      expect(results[0]!.is_error).not.toBe(true);
      expect(text(results[0]!)).toContain(marker);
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
      for (const token of [question, marker, first]) expect(continuation).toContain(token);
      expect(continuation).not.toContain(stale);
      expect(JSON.stringify(rows(p))).not.toContain(stale);
      expect((await reopened.page()).items.map(i => i.text)).toContain(finish);
    });
  } finally {
    held.resolve();
  }
}, 90000);
