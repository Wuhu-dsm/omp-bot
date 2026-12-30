import { expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { store } from "./named-secret-store.ts";
import type { SecretList, SecretTicket, SecretChange } from "../secret-values.ts";
import { attach, streamReply } from "./host.ts";
import { until, writer } from "./fixture.ts";
import { authored, privateScan } from "./input-protection.ts";
import { compileShell, windowCase } from "./shell.ts";
import { withoutRunner } from "./parity.ts";
import { policyRows } from "./preference-scenario.ts";
import { projectHost } from "./project-host.ts";
import { journal, nonce, rows } from "./tool-scenario.ts";

test("M5.4 manage isolated SDK secrets and expire delegated references", async () => {
  const title = "approved-" + nonce(), value = "synthetic-" + nonce() + nonce();
  const access = (manage: boolean, delegate: boolean) => ({ protectedInput: true,
    preferences: { namedSecrets: [{ title, manage, delegate }] } });
  const release = Promise.withResolvers<void>();
  await projectHost({ conversation: "", grant: access(true, false),
    answer: async (_, i) => { if (!i) await release.promise; return streamReply(nonce()); },
    files: { "workspace/.omp/config.yml": "secrets:\n  enabled: off\n" } },
    async ({ options, p, posts, restart, peer, grant }) => {
      const capabilities = ["desktop", "namedSecrets", "editor", "tools", "queue", "models"];
      const owner = () => attach(options, "a", capabilities);
      let client = await owner();
      const conversation = "a";
      const list = () => client.rpc<SecretList>("secrets.list", { conversation });
      const stage = (revision: string, action: SecretTicket["action"], name = title) =>
        client.rpc<SecretTicket>("secrets.stage", { conversation, revision, action, title: name });
      const finish = (token: string, confirm = true) => client.rpc<SecretChange>("secrets.finish", { token, confirm });
      const source = join(p.agent, "secret-source/agent.db"), target = join(p.agent, "desktop-secrets/agent.db");
      const other = await attach(options, "b", capabilities);
      try {
        await store(options, title, value, "seed");
        const initial = readFileSync(source);
        await expect(peer.rpc("secrets.list", { conversation })).rejects.toThrow("capability_required");
        await expect(other.rpc("secrets.list", { conversation })).rejects.toThrow("read_only");
        await withoutRunner(p, async () => {
          expect((await policyRows(options)).get("secrets.enabled")).toMatchObject({
            source: "project", configured: "off", effective: "auto", access: "dedicated", consumer: "policy",
          });
          const opened = await list();
          expect(opened.items).toEqual([{ title, stored: false, available: true, manage: true, delegate: false }]);
          await expect(stage(opened.revision, "add", "unauthorized-entry")).rejects.toThrow("read_only");
          const cancelled = await stage(opened.revision, "add");
          await expect(other.rpc("secrets.finish", { token: cancelled.token, confirm: true })).rejects.toThrow("stale_version");
          expect(await finish(cancelled.token, false)).toEqual({ applied: false, revision: opened.revision });
          expect(existsSync(target)).toBeFalse();
          const accepted = await stage(opened.revision, "add");
          const installed = await finish(accepted.token);
          expect(installed.applied).toBe(true);
          expect(installed.revision).not.toBe(opened.revision);
          expect(statSync(target).mode & 0o777).toBe(0o600);
          await expect(finish(accepted.token)).rejects.toThrow("stale_version");
          await expect(stage(installed.revision, "delegate")).rejects.toThrow("read_only");
          await store(options, title, value, "check");
        });
        client.close();
        other.close();
        await restart();
        client = await owner();
        expect((await list()).items[0]?.stored).toBe(true);
        grant(access(false, true));
        const linked = await list();
        await expect(stage(linked.revision, "remove")).rejects.toThrow("read_only");
        const cancelled = await stage(linked.revision, "delegate");
        expect((await finish(cancelled.token, false)).reference).toBeUndefined();
        const bind = async () => {
          const ticket = await stage((await list()).revision, "delegate");
          const result = await finish(ticket.token);
          await expect(finish(ticket.token)).rejects.toThrow("stale_version");
          expect(result.reference?.title).toBe(title);
          expect(JSON.stringify([ticket, result])).not.toContain(value);
          return result.reference!;
        };
        const bound = await bind();
        const run = await client.rpc<{id: string}>("runs.submit", authored([bound]));
        await until(() => posts.length === 1, 15000, "first delegated turn at provider");
        await expect(client.rpc("queue.add", { ...authored([bound]), mode: "steer" })).rejects.toThrow("attachment_unavailable");
        const pending = await client.rpc<{ items: { id: string; mode: string }[] }>(
          "queue.add", { ...authored([bound]), mode: "followUp" });
        const repeated = pending.items[0]!;
        expect(repeated.mode).toBe("followUp");
        await expect(client.rpc("queue.advance", { conversation, id: repeated.id })).rejects.toThrow("attachment_unavailable");
        expect(await client.rpc("queue.list", { conversation })).toEqual(pending);
        expect(posts).toHaveLength(1);
        release.resolve();
        await client.wait(run.id);
        const prompt = JSON.stringify(posts[0]!.messages.at(-1));
        expect(prompt).toMatch(/\$\$[^$]+\$\$/);
        expect(prompt).not.toContain(title);
        expect(posts[0]!.tools?.length ?? 0).toBe(0);
        expect(repeated.id).not.toBe(run.id);
        await client.wait(repeated.id);
        expect(posts).toHaveLength(2);
        const second = JSON.stringify(posts[1]!.messages.at(-1));
        expect(second).toMatch(/\$\$[^$]+\$\$/);
        expect(second).not.toContain(title);
        expect(posts[1]!.tools?.length ?? 0).toBe(0);
        expect(JSON.stringify([posts, rows(p), client.frames])).not.toContain(value);
        await client.rpc("sessions.edit", { conversation: "b" });
        await expect(client.rpc("runs.submit", authored([bound], "b"))).rejects.toThrow("attachment_unavailable");
        await client.rpc("sessions.edit", { conversation });
        await client.rpc("approvals.focus", { conversation });
        await expect(client.rpc("runs.submit", authored([bound]))).rejects.toThrow("attachment_unavailable");
        const next = await bind();
        grant(access(true, true));
        await expect(client.rpc("runs.submit", authored([next]))).rejects.toThrow("attachment_unavailable");
        const old = await stage((await list()).revision, "remove");
        grant({ protectedInput: true });
        await expect(finish(old.token)).rejects.toThrow("stale_version");
        await expect(list()).rejects.toThrow("read_only");
        grant(access(true, true));
        const saved = readFileSync(target);
        const lock = writer(options, journal(p));
        for (const op of ["delegate", "remove"] as const) {
          const ticket = await stage((await list()).revision, op);
          await lock.hold(async () => {
            await expect(finish(ticket.token)).rejects.toThrow("read_only");
            expect((await client.event("sessions.access")).params).toEqual({ conversation, access: "locked" });
            expect(readFileSync(target)).toEqual(saved);
          });
          expect(await client.rpc("sessions.edit", { conversation, takeover: true })).toEqual({ conversation, access: "edit" });
          await client.rpc("approvals.focus", { conversation });
          await expect(finish(ticket.token)).rejects.toThrow("stale_version");
        }
        const beforeRemove = await bind();
        const remove = await stage((await list()).revision, "remove");
        expect((await finish(remove.token)).applied).toBe(true);
        await store(options, title, value, "removed");
        await expect(client.rpc("runs.submit", authored([beforeRemove]))).rejects.toThrow("attachment_unavailable");
        expect((await list()).items[0]?.stored).toBe(false);
        expect(readFileSync(source)).toEqual(initial);
        expect(posts).toHaveLength(2);
        privateScan(p.root, value);
      } finally { release.resolve(); client.close(); other.close(); }
    });
}, 80000);

test("M5.4 insert an approved reference from the live permission panel into a real draft", async () => {
  await compileShell();
  const title = "synthetic-" + nonce(), value = nonce() + nonce();
  await projectHost({ conversation: "", grant: { protectedInput: true,
    preferences: { namedSecrets: [{ title, manage: true, delegate: true }] } } },
    async ({ p, options, posts }) => {
      await store(options, title, value, "seed");
      const conversation = "starter";
      const client = await attach(options, conversation, ["desktop", "namedSecrets", "editor", "tools"]);
      try {
        const { revision } = await client.rpc<SecretList>("secrets.list", { conversation });
        const { token } = await client.rpc<SecretTicket>("secrets.stage", { conversation, revision, title, action: "add" });
        expect(await client.rpc("secrets.finish", { token, confirm: true })).toMatchObject({ applied: true });
      } finally { client.close(); }
      expect(await windowCase("journey-project-window-secret", p.root)).toEqual([title]);
      expect(posts).toHaveLength(1);
      const prompt = JSON.stringify(posts[0]!.messages.at(-1));
      expect(prompt).toContain("草稿前");
      expect(prompt).toContain("草稿后");
      expect(prompt).not.toContain("替换内容");
      expect(prompt.match(/\$\$[^$]+\$\$/g)).toHaveLength(1);
      expect(prompt).not.toContain(title);
      const journal = rows(p, "native");
      expect(journal.filter(row => row.message?.role === "user")).toHaveLength(1);
      expect(JSON.stringify([posts, journal, client.frames])).not.toContain(value);
    });
}, 90000);
