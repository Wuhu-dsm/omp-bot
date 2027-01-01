import { expect, test } from "bun:test";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { attach } from "./host.ts";
import { compileDesktop, desktop } from "./desktop.ts";
import { withoutRunner } from "./parity.ts";
import { projectHost } from "./project-host.ts";
import { all, finish, page, stage, writer, type Edit } from "./preference-scenario.ts";
import { settingSource } from "./setting-source.ts";
import { nonce } from "./tool-scenario.ts";
import { responseText } from "./project-reply.ts";
import type { Catalog } from "../protocol.ts";

const target = "providers.autoThinkingMaxEffort", mode = "defaultThinkingLevel";
const choose: Edit[] = [
  { key: target, value: "max" }, { key: mode, value: "auto" }, { key: "temperature", value: 0.7 }, { key: "topP", value: 0.9 },
  { key: "steeringTarget", value: "aside" },
];
const config = "temperature: 0.2\ntopP: 0.3\nsteeringTarget: steer\ndefaultThinkingLevel: high\n";

test("M5.3 preview publish and reset one SDK preference batch", async () => {
  await projectHost({ conversation: "", answer: () => responseText(nonce()) },
    async ({ options, p, posts, restart }) => {
      const saved = join(p.agent, "config.yml");
      const original = readFileSync(saved);
      let client = await writer(options);
      try {
        const { revision } = await page(client);
        const inspect = async (enabled: boolean, preview?: string) => {
          const data = await all(client, preview ? { preview, revision } : {});
          const current = (id: string) => data.items.find(row => row.id === id);
          expect(current(mode)).toMatchObject({ stored: enabled, source: enabled ? "global" : "default",
            configured: enabled ? "auto" : "high" });
          expect(current(target)).toMatchObject({ stored: enabled, visible: enabled,
            effective: enabled ? "max" : "xhigh" });
          expect(current("temperature")).toMatchObject({ stored: enabled, effective: enabled ? 0.7 : -1 });
          expect(current("topP")).toMatchObject({ stored: enabled, effective: enabled ? 0.9 : -1 });
          expect(current("steeringTarget")?.effective).toBe(enabled ? "aside" : "steer");
        };
        await withoutRunner(p, async () => {
          const ticket = await stage(client, revision, ...choose);
          expect(ticket).toMatchObject({ revision, edits: choose });
          await inspect(true, ticket.token);
          await inspect(false);
          const [live, preview] = await Promise.all([
            all(client, { query: target }),
            all(client, { query: target, preview: ticket.token, revision }),
          ]);
          expect(live.items.some(row => row.id === target)).toBe(false);
          expect(preview.items.some(row => row.id === target && row.visible)).toBe(true);
          expect(readFileSync(saved)).toEqual(original);
          expect(await finish(client, ticket.token, false)).toEqual({ applied: false, revision });
          await expect(page(client, { revision, preview: ticket.token })).rejects.toThrow("stale_version");
          expect(readFileSync(saved)).toEqual(original);
          const ready = await stage(client, revision, ...[...choose].reverse());
          await inspect(true, ready.token);
          expect(await finish(client, ready.token, true)).toMatchObject({ applied: true });
          await expect(finish(client, ready.token, true)).rejects.toThrow("stale_version");
          expect(statSync(saved).mode & 0o777).toBe(0o600);
          expect(posts).toHaveLength(0);
        });
        const sdk = async (enabled: boolean) => {
          const ref = await settingSource(options);
          expect(ref.panel.find(row => row[1] === target)?.[3]).toBe(enabled);
          expect(ref.sampling).toContainEqual(["topP", enabled ? 0.9 : -1]);
          expect(ref.steering).toBe(enabled ? "aside" : "steer");
        };
        await inspect(true);
        await sdk(true);
        const after = readFileSync(saved);
        client.close();
        await restart();
        client = await writer(options);
        await inspect(true);
        expect(readFileSync(saved)).toEqual(after);
        const list = await client.rpc<Catalog>("models.list", { conversation: "a" });
        const model = list.items.find(row => row.provider === "openai" && row.vision && !row.levels.length)!;
        expect(model).toBeDefined();
        await client.rpc("models.choose", { conversation: "a", model: model.id });
        const send = async (temperature?: number, topP?: number) => {
          const index = posts.length, prompt = nonce();
          await client.wait((await client.submit(prompt)).id);
          expect(posts).toHaveLength(index + 1);
          expect(posts[index]?.temperature).toBe(temperature);
          expect(posts[index]?.top_p).toBe(topP);
          expect(JSON.stringify(posts[index]?.input)).toContain(prompt);
        };
        await send(0.7, 0.9);
        const previous = (await page(client)).revision;
        const resets = choose.map(({ key }) => ({ key, reset: true as const }));
        const reset = await stage(client, previous, ...resets);
        await finish(client, reset.token, true);
        await inspect(false);
        await sdk(false);
        await send();
      } finally { client.close(); }
    });
}, 80000);

