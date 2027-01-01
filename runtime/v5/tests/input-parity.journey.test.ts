import { beforeAll, expect, test } from "bun:test";
import { compileShell } from "./shell.ts";
import { scenario, steeringLane } from "./input-tui.ts";
import { pairAside } from "./input-aside-pair.ts";
import { sideTools } from "./input-side.ts";
import { comparePair } from "./paired.ts";
import { twins } from "./project-pair.ts";
import { nonce } from "./tool-scenario.ts";

beforeAll(compileShell, 360000);

test("compare live steering and later delivery across four independent turns", async () => {
  await settledWhileSteering();
  await identicalSteering();
  await rejectedWhileStreaming();
  await frozenFollowUp(false);
  await frozenFollowUp(true);
  await projectSteering("reasoning");
  await projectSteering("approval");
  const script = scenario(8);
  const [tui, desktop] = await Promise.allSettled([steeringLane("tui", script), steeringLane("desktop", script)]);
  if (tui.status === "rejected") throw tui.reason;
  if (desktop.status === "rejected") throw desktop.reason;
  expect(comparePair("M3.0.4-09", tui.value, desktop.value).requests).toHaveLength(8);
}, 90000);

import { inputScript, pairedInput } from "./input-pair.ts";
import { verifyInputRoutes } from "./input-project.ts";
import { cancelPending, frozenFollowUp, identicalSteering, projectSteering, rejectedWhileStreaming, settledWhileSteering } from "./input-queue.ts";

test("compare submission sources and protected atoms through live project prompts", async () => {
  await verifyInputRoutes();
  const result = await pairedInput("M3.0.4-02", inputScript("source"));
  expect(result.requests).toHaveLength(7);
  expect(result.requests[2]!.attachments).toHaveLength(1);
}, 90000);

test("compare native SDK credential redaction in model requests", async () => {
  const { detectPastedSecrets } = await import(process.env.V5_SDK_ROOT + "/packages/coding-agent/src/secrets/detect.ts");
  const credential = "npm_abcdef0123456789ABCDEF0123456789";
  const before = "redaction-before", after = "redaction-after";
  const prompt = before + " " + credential + " " + after;
  expect(detectPastedSecrets(prompt).some((span: { value: string }) => span.value === credential)).toBe(true);

  const [tui, desktop] = await twins({
    config: "secrets:\n  enabled: on\n",
    files: { "workspace/redaction-source.txt": "unchanged " + nonce() + "\n" },
    steps: [{ prompt, reply: nonce() }],
  });
  const received = [tui, desktop].map(lane => {
    expect(lane.requests).toHaveLength(1);
    expect(lane.effects).toEqual([]);
    const request = lane.requests[0]!.body;
    const text = request.messages.filter(message => message.role === "user").map(({ content }) =>
      Array.isArray(content) ? content.map(block => block.text ?? "").join("") : content).join("\n");
    const first = text.indexOf(before);
    const start = first + before.length;
    const end = text.indexOf(after, start);
    const value = end > start ? text.slice(start, end).trim() : "";
    return { lane: lane.lane, surroundingText: first >= 0 && end > start, replaced: !!value && value !== credential,
      containsCredential: JSON.stringify(request).includes(credential) };
  });
  expect(received).toEqual([
    { lane: "tui", surroundingText: true, replaced: true, containsCredential: false },
    { lane: "desktop", surroundingText: true, replaced: true, containsCredential: false },
  ]);
  expect(comparePair("M3.0.4-05", tui, desktop).requests).toHaveLength(1);
}, 90000);

test("compare mixed pure pasted queued and side image bytes with the interactive editor", async () => {
  const result = await pairedInput("M3.0.4-07", inputScript("media"), await pairAside(true));
  expect(result.requests).toHaveLength(12);
  expect(result.requests[0]!.attachments).toHaveLength(3);
  expect(result.requests[6]!.attachments).toHaveLength(1);
}, 90000);

test("compare local commands template expansion resume and cancelled preparation", async () => {
  await cancelPending();
  const result = await pairedInput("M3.0.4-15", inputScript("local"));
  expect(result.requests).toHaveLength(2);
}, 90000);

test("compare detached questions followups cancellation and read only tools on a streaming parent", async () => {
  await sideTools();
  const result = comparePair("M3.0.4-12", ...await pairAside());
  expect(result.requests).toHaveLength(7);
}, 90000);
