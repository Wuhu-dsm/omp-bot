import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Catalog } from "../protocol.ts";
import { attach, launch, stopPrivateService, withPrivateProfile } from "./host.ts";
import type { Peer } from "./fixture.ts";

type Directory = {
  revision: string; writable: boolean; apis: string[];
  items: { id: string; models: { id: string; name?: string }[]; hasKey: boolean }[];
};

test("M5.1 configure custom providers and use their SDK models without restarting", () => withPrivateProfile(async base => {
  const responses: { path: string; model: string; digest: string; content: unknown; header: string | null }[] = [];
  const provider = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      const body = await request.json() as { model: string; messages: { content: unknown }[] };
      responses.push({ path, model: body.model, digest: Bun.hash(request.headers.get("authorization") ?? "").toString(),
        content: body.messages.at(-1)?.content, header: request.headers.get("x-preserved") });
      const chunk = { choices: [{ index: 0, delta: { content: "回环确认" }, finish_reason: null }] };
      const done = { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] };
      return new Response("data: " + JSON.stringify(chunk) + "\n\ndata: " + JSON.stringify(done) + "\n\ndata: [DONE]\n\n",
        { headers: { "content-type": "text/event-stream" } });
    },
  });
  const options = { ...base, port: 0 };
  const cfg = join(options.p.agent, "models.yml");
  const api = "openai-completions", id = "custom-loopback";
  const key = "fixture-key-for-sdk-config", rotatedKey = "replacement-key-for-sdk-config";
  const origin = provider.url.origin;
  const capabilities = ["desktop", "models", "modelCenter", "providers"];
  const start = async () => {
    const child = launch(options, []);
    expect(await child.exited, await new Response(child.stderr).text()).toBe(0);
    return attach(options, "a", capabilities);
  };
  let peer: Peer | undefined, observer: Peer | undefined;
  try {
    const existing = [
      "# 原有的供应商注释",
      "providers:",
      "  existing-local:",
      "    api: openai-completions",
      "    auth: none",
      "    baseUrl: " + origin + "/retained/v1",
      "    headers: {x-preserved: keep}",
      "    models: [{id: retained-model, reasoning: false, contextWindow: 64000}]",
      "",
    ].join("\n");
    writeFileSync(cfg, existing, { mode: 0o600 });
    peer = await start();
    const initial = await peer.rpc<Directory>("providers.custom");
    expect(initial.items.map(row => row.id)).toEqual(["existing-local"]);
    expect(initial.apis).toContain(api);
    const first = { action: "add", id, api, baseUrl: origin + "/before/v1", apiKey: key,
      models: [{ id: "gpt-4.1-mini", name: "第一模型" }] };
    const configure = (revision: string, change: object) => peer!.rpc<Directory>("providers.configureCustom",
      { conversation: "a", revision, change });
    observer = await attach(options, undefined, capabilities);
    expect(await observer.rpc("sessions.edit", { conversation: "a" })).toMatchObject({ access: "observe" });
    await expect(observer.rpc("providers.configureCustom", { conversation: "a", revision: initial.revision, change: first }))
      .rejects.toThrow("read_only");
    await expect(configure(initial.revision, { ...first, api: "not-an-sdk-api" })).rejects.toThrow("invalid_query");
    expect(readFileSync(cfg, "utf8")).toBe(existing);
    expect(responses).toEqual([]);

    const created = await configure(initial.revision, first);
    expect(created.items.find(row => row.id === id)).toMatchObject({ hasKey: true, models: first.models });
    expect(JSON.stringify(created)).not.toContain(key);
    await expect(configure(initial.revision, { action: "delete", id })).rejects.toThrow("stale_version");
    async function send(model: string, text: string) {
      expect((await peer!.rpc<Catalog>("models.list", { conversation: "a" })).items.map(row => row.id)).toContain(model);
      await peer!.rpc("models.choose", { conversation: "a", model });
      await peer!.wait((await peer!.submit(text)).id);
      expect((await peer!.page()).items.at(-1)?.text).toBe("回环确认");
    }
    await send("custom-loopback/gpt-4.1-mini", "保存后的第一条");
    const rotated = await configure(created.revision, { ...first, action: "edit", baseUrl: origin + "/rotated/v1", apiKey: rotatedKey });
    expect(JSON.stringify(rotated)).not.toContain(rotatedKey);
    await peer.wait((await peer.submit("同一模型使用新地址")).id);
    const updated = await configure(rotated.revision, { ...first, action: "edit", baseUrl: origin + "/after/v1",
      apiKey: undefined, models: [{ id: "gpt-4o-mini", name: "替换后模型" }] });
    expect(updated.items.find(row => row.id === id)).toMatchObject({ hasKey: true, models: [{ id: "gpt-4o-mini" }] });
    expect((await peer.rpc<Catalog>("models.list")).items.map(row => row.id)).not.toContain("custom-loopback/gpt-4.1-mini");
    await send("custom-loopback/gpt-4o-mini", "编辑后的第一条");

    observer.close();
    peer.close();
    await stopPrivateService(options);
    peer = await start();
    const reopened = await peer.rpc<Directory>("providers.custom");
    expect(reopened.items).toEqual(updated.items);
    await send("custom-loopback/gpt-4o-mini", "重启后继续发送");
    const deleted = await configure(reopened.revision, { action: "delete", id });
    expect(deleted.items.map(row => row.id)).toEqual(["existing-local"]);
    const beforeRejected = responses.length;
    await expect(peer.submit("删除后禁止走旧模型")).rejects.toThrow("not_configured");
    expect(responses).toHaveLength(beforeRejected);
    await send("existing-local/retained-model", "仍可以使用原有供应商");
    const prompts = ["保存后的第一条", "同一模型使用新地址", "编辑后的第一条", "重启后继续发送", "仍可以使用原有供应商"];
    const turns = responses.filter(row => prompts.some(text => JSON.stringify(row.content).includes(text)));
    expect(turns.map(({ path, model, digest, header }) => [path, model, digest, header])).toEqual([
      ["/before/v1/chat/completions", "gpt-4.1-mini", Bun.hash("Bearer " + key).toString(), null],
      ["/rotated/v1/chat/completions", "gpt-4.1-mini", Bun.hash("Bearer " + rotatedKey).toString(), null],
      ["/after/v1/chat/completions", "gpt-4o-mini", Bun.hash("Bearer " + rotatedKey).toString(), null],
      ["/after/v1/chat/completions", "gpt-4o-mini", Bun.hash("Bearer " + rotatedKey).toString(), null],
      ["/retained/v1/chat/completions", "retained-model", Bun.hash("").toString(), "keep"],
    ]);
    expect(turns.map(row => JSON.stringify(row.content))).toEqual(prompts.map(text => expect.stringContaining(text)));
    for (const probe of responses.filter(row => !turns.includes(row))) {
      const before = probe.path.startsWith("/before/");
      const address = before ? "/before" : probe.model === "gpt-4.1-mini" ? "/rotated" : "/after";
      expect(probe.digest).toBe(Bun.hash("Bearer " + (before ? key : rotatedKey)).toString());
      expect(probe.path).toBe(address + "/v1/chat/completions");
    }
    const retained = readFileSync(cfg, "utf8");
    expect(retained).toContain("# 原有的供应商注释");
    expect(retained).not.toContain(key);
    expect(retained).not.toContain(rotatedKey);
  } finally { observer?.close(); peer?.close(); provider.stop(true); }
}, { desktop: true }), 95000);