test("M5.4 reject mixed privilege batches and stale previews without partial writes", async () => {
  await projectHost({ conversation: "", config },
    async ({ options, p, posts, restart }) => {
      const saved = join(p.agent, "config.yml");
      let owner = await writer(options), rival = await attach(options, "b", ["desktop", "preferences"]);
      const valid: Edit = { key: "temperature", value: 0.5 };
      const first = await page(owner), before = readFileSync(join(p.agent, "config.yml"));
      try {
        const raw = await attach(options, "c", ["desktop", "preferences"]);
        try {
          await expect(raw.rpc("settings.stage", { revision: first.revision, edits: [
            valid, { key: "live.apiKey", value: "unused", credential: nonce() },
          ] })).rejects.toThrow("disconnected");
        } finally { raw.close(); }
        await withoutRunner(p, async () => {
          for (const invalid of [
            { key: "live.apiKey", value: "unused" }, { key: "modelRoles", value: "default" },
            { key: "workspace.additionalDirectories", value: "unsafe" }, { key: "tools.approval", value: "deny" },
            { key: target, value: "max" },
          ]) await expect(stage(owner, first.revision, valid, invalid)).rejects.toThrow("read_only");
          for (const invalid of [valid, { key: "compaction.thresholdPercent", value: 31 }])
            await expect(stage(owner, first.revision, valid, invalid)).rejects.toThrow("invalid_query");
          expect(readFileSync(saved)).toEqual(before);
          expect((await page(owner)).revision).toBe(first.revision);
          const old = await stage(owner, first.revision, valid);
          await expect(page(rival, { revision: first.revision, preview: old.token })).rejects.toThrow("stale_version");
          await expect(page(owner, { preview: old.token })).rejects.toThrow("version_required");
          const next = await stage(owner, first.revision, ...choose);
          await expect(page(owner, { revision: first.revision, preview: old.token })).rejects.toThrow("stale_version");
          await expect(finish(owner, old.token, true)).rejects.toThrow("stale_version");
          await expect(finish(rival, next.token, true)).rejects.toThrow("stale_version");
          writeFileSync(saved, Buffer.concat([before, Buffer.from("\n# changed during preview\n")]));
          await expect(page(owner, { revision: first.revision, preview: next.token })).rejects.toThrow("stale_version");
          await expect(finish(owner, next.token, true)).rejects.toThrow("stale_version");
          writeFileSync(saved, before);
        });
        const revision = (await page(owner)).revision;
        const stale = await stage(owner, revision, valid);
        owner.close();
        rival.close();
        await restart();
        owner = await writer(options);
        rival = await attach(options, "b", ["desktop", "preferences"]);
        await expect(finish(owner, stale.token, true)).rejects.toThrow("stale_version");
        expect(readFileSync(saved)).toEqual(before);
        expect((await page(owner)).revision).toBe(revision);
        const one = await stage(owner, revision, valid);
        const two = await stage(rival, revision, { key: "steeringTarget", value: "aside" });
        const results = await Promise.allSettled([finish(owner, one.token, true), finish(rival, two.token, true)]);
        expect(results.filter(x => x.status === "fulfilled")).toHaveLength(1);
        expect(results.filter(x => x.status === "rejected").map(x => x.reason.message)).toEqual(["stale_version"]);
        const firstWins = results[0]!.status === "fulfilled";
        const after = await all(owner);
        expect(after.items.find(row => row.id === valid.key)?.configured).toBe(firstWins ? 0.5 : 0.2);
        expect(after.items.find(row => row.id === "steeringTarget")?.configured).toBe(firstWins ? "steer" : "aside");
        const prior = readFileSync(saved);
        await expect(stage(owner, after.revision, valid, { key: "cycleOrder", value: "smol" })).rejects.toThrow("read_only");
        expect(readFileSync(saved)).toEqual(prior);
        expect(posts).toHaveLength(0);
      } finally { owner.close(); rival.close(); }
    });
}, 80000);

