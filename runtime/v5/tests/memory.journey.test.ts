import { beforeAll, expect, test } from "bun:test";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { attach } from "./host.ts";
import { compareRuns, type Live, type Script } from "./project-pair.ts";
import { sessionPair } from "./session-pair.ts";
import { compileShell } from "./shell.ts";
import { nonce, rows } from "./tool-scenario.ts";
import { until } from "./fixture.ts";
import { projectHost } from "./project-host.ts";
import type { Profile } from "../profile.ts";

beforeAll(compileShell, 360000);

const projectBank = (p: Profile) => "project-" + new Bun.SHA256().update(p.workspace).digest("hex").slice(0, 24);

test("recall only first turns in their authorized project bank", async () => {
  const hit = "find" + nonce(), miss = "unmatched" + nonce(), stored = nonce();
  const note = nonce(), draft = nonce(), neighbor = nonce();
  const records = new Map<string, string[]>();
  const files = { "workspace/tasks.txt": miss, "neighbor/learned.md": neighbor };
  const minimal = { memory: false, tools: ["read"] };
  const before: Script["before"] = ({ p, port }) => {
    // Same synthetic backend in both lanes. Only the transport host and bank
    // depend on the isolated root. A project setting cannot enable the grant.
    appendFileSync(join(p.agent, "config.yml"), [
      "dev:", "  autoqa: false", "memory:", "  backend: hindsight", "autolearn:", "  enabled: false", "hindsight:",
      "  apiUrl: http://127.0.0.1:" + port, "  bankId: " + projectBank(p),
      "  autoRecall: true", "  autoRetain: false", "  mentalModelsEnabled: false",
      "  mentalModelAutoSeed: false", "  scoping: per-project-tagged", "",
    ].join("\n"));
  };
  const recall = async (req: Request, p: Profile) => {
    const bank = projectBank(p);
    if (req.method !== "POST" || req.headers.has("authorization") || req.headers.has("x-api-key") ||
        new URL(req.url).pathname !== "/v1/default/banks/" + bank + "/memories/recall") throw Error("wrong bank");
    const data = await req.json() as { query: string; tags: string[]; tags_match: string };
    if (data.tags?.join() !== "project:workspace" || data.tags_match !== "any") throw Error("wrong scope");
    const prior = records.get(bank) ?? [];
    records.set(bank, [...prior, data.query]);
    return Response.json({ results: data.query.includes(hit) ? [{ text: stored, type: "fact" }] : [] });
  };
  const samples: (readonly [Live, Live])[] = [];
  for (const state of ["disabled", "hit", "miss"]) {
    const enabled = state !== "disabled", matches = state === "hit";
    const first = state === "miss" ? miss : hit;
    const steps = [first, first === hit ? miss : hit, hit, hit].map(prompt => ({ prompt, reply: nonce() }));
    if (!enabled) steps.splice(1);
    const grant = { ...minimal, memory: enabled };
    const pair = await sessionPair({ steps, grant, files, before, recall }, async run => {
      const bank = projectBank(run.p);
      const queries = () => records.get(bank) ?? [];
      const history = () => run.history().filter(row => row.customType === "memory_recall");
      expect(queries()).toHaveLength(0);
      if (run.lane === "desktop") {
        const peer = await attach(run.options, "a", ["desktop", "editor"]);
        try {
          await peer.rpc("asides.save", { conversation: "a", id: "side-" + crypto.randomUUID(),
            title: "便笺", note, branch: false });
          await peer.rpc("editor.complete", { scope: "file", query: draft });
        } finally { peer.close(); }
      }
      for (const [i] of steps.entries()) {
        if (i === 2 || i === 3) {
          await run.release();
          if (i === 3) writeFileSync(join(run.p.root, "project.json"), JSON.stringify(minimal));
          await run.open({ name: "a", reply: steps[i - 1]!.reply }, false, i === 3 ? minimal : grant);
        }
        const posts = await run.ask(i);
        expect(posts).toHaveLength(1);
        const body = posts[0]!.body;
        expect(body.tools.map(t => t.name)).toEqual(["read"]);
        const system = JSON.stringify(body.system);
        // The static SDK instructions also mention the opening tag in prose.
        // Count complete injected blocks and separately check those instructions.
        expect(system.includes("`<memories>`")).toBe(enabled && i < 3);
        expect(system.split("</memories>"), run.lane + " " + state + " request " + i)
          .toHaveLength(matches && i < 3 ? 2 : 1);
        expect(system.split(stored)).toHaveLength(matches && i < 3 ? 2 : 1);
        expect(JSON.stringify(body.messages)).not.toContain(stored);
        for (const token of [note, draft, neighbor]) expect(JSON.stringify(body)).not.toContain(token);
        expect(queries()).toHaveLength(enabled ? 1 : 0);
        if (enabled) {
          expect(queries()[0]).toContain(first);
          expect(queries()[0]).not.toContain(note);
          expect(queries()[0]).not.toContain(draft);
        }
        const rows = history();
        expect(rows).toHaveLength(enabled ? 1 : 0);
        if (enabled) {
          expect(JSON.stringify(rows[0]!.data)).toContain(bank);
          expect(JSON.stringify(rows[0]!.data).includes(stored)).toBe(matches);
          const persisted = (rows[0]!.data as { text: string }).text;
          if (matches) {
            expect(persisted.startsWith("<memories>\n")).toBe(true);
            expect(system.includes(JSON.stringify(persisted).slice(1, -1))).toBe(i < 3);
          } else expect(persisted).toBe("");
        }
      }
    });
    for (const lane of pair) {
      const active = lane.rows.filter(r => r.customType === "memory_recall");
      lane.events.push({ count: active.length, recalled: JSON.stringify(active).includes(stored) });
    }
    samples.push(pair);
  }
  expect(records.size).toBe(4);
  expect(compareRuns("M3.0.7-03", samples).requests).toHaveLength(9);
  await revokedDuringRecall();
}, 155000);

async function revokedDuringRecall() {
  const late = nonce(), question = nonce(), release = Promise.withResolvers<void>();
  let calls = 0;
  try {
    await projectHost({
      grant: { tools: ["read"], memory: true },
      async recall(request, profile) {
        if (!request.url.endsWith("/banks/" + projectBank(profile) + "/memories/recall") ||
            !(await request.text()).includes(question)) throw Error("wrong recall request");
        calls++;
        await release.promise;
        return Response.json({ results: [{ text: late, type: "fact" }] });
      },
    }, async ({ peer, p, posts, grant, restart }) => {
      const active = await peer.submit(question);
      await until(() => calls === 1, 15000, "first recall in flight");
      expect(posts).toHaveLength(0);
      grant({ tools: ["read"], memory: false });
      release.resolve();
      await peer.wait(active.id, "uncertain");
      expect(posts).toHaveLength(0);
      expect(rows(p).some(e => e.customType === "memory_recall")).toBe(false);
      expect(JSON.stringify(rows(p))).not.toContain(late);
      const reopened = await restart();
      expect((await reopened.get(active.id)).state).toBe("uncertain");
      expect(JSON.stringify(await reopened.page())).not.toContain(late);
      expect(posts).toHaveLength(0);
      expect(calls).toBe(1);
    });
  } finally { release.resolve(); }
}
