import { expect, test } from "bun:test";
import { readFileSync, writeFileSync, readdirSync, renameSync, symlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { dashboard } from "../protocol.ts";
import { attach, modelReply } from "./host.ts";
import { projectHost } from "./project-host.ts";
import { readSessions } from "./session-pair.ts";
import { nonce } from "./tool-scenario.ts";
import type { Peer } from "./fixture.ts";

const main = "k3.2-flash", model = "k3.1-pro", provider = "kimi-code";
const roles = "modelRoles:\n  default: " + provider + "/" + main + "\n  advisor: " + provider + "/" + model + ":high\n";
const enabled = "advisor:\n  enabled: true\n  reviewMode: agent-end\n  syncBacklog: strict\n";
const disabled = "advisor:\n  enabled: false\n";
const prompt = async (peer: Peer) => peer.wait((await peer.submit(nonce())).id);

test("M5.2 meter SDK advisor reviews apart from primary turns", () =>
  projectHost({ config: roles + disabled,
    answer: body => modelReply(body.model, body.model === main ? nonce() : ""),
  }, async ({ options, posts, peer, p, restart }) => {
    await prompt(peer);
    expect(posts.map(p => p.model)).toEqual([main]);
    writeFileSync(join(p.agent, "config.yml"), roles + enabled);
    const enabledPeer = await restart();
    await prompt(enabledPeer);
    expect(posts.map(p => p.model)).toEqual([main, main, model]);
    const review = posts.at(-1)!;
    expect(review.tools.map(tool => tool.name)).toEqual(["advise"]);
    expect(review.output_config?.effort).toBe("high");
    expect(review.metadata.user_id).not.toEqual(posts[1]!.metadata.user_id);
    expect(posts[1]!.tools.some(tool => tool.name === "read")).toBe(true);
    await restart();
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
    writeFileSync(join(p.agent, "config.yml"), roles + disabled);
    await prompt(await restart());
    expect(posts.map(p => p.model)).toEqual([main, main, model, main]);
    expect((await summary()).details?.advisors).toEqual(bill.details?.advisors);
  }), 120000);