test("M5.3 drive conditional settings and shortcuts from the Swift client", async () => {
  await compileDesktop();
  await projectHost({ conversation: "", config }, async ({ options, p, posts, restart }) => {
    const saved = join(p.agent, "config.yml"), source = readFileSync(saved);
    await withoutRunner(p, async () => {
      expect(await desktop(p.root, "preferences-batch")).toEqual({
        count: 728, prior: false, visible: true, cancelled: true, conflicts: ["cycle"],
        picker: false, reverse: true, released: true,
      });
      expect(readFileSync(saved)).toEqual(source);
      expect(await desktop(p.root, "preferences-apply")).toEqual({
        prior: false, visible: true, changed: true, actual: true, clean: true,
      });
      const reference = await settingSource(options);
      expect(reference.panel.find(row => row[1] === target)?.[3]).toBe(true);
      expect(statSync(saved).mode & 0o777).toBe(0o600);
    });
    await restart();
    await withoutRunner(p, async () => {
      expect(await desktop(p.root, "preferences-undo")).toEqual({
        prior: true, visible: false, changed: true, actual: true, clean: true,
      });
      expect((await settingSource(options)).panel.find(row => row[1] === target)?.[3]).toBe(false);
      expect((await settingSource(options)).sampling).toContainEqual(["temperature", -1]);
      expect(posts).toHaveLength(0);
    });
  });
}, 160000);

test("M5.3 match Chinese setting descriptions to the locked SDK catalogue", async () => {
  await compileDesktop();
  await projectHost({ conversation: "", config }, async ({ options, p, posts }) => {
    const client = await writer(options);
    const original = readFileSync(join(p.agent, "config.yml"));
    try {
      await withoutRunner(p, async () => {
        const reference = await settingSource(options), current = await all(client);
        const view = await desktop<{
          rows: [string, string, string, boolean, string, string, string, string, string, string, unknown][];
          declared: number; editable: string[]; ranked: string[]; resettable: string[]; restored: string[];
        }>(p.root, "preferences-language");
        expect(view).toMatchObject({
          writable: true, declared: 510, internal: [], shown: [target], hidden: [],
          fromDetail: ["temperature"],
        });
        expect(view.rows.map(row => row.slice(0, 4))).toEqual(reference.panel.map(row => row.slice(0, 4)));
        const rows = current.items.filter(item => item.tab !== "internal");
        expect(view.rows.map(row => row.slice(8)))
          .toEqual(rows.map(item => [item.access, item.source, item.effective ?? null]));
        expect(view.editable).toEqual(rows.filter(item => item.visible && item.access === "setting").map(item => item.id));
        expect(view.editable).not.toContain("tools.approval");
        expect(view.resettable).toEqual(rows.filter(item => item.visible && item.access === "setting" && item.stored).map(item => item.id));
        expect(view.restored).toContain(mode);
        expect(view.rows.find(row => row[1] === "tools.approval")?.[7]).toContain("不能扩大");
        expect(view.rows.find(row => row[1] === "steeringTarget")?.[6]).toBe("生成中按回车");
        expect(view.rows.find(row => row[1] === "providers.autoThinkingMaxEffort")?.[6]).toBe("自动思考上限");
        const invalid = view.rows.filter(row => row.slice(4, 8).some(value =>
          typeof value !== "string" || !/\p{Script=Han}/u.test(value) || value.length > 64 ||
          /[\p{Cc}]|https?:\/\/|\/Users\/|\/private\/|~\//u.test(value)));
        expect(invalid).toEqual([]);
        expect(new Set(view.rows.map(row => row[4])).size).toBe(reference.tabs.length);
        expect(new Set(view.rows.map(row => row[5])).size).toBe(new Set(reference.panel.map(row => row[2])).size);
        expect(view.ranked.filter(id => rows.some(row => row.id === id)))
          .toEqual(reference.ranked["bust prompt caching"]!);
        expect(readFileSync(join(p.agent, "config.yml"))).toEqual(original);
        expect(posts).toHaveLength(0);
      });
    } finally { client.close(); }
  });
}, 90000);
