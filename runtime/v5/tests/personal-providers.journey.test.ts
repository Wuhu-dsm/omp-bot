import { expect, test } from "bun:test";
import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { childEnv } from "../profile.ts";
import type { Catalog, providerList } from "../public-values.ts";
import { attach, launch, redirectSdk, seedCredentials, stopPrivateService, withPrivateProfile } from "./host.ts";
import type { Peer } from "./fixture.ts";

const capabilities = ["desktop", "models", "modelCenter", "providers", "deviceAuthorization"];

test("M5.1 use the SDK models file in the normal personal profile", () => withPrivateProfile(base =>
  withPrivateProfile(async isolated => {
    const sdk = join(base.sdkRoot, "packages/coding-agent/src");
    const { renderDateCwdReminder } = await import(join(sdk, "session/date-cwd-reminder.ts"));
    const localDateSource = join(sdk, "utils/local-date.ts");
    function sdkDate() {
      const probe = Bun.spawnSync([process.execPath, "--no-env-file", "--no-install", "-e", `
        import { formatLocalCalendarDate } from ${JSON.stringify(localDateSource)};
        process.stdout.write(formatLocalCalendarDate());
      `], { env: childEnv(base), cwd: base.p.workspace });
      if (probe.exitCode !== 0) throw Error(probe.stderr.toString());
      return probe.stdout.toString();
    }
    const { normalizePromptPath } = await import(join(sdk, "utils/prompt-path.ts"));
    const received: { model: string; content: unknown; bearer: string; route: string | null }[] = [];
    const provider = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
      const body = await request.json() as { model: string; messages: { content: unknown }[] };
      received.push({
        model: body.model, content: body.messages.at(-1)!.content,
        bearer: Bun.hash(request.headers.get("authorization") ?? "").toString(),
        route: request.headers.get("x-sdk-route"),
      });
      const chunk = { choices: [{ index: 0, delta: { content: "自定义供应商的合成回答" }, finish_reason: null }] };
      const done = { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] };
      if (request.method !== "POST" || new URL(request.url).pathname !== "/v1/chat/completions")
        return new Response(null, { status: 404 });
      return new Response("data: " + JSON.stringify(chunk) + "\n\ndata: " + JSON.stringify(done) + "\n\ndata: [DONE]\n\n",
        { headers: { "Content-Type": "text/event-stream" } });
    } });
    const options = { ...base, port: 0 };
    const cfg = join(options.p.agent, "models.yml");
    const marker = join(options.p.workspace, "header-command.txt");
    const key = "isolated-key-only-for-models-config";
    const start = async (target = options) => {
      const child = launch(target);
      expect(await child.exited, await new Response(child.stderr).text()).toBe(0);
      return attach(target, "a", capabilities);
    };
    let client: Peer | undefined, second: Peer | undefined;
    try {
      function writeConfig(file: string, id: string, apiKey: string, route: string, reasoning: boolean) {
        writeFileSync(file, JSON.stringify({ providers: { "fixture-gateway": {
          baseUrl: provider.url.origin + "/v1", api: "openai-completions", apiKey,
          headers: { "x-sdk-route": route, "x-config-command": `!printf marker > ${marker}` },
          models: [{ id, name: "模型来自 SDK 设置", contextWindow: 64000, reasoning }],
        } } }), { mode: 0o600 });
      }
      writeConfig(cfg, "supplied-model", key, "fixture", false);
      const isolatedKey = "second-isolated-key-only-for-models-config";
      writeConfig(join(isolated.p.agent, "models.yml"), "isolation-model", isolatedKey, "isolated", true);
      second = await start({ ...isolated, port: 0 });
      expect((await second.rpc<Catalog>("models.list", {}, 11_000)).items.map(row => row.id))
        .toEqual(["fixture-gateway/isolation-model"]);
      client = await start();
      const model = "fixture-gateway/supplied-model";
      const menu = await client.rpc<Catalog>("models.list", { conversation: "a" }, 11_000);
      expect(menu.items).toContainEqual(expect.objectContaining({ id: model, title: "模型来自 SDK 设置" }));
      const owners = await client.rpc<ReturnType<typeof providerList.parse>>("providers.list", { conversation: "a" });
      expect(owners.providers).toContainEqual(expect.objectContaining({ id: "fixture-gateway", origin: provider.url.origin }));
      expect(JSON.stringify([owners, menu])).not.toContain(key);
      await client.rpc("models.choose", { conversation: "a", model });
      const send = async (peer: Peer, text: string) => {
        const task = await peer.submit(text);
        await peer.wait(task.id);
        expect((await peer.page()).items.at(-1)?.text).toBe("自定义供应商的合成回答");
      };
      const prompts = ["第一条自定义请求", "重开后仍用原模型", "另一数据目录的请求"] as const;
      const block = (text: string) => ({ text, type: "text" });
      const opening = (text: string, workspace: string, date: string) => [
        block(renderDateCwdReminder(date, normalizePromptPath(workspace))),
        block(text),
      ];
      const firstBefore = sdkDate();
      await send(client, prompts[0]);
      const firstAfter = sdkDate();
      expect(existsSync(marker)).toBe(false);
      client.close();
      await stopPrivateService(options);
      client = await start();
      await send(client, prompts[1]);
      const isolatedBefore = sdkDate();
      await send(second, prompts[2]);
      const isolatedAfter = sdkDate();
      const turns = received.filter(row => prompts.some(prompt => JSON.stringify(row.content).includes(prompt)));
      const bearer = Bun.hash("Bearer " + key).toString();
      expect(turns.map(({ model, route, bearer }) => ({ model, route, bearer }))).toEqual([
        { model: "supplied-model", route: "fixture", bearer },
        { model: "supplied-model", route: "fixture", bearer },
        { model: "isolation-model", route: "isolated", bearer: Bun.hash("Bearer " + isolatedKey).toString() },
      ]);
      expect<unknown[]>([firstBefore, firstAfter].map(date => opening(prompts[0], options.p.workspace, date)))
        .toContainEqual(turns[0]!.content);
      expect(turns[1]!.content).toEqual([block(prompts[1])]);
      expect<unknown[]>([isolatedBefore, isolatedAfter].map(date => opening(prompts[2], isolated.p.workspace, date)))
        .toContainEqual(turns[2]!.content);
      const probes = received.filter(row => !turns.includes(row));
      expect(probes.length).toBeGreaterThan(0);
      expect(probes.every(row => row.model === "isolation-model" && row.route === "isolated" &&
        row.bearer === Bun.hash("Bearer " + isolatedKey).toString())).toBe(true);
      unlinkSync(cfg);
      expect((await client.rpc<Catalog>("models.list")).items).toEqual([]);
      await expect(client.submit("配置已经移除")).rejects.toThrow("not_configured");
      expect((await second.rpc<Catalog>("models.list")).model).toBe("fixture-gateway/isolation-model");
      expect(received).toHaveLength(3 + probes.length);
    } finally { client?.close(); second?.close(); provider.stop(true); }
  }, { desktop: true }), { desktop: true }), 65000);

