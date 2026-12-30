import { beforeAll, expect, test } from "bun:test";
import { compileShell } from "./shell.ts";
import { scenario, steeringLane } from "./input-tui.ts";
import { pairAside } from "./input-aside-pair.ts";
import { sideTools } from "./input-side.ts";
import { comparePair } from "./paired.ts";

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
