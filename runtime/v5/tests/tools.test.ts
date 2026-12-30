import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { guardProjectTools, type ProjectSession } from "../../omp-adapter/src/project-tools.ts";
import { ApprovalQueue } from "../runner/approvals.ts";
import { toolEvents, type Progress } from "../../omp-adapter/src/tool-events.ts";

test("isolate interleaved tool argument byte counts and public outcomes", () => {
  const seen: Progress[] = [];
  const receive = toolEvents(event => seen.push(event));
  const calls = [{ id: "read-1", name: "read" }, { id: "write-2", name: "write" }];
  const delta = (contentIndex: number, delta: string) => receive({ type: "message_update",
    assistantMessageEvent: { type: "toolcall_delta", contentIndex, delta, partial: { content: calls } } });
  const emit = (index: number, type: string, isError = false) => receive({
    type, toolCallId: calls[index]!.id, toolName: calls[index]!.name, isError,
    result: { content: [{ text: "合成私密结果" }] },
  });
  delta(0, "甲"); delta(1, "private"); delta(0, "ab"); delta(1, "乙");
  emit(1, "tool_execution_start"); emit(0, "tool_execution_start");
  emit(1, "tool_execution_update"); emit(0, "tool_execution_end", true);
  emit(1, "tool_execution_end");
  delta(0, "字");
  const trace = (id: string) => seen.filter(x => x.toolCallId === id).map(x => [x.state, x.summary]);
  expect(trace("read-1")).toEqual([
    ["arguments", "读取文件 · 接收参数 3 字节"], ["arguments", "读取文件 · 接收参数 5 字节"],
    ["running", "读取文件 · 处理中"], ["failed", "读取文件 · 失败"], ["arguments", "读取文件 · 接收参数 3 字节"],
  ]);
  expect(trace("write-2")).toEqual([
    ["arguments", "写入文件 · 接收参数 7 字节"], ["arguments", "写入文件 · 接收参数 10 字节"],
    ["running", "写入文件 · 处理中"], ["progress", "写入文件 · 更新中"], ["completed", "写入文件 · 完成"],
  ]);
  expect(seen).toHaveLength(10);
  expect(JSON.stringify(seen)).not.toMatch(/private|甲|乙|合成私密结果/);
});

test("bind each approval to its live call and revoke only that call", async () => {
  const shown: (string | undefined)[] = [];
  const queue = new ApprovalQueue(60000, row => shown.push(row?.toolCallId));
  const other = new ApprovalQueue(60000, () => {});
  const first = new AbortController(), second = new AbortController(), late = new AbortController();
  const a = queue.ask("write one.txt", "sdk-a", first.signal);
  const id = queue.pending!.call;
  const b = queue.ask("write one.txt", "sdk-b", second.signal);
  const c = queue.ask("write one.txt", "sdk-c", late.signal);
  const foreign = other.ask("write one.txt", "sdk-a");
  expect(shown).toEqual(["sdk-a"]);
  expect(queue.decide("sdk-b", "once")).toBe(false);
  expect(queue.decide(other.pending!.call, "once")).toBe(false);
  expect(queue.decide(id, "session")).toBe(false);
  expect(await queue.ask("write one.txt", "sdk-a")).toBe("deny");
  late.abort();
  expect(await c).toBe("deny");
  expect(queue.pending?.call).toBe(id);
  first.abort();
  expect(await a).toBe("deny");
  expect(shown).toEqual(["sdk-a", "sdk-b"]);
  expect(queue.decide(id, "once")).toBe(false);
  expect(first.signal.aborted && !second.signal.aborted).toBe(true);
  expect(queue.decide(queue.pending!.call, "deny")).toBe(true);
  expect(await b).toBe("deny");
  expect(shown).toEqual(["sdk-a", "sdk-b", undefined]);
  other.close();
  expect(await foreign).toBe("deny");
});

test("reject expired approvals even before the timer runs", async () => {
  const queue = new ApprovalQueue(1, () => {});
  const answer = queue.ask("read one.txt", "sdk-a");
  const waiting = queue.ask("read one.txt", "sdk-b");
  const { expires, call } = queue.pending!;
  while (Date.now() <= expires) { /* do not yield to the cleanup timer */ }
  expect(queue.decide(call, "once")).toBe(false);
  expect(queue.pending?.toolCallId).toBe("sdk-b");
  expect(queue.pending!.expires).toBeGreaterThan(expires);
  expect(queue.decide(call, "once")).toBe(false);
  queue.close();
  expect(await waiting).toBe("deny");
  expect(queue.pending).toBeUndefined();
  expect(await answer).toBe("deny");
});

test("invalidate an outstanding target check when its call closes", async () => {
  const root = mkdtempSync(join(tmpdir(), "approval-"));
  const tool = { name: "glob", execute: async () => {} }, names = () => [tool.name];
  const session: ProjectSession = {
    agent: {}, getToolByName: () => undefined, getAllToolNames: names, getActiveToolNames: names,
    getEnabledToolNames: names, getMountedToolCommandNames: () => [], setActiveToolsByName: async () => {},
    clearPendingInvokers() {}, peekQueueInvoker() {}, peekPendingInvoker() {}, skills: [],
  };
  const guard = guardProjectTools(session, root, names(), {
    get read(): never { throw Error("unexpected read"); },
    agent: root, journal: "", current: () => true, artifact: () => false, shellRead: false, confirm: async () => false,
  });
  try {
    const id = "live";
    const controller = new AbortController();
    const prepare = async (id: string) => {
      expect(await session.agent.beforeToolCall!({ tool, args: {}, toolCall: { id } }, controller.signal)).toBeUndefined();
      const check = guard.approval(id)!;
      expect(await check.validate()).toBe(true);
      return check;
    };
    const completed = await prepare(id);
    const checking = completed.validate();
    guard.finished(id, true);
    const closed = await checking;
    const cancelled = (await prepare("cancelled")).validate();
    controller.abort();
    const aborted = await cancelled;
    const signal = new AbortController().signal;
    expect(await guard.sideTool("side", tool, {}, signal)).toBe(true);
    await session.agent.beforeToolCall!({ tool, args: {}, toolCall: { id: "next" } }, signal);
    const revoked = guard.approval("next")!.validate();
    const side = guard.sideTool("side-next", tool, {}, signal);
    await guard.revoke();
    expect({ closed, aborted, revoked: await revoked, side: await side })
      .toEqual({ closed: false, aborted: false, revoked: false, side: false });
    expect(await completed.validate()).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
