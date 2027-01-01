import { test, expect } from "bun:test";
import { oauthStore } from "../profile.ts";
import { api } from "../protocol.ts";
import { attach, start, withPrivateProfile } from "./host.ts";
import { withoutRunner } from "./parity.ts";
import { probe } from "./sign-in.ts";

type Method = { id: string; provider: string; kind: string; mark: { icon: string; text: string };
  accounts: { id: string; state: string }[] };
type Directory = { revision: string; groups: { title: string; methods: Method[] }[] };
const conversation = "a";

test("M5.1 browse every listed SDK method before a model is configured", async () => {
  await withPrivateProfile(async base => {
    const options = { ...base, idleMs: 30000 };
    await start(options);
    const bare = await attach(options);
    const client = await attach(options, conversation, ["desktop", "providers"]);
    try {
      await expect(bare.rpc("providers.methods")).rejects.toThrow("capability_required");
      await withoutRunner(options.p, async () => {
        const data = await client.rpc<Directory>("providers.methods");
        type Registration = Pick<Method, "id" | "provider" | "kind" | "mark"> & { group?: string; order?: number };
        const expected: Registration[] = await probe(options, "directory");
        const rows = data.groups.flatMap(g => g.methods);
        expect(rows.map(r => r.id).sort()).toEqual(expected.map(r => r.id).sort());
        expect(rows.every(row => !row.accounts.length)).toBe(true);
        for (const info of expected) {
          const selected = rows.find(m => m.id === info.id);
          expect(selected?.provider).toBe(info.provider);
          expect(selected?.mark).toEqual(info.mark);
          expect(selected?.kind).toBe(info.kind);
        }
        for (const title of new Set(expected.map(p => p.group).filter(Boolean))) {
          const group = expected.filter(p => p.group === title).sort((a, b) => a.order! - b.order!);
          if (group.length > 1)
            expect(data.groups.find(g => g.title === title)?.methods.map(m => m.id)).toEqual(group.map(p => p.id));
        }
        const method = expected.find(row => row.kind === "device-code");
        expect(method).toBeDefined();
        const params = { conversation, method: method!.id, account: "local", revision: data.revision, confirm: true };
        await expect(client.rpc("providers.login", params)).rejects.toThrow("capability_required");
        for (const extra of [{ confirm: false }, { token: "private" }, { url: "https://invalid.invalid/" }])
          expect(api.safeParse({ jsonrpc: "2.0", id: 1, method: "providers.login",
            params: { ...params, ...extra } }).success).toBe(false);
        expect(oauthStore(options.p)).toBeUndefined();
      });
    } finally { bare.close(); client.close(); }
  });
});
