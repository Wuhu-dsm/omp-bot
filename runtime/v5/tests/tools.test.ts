import { expect, test } from "bun:test";
import { toolInventory, type ToolInventorySession } from "../../omp-adapter/src/project-tools.ts";
import { ApprovalQueue } from "../runner/approvals.ts";
import { toolEvents, type Progress } from "../../omp-adapter/src/tool-events.ts";

test("isolate interleaved tool argument byte counts and public outcomes", () => {
  const seen: Progress[] = [];
  const calls = [
    { id: "read-1", name: "read" }, { id: "todo-2", name: "todo" },
    { id: "denied-3", name: "write" }, { id: "unregistered-4", name: "private-model-name" },
  ];
  const active = new Set(["read", "todo", "write"]);
  const denied = new Set(["denied-3"]);
  const receive = toolEvents(event => seen.push(event), name => active.has(name), id => denied.delete(id));
  const delta = (contentIndex: number, delta: string) => receive({ type: "message_update",
    assistantMessageEvent: { type: "toolcall_delta", contentIndex, delta, partial: { content: calls } } });
  const result = { content: [{ text: "file not found: 合成私密结果" }], details: {} };
  const emit = (index: number, type: string, isError = false) => receive({
    type, toolCallId: calls[index]!.id, toolName: calls[index]!.name, isError,
    result,
  });
  delta(0, "甲"); delta(1, "private"); delta(0, "ab"); delta(1, "乙");
  emit(1, "tool_execution_start"); emit(0, "tool_execution_start");
  emit(1, "tool_execution_update"); emit(0, "tool_execution_end", true);
  emit(1, "tool_execution_end");
  delta(0, "字");
  emit(2, "tool_execution_end", true);
  emit(3, "tool_execution_end", true);
  const trace = (id: string) => seen.filter(x => x.toolCallId === id).map(x => [x.tool, x.state, x.summary]);
  expect(trace("read-1")).toEqual([
    ["read", "arguments", "read · 接收参数 3 字节"], ["read", "arguments", "read · 接收参数 5 字节"],
    ["read", "running", "read · 处理中"], ["read", "failed", "read · 失败"], ["read", "arguments", "read · 接收参数 3 字节"],
  ]);
  expect(trace("todo-2")).toEqual([
    ["todo", "arguments", "todo · 接收参数 7 字节"], ["todo", "arguments", "todo · 接收参数 10 字节"],
    ["todo", "running", "todo · 处理中"], ["todo", "progress", "todo · 更新中"], ["todo", "completed", "todo · 完成"],
  ]);
  expect(trace("denied-3")).toEqual([["write", "blocked", "write · 已拒绝"]]);
  expect(trace("unregistered-4")).toEqual([["tool", "failed", "工具 · 失败"]]);
  expect(seen).toHaveLength(12);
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

test("bind each SDK grant choice to the originating approval", async () => {
  const queue = new ApprovalQueue(5000, () => {});
  const grants = [{ label: "Approve File", decision: "1", alwaysLabel: "Always Approve File", alwaysDecision: "3" }];
  const a = queue.ask("read one.txt", "sdk-a", undefined, false, grants);
  const id = queue.pending!.call;
  const b = queue.ask("read two.txt", "sdk-b");
  try {
    expect(queue.pending?.grants).toEqual(grants);
    expect(queue.decide(id, "0")).toBe(false);
    expect(queue.decide("sdk-b", "3")).toBe(false);
    expect(queue.pending?.call).toBe(id);
    expect(queue.decide(id, "3")).toBe(true);
    expect(await a).toBe("3");
    expect(queue.pending?.toolCallId).toBe("sdk-b");
    expect(queue.decide(id, "3")).toBe(false);
    expect(queue.decide(queue.pending!.call, "3")).toBe(false);
  } finally { queue.close(); }
  expect(await b).toBe("deny");
});

test("reject expired approvals even before the timer runs", async () => {
  const queue = new ApprovalQueue(1, () => {});
  const answer = queue.ask("read one.txt", "sdk-a", undefined, false, [
    { label: "Approve File", decision: "0", alwaysLabel: "Always Approve File", alwaysDecision: "1" },
  ]);
  const waiting = queue.ask("read one.txt", "sdk-b");
  const { expires, call } = queue.pending!;
  while (Date.now() <= expires) { /* do not yield to the cleanup timer */ }
  expect(queue.decide(call, "0")).toBe(false);
  expect(queue.pending?.toolCallId).toBe("sdk-b");
  expect(queue.pending!.expires).toBeGreaterThan(expires);
  expect(queue.decide(call, "once")).toBe(false);
  queue.close();
  expect(await waiting).toBe("deny");
  expect(queue.pending).toBeUndefined();
  expect(await answer).toBe("deny");
});

test("read the live SDK tool inventory from the session", () => {
  const session: ToolInventorySession = {
    getAllToolNames: () => ["read", "grep", "glob", "edit"],
    getActiveToolNames: () => ["read", "grep"],
    getEnabledToolNames: () => ["read", "grep", "glob"],
    getMountedToolCommandNames: () => ["review"],
  };
  expect(toolInventory(session)).toEqual({
    registered: ["read", "grep", "glob", "edit"],
    active: ["read", "grep"],
    enabled: ["read", "grep", "glob"],
    mounted: ["review"],
  });
});
