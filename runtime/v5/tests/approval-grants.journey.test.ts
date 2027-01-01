import { expect, test } from "bun:test";
import type { ApprovalGrant } from "../protocol.ts";
import { compareRuns, execution, type SDKRow } from "./project-pair.ts";
import { sessionPair } from "./session-pair.ts";
import { command, lastResults, nonce, text } from "./tool-scenario.ts";

test("compare SDK file and directory approvals across restarts", async () => {
  const file = "file-scope/one.txt", sibling = "file-scope/two.txt";
  const folder = "folder-scope/one.txt", neighbor = "folder-scope/two.txt", outside = "outside/one.txt";
  const targets = [file, sibling, folder, neighbor, outside];
  const markers = new Map(targets.map(path => [path, "VALUE_" + nonce()]));
  const plan = [
    ["a", file, "file"], ["a", file, "cached"], ["a", sibling, "deny"],
    ["a", folder, "directory"], ["a", neighbor, "cached"], ["a", outside, "deny"],
    ["b", file, "always-file"], ["b", folder, "always-directory"],
    ["c", file, "cached"], ["c", sibling, "deny"], ["c", neighbor, "cached"], ["c", outside, "deny"],
  ] as const;
  const calls = plan.map(([, path]) => command("read", { path }));
  const steps = plan.map(([conversation], i) => ({
    conversation, prompt: "Read requested fixture " + nonce(), reply: "DONE_" + nonce(), calls: [[calls[i]!]],
  }));
  const pair = await sessionPair({
    files: Object.fromEntries(targets.map(path => ["workspace/" + path, markers.get(path)! + "\n"])),
    toolSettings: "  approvalMode: always-ask-cached\n",
    steps,
  }, async run => {
    let stale: unknown;
    for (const [i, [conversation, path, choice]] of plan.entries()) {
      if (i && conversation !== plan[i - 1]![0]) {
        await run.release();
        await run.open();
      }
      const denied = choice === "deny", remembered = choice.startsWith("always-");
      const target = choice.endsWith("file");
      const [directory] = path.split("/");
      const wire = await run.ask(i, {
        async tui(tty) {
          if (choice === "cached") return;
          await tty.paint("Allow tool:", "approval dialog");
          await tty.paint("Approve File", "SDK file choice");
          await tty.paint("Approve Directory:", "SDK directory choice");
          if (denied) { tty.write("\x1b[27u"); return; }
          await Bun.sleep(620);
          if (remembered) {
            tty.write("\x1b[A\x1b[A\x1b[A\r");
            await tty.paint("Always Approve File", "SDK remembered file choice");
            tty.write(target ? "\x1b[B\x1b[B\r" : "\x1b[B\r");
          } else tty.write(target ? "\x1b[A\r" : "\x1b[A\x1b[A\r");
        },
        async ipc(peer) {
          if (choice === "cached") return;
          const card = await peer.event("approval.request", event => event.params?.toolCallId === calls[i]!.id);
          expect(card.params?.conversation).toBe(conversation);
          expect(card.params?.session).toBeUndefined();
          const grants = card.params?.grants as ApprovalGrant[];
          expect(grants).toEqual([
            { label: expect.stringMatching(new RegExp("^Approve Directory: .*/" + directory + "$")),
              alwaysLabel: expect.stringMatching(new RegExp("^Always Approve Directory: .*/" + directory + "$")),
              decision: expect.any(String), alwaysDecision: expect.any(String) },
            { label: "Approve File", alwaysLabel: "Always Approve File", decision: expect.any(String), alwaysDecision: expect.any(String) },
          ]);
          const offer = grants[target ? 1 : 0]!;
          const answer = (id: unknown, decision: string) => peer.send({ jsonrpc: "2.0", id, result: { decision } });
          const reject = async (id: unknown, choice: string) => {
            const first = peer.frames.length;
            answer(id, choice);
            await peer.event("approval.rejected", event => event.params?.token === id && peer.frames.indexOf(event) >= first);
          };
          const decision = denied ? "deny" : remembered ? offer.alwaysDecision : offer.decision;
          if (!i) {
            await reject(card.id, decision);
            await Bun.sleep(520);
            await reject(card.id, "9");
          } else if (denied && stale) {
            await reject(stale, offer.alwaysDecision);
          }
          if (!denied && i) await Bun.sleep(520);
          answer(card.id, decision);
          await peer.event("approval.closed", event => event.params?.token === card.id);
          stale = card.id;
        },
      });
      expect(wire).toHaveLength(2);
      const [result, ...others] = lastResults(wire[1]!.body);
      expect(others).toEqual([]);
      expect(result?.tool_use_id).toBe(calls[i]!.id);
      expect(Boolean(result?.is_error)).toBe(denied);
      expect(text(result!)).toContain(denied ? "Tool call denied by user: read" : markers.get(path)!);
    }
  });
  for (const sample of pair) {
    expect(sample.effects).toEqual([]);
    const records = (sample.rows as SDKRow[]).filter(row => row.customType === "tool_approval_requested" ||
      row.customType === "tool_approval_resolved");
    expect(records.map(row => [row.customType, row.data?.toolCallId, row.data?.approved])).toEqual(
      plan.flatMap(([, , choice], i) => choice === "cached" ? [] : [
        ["tool_approval_requested", calls[i]!.id, undefined],
        ["tool_approval_resolved", calls[i]!.id, choice !== "deny"],
      ]));
    execution(sample);
  }
  compareRuns("M3.0.5-05", [pair]);
}, 120000);
