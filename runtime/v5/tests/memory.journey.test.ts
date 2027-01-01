import { beforeAll, expect, test } from "bun:test";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { attach, type FixtureOptions } from "./host.ts";
import { compareRuns, type Live } from "./project-pair.ts";
import { sessionPair } from "./session-pair.ts";
import { compileShell } from "./shell.ts";
import { nonce } from "./tool-scenario.ts";
import type { Profile } from "../profile.ts";

beforeAll(compileShell, 360000);

function configureRecall({ p, port }: FixtureOptions, bank: string, autoRecall: boolean) {
  appendFileSync(join(p.agent, "config.yml"), [
    "dev:", "  autoqa: false", "memory:", "  backend: hindsight", "autolearn:", "  enabled: false", "hindsight:",
    "  apiUrl: http://127.0.0.1:" + port, "  bankId: " + bank,
    "  autoRecall: " + autoRecall, "  autoRetain: false", "  mentalModelsEnabled: false",
    "  mentalModelAutoSeed: false", "  scoping: per-project-tagged", "",
  ].join("\n"));
}

test("compare SDK automatic recall and retained entries after disabling recall", async () => {
  const hit = "find" + nonce(), miss = "unmatched" + nonce(), stored = nonce();
  const note = nonce(), draft = nonce(), neighbor = nonce();
  const records = new Map<string, string[]>();
  const files = { "workspace/tasks.txt": miss, "neighbor/learned.md": neighbor };
  const samples: (readonly [Live, Live])[] = [];
  for (const state of ["hit", "miss", "disabled"]) {
    const bank = "recall-" + nonce();
    const recall = async (req: Request, p: Profile) => {
      if (req.method !== "POST" || req.headers.has("authorization") || req.headers.has("x-api-key") ||
          new URL(req.url).pathname !== "/v1/default/banks/" + bank + "/memories/recall") throw Error("wrong bank");
      const data = await req.json() as { query: string; tags: string[]; tags_match: string };
      if (data.tags?.join() !== "project:workspace" || data.tags_match !== "any") throw Error("wrong scope");
      const prior = records.get(p.root) ?? [];
      records.set(p.root, [...prior, data.query]);
      return Response.json({ results: data.query.includes(hit) ? [{ text: stored, type: "fact" }] : [] });
    };
    const enabled = state !== "disabled", matches = state === "hit";
    const first = state === "miss" ? miss : hit;
    const steps = [first, first === hit ? miss : hit, hit, hit].map(prompt => ({ prompt, reply: nonce() }));
    if (!enabled) steps.splice(1);
    const pair = await sessionPair({
      steps, files, recall,
      before: options => configureRecall(options, bank, enabled),
    }, async run => {
      const queries = () => records.get(run.p.root) ?? [];
      const history = () => run.history().filter(row => row.customType === "memory_recall");
      let original: ReturnType<typeof history>[number] | undefined;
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
          if (i === 3) {
            const path = join(run.p.agent, "config.yml");
            const config = readFileSync(path, "utf8");
            expect(config).toContain("  autoRecall: true\n");
            writeFileSync(path, config.replace("  autoRecall: true\n", "  autoRecall: false\n"));
          }
          await run.open({ name: "a", reply: steps[i - 1]!.reply });
        }
        const posts = await run.ask(i);
        expect(posts).toHaveLength(1);
        const body = posts[0]!.body;
        expect(body.tools.map(t => t.name)).toEqual(expect.arrayContaining(["read", "glob", "recall"]));
        const system = JSON.stringify(body.system);
        // The backend instructions still describe the tool without injecting a stored memory.
        expect(system).toContain("`<memories>`");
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
          expect(queries()[0]).not.toContain(neighbor);
        }
        const rows = history();
        expect(rows).toHaveLength(enabled ? 1 : 0);
        if (enabled) {
          original ??= rows[0]!;
          expect(rows[0]).toEqual(original);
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
}, 155000);
