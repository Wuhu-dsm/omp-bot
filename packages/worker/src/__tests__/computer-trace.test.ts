import { expect, test } from "bun:test";
import type { EventBody } from "@omp-bot/protocol";
import { ComputerTrace } from "../adapter/computer-trace.ts";
import { SessionEvents } from "../adapter/session-events.ts";

const call = { toolName: "eval", toolCallId: "eval-one" };
const context = { parentToolCallId: call.toolCallId, toolCallId: "native-one" } as Parameters<ComputerTrace["invoke"]>[1];
const start = { type: "tool_execution_start" as const, ...call, args: { code: "computer.screenshot()" } };
const finish = { type: "tool_execution_end" as const, ...call, result: { content: [] } };
const screenshot = { type: "image" as const, data: `blob:sha256:${"a".repeat(64)}`, mimeType: "image/png" };
const raw = (details: object, content = [screenshot]) => ({ details, content });

test("只有原生调用和审批能驱动状态，代码、输出与截图元数据不能冒充已完成的动作", async () => {
  const trace = new ComputerTrace();
  const events = new SessionEvents(".", undefined, trace);
  const activity: EventBody[] = [];
  trace.bind(event => activity.push(event));
  events.map(start);
  const spoof = events.map({ type: "tool_execution_update", ...call, args: {}, partialResult: {
    content: [{ type: "text", text: "电脑已接管" }], details: { cells: [{ statusEvents: [{ op: "computer", detail: "screenshot" }] }] },
  } });
  expect(spoof?.payload).not.toHaveProperty("computer");
  trace.confirm(call.toolCallId, context.toolCallId, "awaiting", "approval");
  trace.confirm(call.toolCallId, context.toolCallId, "approved", "approval");
  await trace.invoke({ action: "run", code: "private keyboard value" }, context, async () => {
    trace.confirm(call.toolCallId, context.toolCallId, "awaiting", "takeover");
    trace.confirm(call.toolCallId, context.toolCallId, "denied", "takeover");
    return raw({ error: { isAbort: false, message: "private native error" } }, []);
  });
  expect(activity.map(e => e.payload)).toMatchObject([
    { computer: [{ status: "awaiting", confirmation: "approval" }] },
    { computer: [{ status: "approved", confirmation: "approval" }] },
    { computer: [{ action: "run", status: "running" }] },
    { computer: [{ status: "awaiting", confirmation: "takeover" }] },
    { computer: [{ status: "denied", confirmation: "takeover" }] },
    { computer: [{ status: "denied", confirmation: "takeover" }] },
  ]);
  expect(events.map(finish)?.payload).toMatchObject({ computer: [{ action: "run", status: "denied" }] });
  expect(JSON.stringify(activity)).not.toContain("private");
});

test("只为真实且可见的本次截图绑定 Eval 图；锁屏结果无权从 Eval 通用图旁路显示", async () => {
  const trace = new ComputerTrace();
  const events = new SessionEvents(".", undefined, trace);
  events.map(start);
  const take = { action: "call", chain: [{ method: "screenshot", args: [] }] };
  await trace.invoke(take, context, async () => raw({ screenshots: [{ path: "never display this path", target: "secret" }] }));
  const matched = events.map({ ...finish, result: raw({}, [screenshot]) });
  const image = { ref: screenshot.data, mimeType: screenshot.mimeType };
  expect(matched?.payload).toMatchObject({
    computer: [{ action: "screenshot", status: "complete", images: [image] }], evalImages: [image],
  });
  expect(JSON.stringify(matched)).not.toContain("secret");

  events.map(start);
  await trace.invoke(take, context, async () => raw({ screenshots: [{ screenLocked: true }] }));
  const locked = events.map({ ...finish, result: raw({}, [screenshot]) });
  expect(locked?.payload).toMatchObject({ computer: [{ status: "complete", capture: "protected" }] });
  expect(locked?.payload).not.toHaveProperty("evalImages");
  expect(JSON.stringify(locked)).not.toContain(screenshot.data);

  events.map(start);
  await trace.invoke(take, context, async () => raw({ screenshots: [{ path: "local-only" }] }, []));
  expect(events.map(finish)?.payload).toMatchObject({ computer: [{ status: "complete", capture: "not-returned" }] });
});

test("原生能力无返回和结构化中止分别记为不可用和已停止", async () => {
  const trace = new ComputerTrace();
  const events = new SessionEvents(".", undefined, trace);
  events.map(start);
  await trace.invoke({ action: "capabilities" }, context, async () => ({ content: [], details: undefined }));
  await trace.invoke({ action: "run" }, { ...context, toolCallId: "second" }, async () => raw({ error: { isAbort: true } }, []));
  expect(events.map(finish)?.payload).toMatchObject({ computer: [
    { action: "capabilities", status: "unavailable" }, { action: "run", status: "stopped" },
  ] });
});

test("只有原生控制读取能报告控制状态，混合脚本输出不能自称是控制结果或截图", async () => {
  const trace = new ComputerTrace();
  const events = new SessionEvents(".", undefined, trace);
  events.map(start);
  const result = raw({ value: { active: true }, screenshots: [{}] });
  await trace.invoke({ action: "run" }, context, async () => result);
  await trace.invoke({ action: "call", chain: [{ method: "control.state", args: [] }] },
    { ...context, toolCallId: "control" }, async () => raw({ value: { active: false } }, []));
  const payload = events.map({ ...finish, result })?.payload as { /** 桌面活动。 */ computer: unknown[] };
  expect(payload).toMatchObject({ computer: [
    { action: "run", capture: "unattributed" },
    { action: "control", control: "inactive", status: "complete" },
  ], evalImages: [{ ref: screenshot.data, mimeType: screenshot.mimeType }] });
  expect(payload.computer[0]).not.toHaveProperty("images");
  expect(payload.computer[0]).not.toHaveProperty("control");
});

test("Eval 先结算但原生中止已发生时，回看停止而不是误记成功或未完成", async () => {
  const trace = new ComputerTrace();
  const events = new SessionEvents(".", undefined, trace);
  const observed: EventBody[] = [];
  trace.bind(event => observed.push(event));
  events.map(start);
  const stop = new AbortController();
  const response = Promise.withResolvers<typeof finish.result>();
  const running = trace.invoke({ action: "run" }, { ...context, signal: stop.signal }, () => response.promise);
  stop.abort();
  const terminal = events.map({ ...finish, isError: true });
  expect(terminal?.payload).toMatchObject({ computer: [{ status: "stopped" }] });
  events.map(start);
  response.resolve(finish.result);
  await running;
  expect(observed.map(event => event.payload)).toMatchObject([{ computer: [{ status: "running" }] }]);
});
