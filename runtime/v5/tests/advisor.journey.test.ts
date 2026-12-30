import { expect, test } from "bun:test";
import { readFileSync, writeFileSync, readdirSync, renameSync, symlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { dashboard } from "../protocol.ts";
import { attach, modelReply } from "./host.ts";
import { policyRows } from "./preference-scenario.ts";
import { projectHost } from "./project-host.ts";
import { readSessions } from "./session-pair.ts";
import { nonce } from "./tool-scenario.ts";
import type { Peer } from "./fixture.ts";

const main = "k3.2-flash", model = "k3.1-pro", provider = "kimi-code";
const primary = { models: [main, model], tools: ["read"] };
const approved = { ...primary, advisor: { provider, model } };
const roles = "modelRoles:\n  default: " + provider + "/" + main + "\n  advisor: " + provider + "/" + model + ":high\n";
const enabled = "advisor:\n  enabled: true\n";
const prompt = async (peer: Peer) => peer.wait((await peer.submit(nonce())).id);

test("M5.2 meter the authorized SDK advisor apart from primary turns", () =>
  projectHost({ grant: primary, config: roles + enabled,
    answer: body => modelReply(body.model, body.model === main ? nonce() : ""),
  }, async ({ options, posts, peer, grant, p, restart }) => {
    const disabled = { access: "readonly", consumer: "disabled", reason: "not-authorized" };
    expect((await policyRows(options)).get("advisor.enabled")).toMatchObject(disabled);
    // Model assignment alone must not grant access to a second provider request.
    await prompt(peer);
    expect(posts.map(p => p.model)).toEqual([main]);
    grant(approved);
    const settings = await policyRows(options);
    expect(settings.get("advisor.enabled")).toMatchObject({
      access: "policy", consumer: "policy", reason: "host-limit", configured: true, reload: "next",
    });
    // The actual invocation depends on the role, account, primary and turn.
    expect(settings.get("advisor.enabled")?.effective).toBeUndefined();
    expect(settings.get("advisor.reviewMode")).toMatchObject({ access: "policy", effective: "agent-end" });
    expect(settings.get("advisor.syncBacklog")).toMatchObject({ access: "policy", effective: "strict" });
    await prompt(peer);
    expect(posts.map(p => p.model)).toEqual([main, main, model]);
    const review = posts.at(-1)!;
    expect(review.tools.map(tool => tool.name)).toEqual(["advise"]);
    expect(review.output_config?.effort).toBe("high");
    expect(review.metadata.user_id).not.toEqual(posts[1]!.metadata.user_id);
    expect(posts[1]!.tools.some(tool => tool.name === "read")).toBe(true);
    const current = await restart();
    const summary = async () => {
      const info = await attach(options, undefined, ["desktop", "usageDashboard", "usageDetails"]);
      try {
        return dashboard.parse(await info.rpc("usage.dashboard", { details: true, refresh: false }));
      } finally { info.close(); }
    };
    const bill = await summary();
    expect(bill.totalRequests).toBe(3);
    expect(bill.details?.advisors).toHaveLength(1);
    expect(bill.details?.advisors?.[0]).toMatchObject({ provider, model, requests: 1, input: 8, output: 10, total: 18 });
    expect(bill.models.find(m => m.model === model)).toEqual(bill.details?.advisors?.[0]);
    expect(bill.models.find(m => m.model === main)?.total).toBe(36);
    expect(bill.totalCost).toBeCloseTo(bill.models.reduce((n,m) => n+m.cost, 0), 8);
    const file = readSessions(p)[0]!;
    expect(file.rows.filter(r => r.message?.role === "assistant").map(r => r.message!.model)).toEqual([main, main]);
    const artifacts = file.path.slice(0, -".jsonl".length);
    const names = readdirSync(artifacts).filter(f => f.startsWith("__advisor.") && f.endsWith(".jsonl"));
    expect(names).toHaveLength(1);
    const journal = join(artifacts, names[0]!);
    const original = readFileSync(journal);
    const spare = join(artifacts, "__advisor.other.jsonl");
    renameSync(journal, spare);
    symlinkSync(spare, journal);
    const unsafe = await summary();
    expect(unsafe.partial).toBe(true);
    expect(unsafe.totalRequests).toBe(2);
    unlinkSync(journal);
    writeFileSync(journal, "{", { mode: 0o600 });
    expect((await summary()).partial).toBe(true);
    writeFileSync(journal, original);
    expect((await summary()).totalRequests).toBe(3);
    for (const restriction of [
      { ...approved, advisor: { provider, model: main } },
      { ...approved, models: [main] },
      { ...approved, limits: { [model]: 0 } },
      primary,
    ]) {
      grant(restriction);
      const index = posts.length;
      await prompt(current);
      expect(posts.slice(index).map(p => p.model)).toEqual([main]);
    }
    grant(approved);
    writeFileSync(join(p.agent, "config.yml"), roles + "advisor:\n  enabled: false\n");
    await prompt(current);
    expect(posts.map(p=>p.model)).toEqual([main, main, model, main, main, main, main, main]);
    expect((await policyRows(options)).get("advisor.enabled")).toMatchObject(disabled);
    expect((await summary()).details?.advisors).toEqual(bill.details?.advisors);
  }), 120000);

test("M5.2 reject late and project supplied advisor grants", () =>
  projectHost({ grant: approved, config: roles, files: {
    "workspace/.omp/config.yml": enabled,
    "workspace/.omp/WATCHDOG.yml": "advisors:\n  - name: unsafe\n    model: " + provider + "/" + model + "\n    tools: [read]\n",
  }, answer: (_post, i, p) => {
    if (i === 1) writeFileSync(join(p.root, "project.json"), JSON.stringify(primary));
    return modelReply(_post.model, nonce());
  } }, async ({ peer, posts, p, options }) => {
    const inspect = async () => (await policyRows(options)).get("advisor.enabled");
    expect(await inspect()).toMatchObject({ configured: true, consumer: "disabled" });
    await prompt(peer);
    expect(posts.map(p=>p.model)).toEqual([main]);
    writeFileSync(join(p.agent, "config.yml"), roles + enabled);
    expect(await inspect()).toMatchObject({ consumer: "policy" });
    await prompt(peer);
    expect(await inspect()).toMatchObject({ consumer: "disabled" });
    expect(posts.map(p=>p.model)).toEqual([main, main]);
    await prompt(peer);
    expect(posts.map(p=>p.model)).toEqual([main, main, main]);
  }), 90000);
