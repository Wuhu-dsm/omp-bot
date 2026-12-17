import { expect, it } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Settings } from "@oh-my-pi/pi-coding-agent";
import { cfgExtensions } from "@oh-my-pi/pi-coding-agent/extensibility/settings";
import { getOAuthProviders } from "@oh-my-pi/pi-ai/oauth";
import { createDesktopModelRegistry } from "./model-options.ts";
import { providerExtensions, registerProviderExtensions } from "./provider-extensions.ts";
import { openDesktopSession } from "./session-bootstrap.ts";

const modelId = "plugin-chat";
const primary = "desktop-plugin-fixture";
const alternate = "desktop-plugin-alternate";
const prior = "previous provider";
const next = "replacement provider";

async function inWorkerProcess(name: string, run: (root: string) => Promise<void>): Promise<void> {
  const root = process.env.OMP_PROVIDER_TEST_ROOT;
  if (root) return run(root);
  const temporary = await mkdtemp(join(tmpdir(), "omp-provider-"));
  try {
    // 原生扩展、认证和模型缓存跟进程同寿命，必须先退出才能清理 Windows 文件。
    const child = Bun.spawn([process.execPath, "--no-env-file", "test", import.meta.path, "--test-name-pattern", name], {
      cwd: temporary,
      env: { OMP_PROVIDER_TEST_ROOT: temporary, PI_CODING_AGENT_DIR: join(temporary, "agent"),
        HOME: temporary, USERPROFILE: temporary, TEMP: temporary, TMP: temporary, TMPDIR: temporary,
        PI_NO_TITLE: "1", PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
      stdout: "pipe", stderr: "pipe", timeout: 80_000, windowsHide: true,
    });
    const [exitCode, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    if (exitCode !== 0) throw new Error(stderr + stdout);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

async function fixture(root: string) {
  const agentDir = join(root, "agent");
  const cwd = join(root, "workspace");
  const extensions = join(cwd, ".omp", "extensions");
  await Promise.all([mkdir(agentDir, { recursive: true }), mkdir(extensions, { recursive: true })]);
  return { agentDir, cwd, extensions };
}

function plugin(provider: string, name: string, baseUrl: string, login = false): string {
  return `import { createAssistantMessageEventStream } from "@oh-my-pi/pi-ai";
export default pi => {
  if (typeof createAssistantMessageEventStream !== "function") throw new Error("missing SDK runtime export");
  pi.registerProvider(${JSON.stringify(provider)}, {
    baseUrl: ${JSON.stringify(baseUrl)}, api: "openai-completions", authHeader: true,
    ${login ? `oauth: { name: ${JSON.stringify(name)}, login: async () => "local-fixture-credential" },` : 'apiKey: "local-fixture-credential",'}
    models: [{ id: ${JSON.stringify(modelId)}, name: ${JSON.stringify(name)}, input: ["text"], reasoning: false,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 32000, maxTokens: 1000 }],
  });
  pi.registerCommand("provider-fixture-command", { description: "不向桌面开放", handler: async () => {} });
};`;
}

it("原生扫描不执行插件，重名覆盖按发现顺序，失败或撤销不留下注册", () => inWorkerProcess("原生扫描", async root => {
  const { cwd, agentDir, extensions } = await fixture(root);
  const first = join(cwd, "first.ts");
  const second = join(cwd, "second.ts");
  const broken = join(cwd, "broken.ts");
  const ignored = join(extensions, "untrusted.ts");
  const marker = join(root, "executed.txt");
  const notACandidate = join(root, "arbitrary.ts");
  const sideEffect = `await Bun.write(${JSON.stringify(marker)}, "imported"); export default () => {};`;
  await Promise.all([
    Bun.write(first, plugin(primary, prior, "http://127.0.0.1:1/previous/v1", true)),
    Bun.write(second, plugin(primary, next, "http://127.0.0.1:1/replacement/v1", true)),
    Bun.write(broken, 'export default () => { throw new Error("fixture-sensitive-detail"); };'),
    Bun.write(ignored, sideEffect),
    Bun.write(notACandidate, sideEffect),
  ]);
  const settings = await Settings.loadReadOnly({ cwd, agentDir });
  cfgExtensions.override(settings, [first, second, broken, join(cwd, "missing.ts")]);
  const candidates = await providerExtensions(cwd, agentDir, settings);
  const [firstPath, secondPath, brokenPath, ignoredPath, outsidePath] = await Promise.all(
    [first, second, broken, ignored, notACandidate].map(path => realpath(path)));
  expect(candidates).toContain(ignoredPath);
  expect(candidates).not.toContain(outsidePath);
  expect(await Bun.file(marker).exists()).toBe(false);

  const registry = await createDesktopModelRegistry(settings, agentDir, false);
  const register = (paths: string[]) => registerProviderExtensions(registry, settings, cwd, agentDir, paths);
  await expect(register([outsidePath])).rejects.toThrow("不再是当前工作区的候选文件");
  expect(await register([secondPath, firstPath])).toEqual([primary]);
  expect(registry.find(primary, modelId)?.baseUrl).toBe("http://127.0.0.1:1/replacement/v1");
  expect(getOAuthProviders().find(entry => entry.id === primary)?.name).toBe(next);
  expect(await registry.authStorage.oauth.login(primary, { onAuth() {}, onPrompt: async () => "" })).toEqual({ type: "api_key" });
  expect(registry.getAvailableForProviders(new Set([primary])).some(model => model.id === modelId)).toBe(true);
  expect(await Bun.file(marker).exists()).toBe(false);

  await expect(register([firstPath, brokenPath])).rejects.toThrow(/^无法加载已授权的供应商插件，请检查插件或撤销授权$/);
  expect(registry.find(primary, modelId)).toBeUndefined();
  expect(getOAuthProviders().some(entry => entry.id === primary)).toBe(false);
  await register([firstPath]);
  await register([]);
  expect(registry.find(primary, modelId)).toBeUndefined();
  expect(registry.authStorage.credentials.list(primary)).toHaveLength(1);
}), 90_000);

it("授权模型能完成真实请求，撤销后历史可以打开但不替换原模型", () => inWorkerProcess("授权模型", async root => {
  const { cwd, agentDir, extensions } = await fixture(root);
  const requests: Array<{ path: string; authorization: string | null }> = [];
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
    if (request.method !== "POST") return Response.json({ data: [{ id: modelId }] });
    const path = new URL(request.url).pathname;
    requests.push({ path, authorization: request.headers.get("authorization") });
    const chunk = { id: "plugin-request", object: "chat.completion.chunk", created: 1, model: modelId };
    const data = (delta: object, finish_reason: string | null) => `data: ${JSON.stringify({
      ...chunk, choices: [{ index: 0, delta, finish_reason }],
    })}\n\n`;
    return new Response(data({ role: "assistant", content: "本地插件答复" }, null) + data({}, "stop") + "data: [DONE]\n\n", {
      headers: { "Content-Type": "text/event-stream" },
    });
  } });
  try {
    const first = join(extensions, "first.ts");
    const second = join(extensions, "second.ts");
    await Promise.all([
      Bun.write(first, plugin(primary, prior, `${server.url.origin}/previous/v1`)),
      Bun.write(second, plugin(alternate, next, `${server.url.origin}/replacement/v1`)),
    ]);
    const [firstPath, secondPath] = await Promise.all([realpath(first), realpath(second)]);
    const config = { cwd, agentDir, onEvent() {}, onUiRequest: async () => ({ cancelled: true }) };
    await expect(openDesktopSession(config, { provider: primary, modelId, localOnly: true })).rejects.toThrow("请重新选择");
    const initial = await openDesktopSession(config, { provider: primary, modelId, ephemeral: false, localOnly: true, trustedProviders: [firstPath] });
    const sessionPath = initial.sessionManager.getSessionFile()!;
    try {
      expect(initial.session.extensionRunner?.getCommand("provider-fixture-command")).toBeUndefined();
      await initial.session.prompt("运行已授权插件", { runCommands: false, throwOnDrop: true });
      expect(initial.session.messages.at(-1)).toMatchObject({ role: "assistant", content: [{ type: "text", text: "本地插件答复" }] });
    } finally {
      try { await initial.session.dispose(); } finally { initial.modelRegistry.authStorage.close(); }
    }

    const revoked = await openDesktopSession(config, { sessionPath, localOnly: true, trustedProviders: [secondPath] });
    try {
      expect(revoked.unavailableModel).toEqual({ provider: primary, modelId });
      expect(revoked.session.model).toBeUndefined();
      expect(revoked.session.messages.some(message => message.role === "user")).toBe(true);
    } finally {
      try { await revoked.session.dispose(); } finally { revoked.modelRegistry.authStorage.close(); }
    }
    const replacement = await openDesktopSession(config, { sessionPath, provider: alternate, modelId, localOnly: true, trustedProviders: [secondPath] });
    try {
      await replacement.session.prompt("重新选择有效模型", { runCommands: false, throwOnDrop: true });
    } finally {
      try { await replacement.session.dispose(); } finally { replacement.modelRegistry.authStorage.close(); }
    }
    expect(requests).toEqual([
      { path: "/previous/v1/chat/completions", authorization: "Bearer local-fixture-credential" },
      { path: "/replacement/v1/chat/completions", authorization: "Bearer local-fixture-credential" },
    ]);
  } finally {
    await server.stop(true);
  }
}), 90_000);