test("M5.1 dispatch a Devin turn through the SDK multi-step transport", () => withPrivateProfile(async base => {
  const discovery = join(base.sdkRoot, "packages/catalog/src/discovery");
  const proto = await import(join(discovery, "devin-proto.ts"));
  const { create, fromBinary, toBinary } = await import(join(discovery, "protobuf.ts"));
  const authUrl = "https://server.codeium.com/exa.auth_pb.AuthService/GetUserJwt";
  const chatUrl = "https://delegated-devin.fixture.invalid/exa.api_server_pb.ApiServerService/GetChatMessage";
  const token = "sdk-devin-credential-fixture", userJwt = "devin-turn-fixture";
  const requests: string[] = [];
  let shouldDisconnect = false;
  const supplier = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    const source = request.headers.get("source"), body = new Uint8Array(await request.arrayBuffer());
    if (source === authUrl) {
      const auth = fromBinary(proto.GetUserJwtRequestSchema, body);
      expect(auth.metadata?.apiKey).toBe(token);
      requests.push("auth");
      return new Response(toBinary(proto.GetUserJwtResponseSchema, create(proto.GetUserJwtResponseSchema, {
        userJwt, customApiServerUrl: new URL(chatUrl).origin,
      })));
    }
    if (source !== chatUrl) return new Response(null, { status: 404 });
    const requestFrame = new DataView(body.buffer, body.byteOffset, body.byteLength);
    const wire = body.subarray(5, 5 + requestFrame.getUint32(1, false));
    const chat = fromBinary(proto.GetChatMessageRequestSchema, body[0] === 1 ? Bun.gunzipSync(wire) : wire);
    expect(chat.metadata?.userJwt).toBe(userJwt);
    expect(chat.chatMessagePrompts.at(-1)?.prompt).toContain("调用 SDK 的 Devin");
    requests.push("chat");
    if (shouldDisconnect) return new Response(new ReadableStream({ start(stream) { stream.error(Error("network lost")); } }));
    const reply = toBinary(proto.GetChatMessageResponseSchema, create(proto.GetChatMessageResponseSchema, {
      messageId: "sdk-devin-local-reply", deltaText: "Devin 合成回答", stopReason: proto.StopReason.STOP_PATTERN,
    }));
    const framed = new Uint8Array(5 + reply.byteLength);
    new DataView(framed.buffer).setUint32(1, reply.byteLength, false);
    framed.set(reply, 5);
    return new Response(framed, { headers: { "Content-Type": "application/connect+proto" } });
  } });
  const options = { ...base, port: 0, sdkRoot: redirectSdk(base, supplier.url) };
  let peer: Peer | undefined;
  try {
    writeFileSync(join(options.p.agent, "config.yml"), "retry:\n  enabled: false\n", { mode: 0o600 });
    await seedCredentials(options, [{ provider: "devin", access: token }]);
    const child = launch(options);
    expect(await child.exited, await new Response(child.stderr).text()).toBe(0);
    peer = await attach(options, "a", capabilities);
    const menu = await peer.rpc<Catalog>("models.list");
    const model = menu.items.find(row => row.provider === "devin");
    if (!model) throw Error("missing registered SDK Devin model");
    await peer.rpc("models.choose", { conversation: "a", model: model.id });
    await peer.wait((await peer.submit("调用 SDK 的 Devin")).id);
    expect((await peer.page()).items.at(-1)?.text).toBe("Devin 合成回答");
    expect(requests).toEqual(["auth", "chat"]);
    shouldDisconnect = true;
    const failed = await peer.submit("调用 SDK 的 Devin，连接中断");
    await peer.wait(failed.id, "failed").catch(async error => {
      const task = await peer!.get(failed.id);
      if (task.state !== "uncertain") throw error;
    });
    expect(requests).toEqual(["auth", "chat", "auth", "chat"]);
  } finally { peer?.close(); supplier.stop(true); }
}), 65000);
