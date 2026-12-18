import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { UiRequestBody } from "@omp-bot/protocol";
import { assistantError, redactSdkText, SessionEvents } from "../adapter/session-events.ts";
import { createProtocolUiContext } from "../adapter/ui-bridge.ts";

type Update = Extract<Parameters<SessionEvents["map"]>[0], { type: "message_update" }>;
type AssistantMessage = Extract<Update["assistantMessageEvent"], { type: "thinking_start" }>["partial"];

function inTemp(run: (cwd: string) => void): void {
  const cwd = mkdtempSync(join(tmpdir(), "omp-worker-"));
  try { run(cwd); } finally { rmSync(cwd, { recursive: true, force: true }); }
}

describe("SDK 桌面投影", () => {
  it("仅投影公开思考，结束保留完整快照和迟到的类型，叙述归正文", () => {
    const api = new SessionEvents(".");
    const thought = { type: "thinking" as const, thinking: "公开摘要", thinkingSignature: "内部签名" };
    const hidden = { type: "redactedThinking" as const, data: "不可见密文" };
    const narration = { ...thought, thinking: "用户说明", narration: true };
    const message: AssistantMessage = {
      role: "assistant", content: [hidden, thought, narration], api: "openai-responses", provider: "openai",
      model: "fixture", stopReason: "stop", timestamp: 1, duration: 63.5,
      usage: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 3,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    };
    const frame = (type: "thinking_start" | "thinking_end", block: AssistantMessage["content"][number], content = "") => {
      const partial = { ...message, content: [hidden, block] };
      return api.map({ type: "message_update", message: partial, assistantMessageEvent: { type, partial, contentIndex: 1, content } });
    };
    expect(frame("thinking_start", hidden)).toBeUndefined();
    expect(frame("thinking_end", hidden, "不可见密文")).toBeUndefined();
    expect(frame("thinking_start", thought)).toMatchObject({ deltaKind: "thinking", thinkingId: 1, delta: undefined });
    const late = frame("thinking_end", { ...thought, summary: true });
    expect(late).toMatchObject({ deltaKind: "thinking_end", thinkingSummary: true, thinkingId: 1, delta: "公开摘要" });
    expect(frame("thinking_end", narration)).toMatchObject({ deltaKind: "text", delta: "用户说明" });
    const end = api.map({ type: "message_end", message });
    expect(end?.payload).toMatchObject({ text: "用户说明", usage: { input: 1, output: 2, durationMs: 63.5 } });
    expect(JSON.stringify([late, end])).not.toMatch(/内部签名|不可见密文/);
  });

  it("纯工具消息保留模型耗时，不能用首字耗时或完成时间代替缺失计量", () => {
    const api = new SessionEvents(".");
    const message: AssistantMessage = {
      role: "assistant", content: [{ type: "toolCall", id: "a", name: "read", arguments: {} }],
      api: "openai-responses", provider: "openai", model: "fixture", stopReason: "toolUse",
      timestamp: 1000, completedAt: 8000, ttft: 200, duration: 45.5,
      usage: { input: 10, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 12,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    };
    const project = (duration?: number, output = message.usage.output) => api.map({ type: "message_end",
      message: { ...message, duration, usage: { ...message.usage, output } } })?.payload;
    expect(project(message.duration)).toEqual({ text: "", toolUse: true, usage: { input: 10, output: 2, durationMs: 45.5, cost: 0 } });
    for (const duration of [undefined, 0, -10, Infinity, NaN]) {
      expect(project(duration)).toEqual({ text: "", toolUse: true, usage: { input: 10, output: 2, cost: 0 } });
    }
    expect(project(message.duration, -1)).toEqual({ text: "", toolUse: true });
  });

  it("区分无工具调用的正文结束与带工具调用的中间消息，异常结束不误标为终态正文", () => {
    const api = new SessionEvents(".");
    const base: AssistantMessage = {
      role: "assistant", content: [{ type: "text", text: "已完成修改" }],
      api: "openai-responses", provider: "openai", model: "fixture", stopReason: "stop", timestamp: 1,
      usage: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 3,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    };
    expect(api.map({ type: "message_end", message: base })?.payload).toMatchObject({ text: "已完成修改", toolUse: false });
    expect(api.map({ type: "message_end", message: { ...base, stopReason: "length" } })?.payload).toMatchObject({ toolUse: false });
    expect(api.map({ type: "message_end", message: {
      ...base, stopReason: "stop", content: [{ type: "text", text: "过渡说明" }, { type: "toolCall", id: "c1", name: "edit", arguments: {} }],
    } })?.payload).toMatchObject({ text: "过渡说明", toolUse: true });
    expect(api.map({ type: "message_end", message: { ...base, stopReason: "toolUse" } })?.payload).toMatchObject({ toolUse: true });
    expect(api.map({ type: "message_end", message: { ...base, stopReason: "error", errorMessage: "限流" } })?.payload)
      .not.toHaveProperty("toolUse");
    expect(api.map({ type: "message_end", message: { ...base, stopReason: "aborted" } })?.payload)
      .not.toHaveProperty("toolUse");
  });

  it("用实际选择值、隐藏字段和自填答案提交 SDK 表单", async () => {
    const replies: UiRequestBody[] = [];
    const ui = createProtocolUiContext(async request => {
      replies.push(request);
      return { cancelled: false, value: { answers: [["标签二"], ["标签甲", "自填"], []] } };
    }, text => text);
    const result = await ui.formDialog?.(`<form>
      <input type="hidden" name="source" value="local">
      <fieldset><legend>选择其一</legend>
        <label><input type="radio" name="engine" value="a" checked> 标签一</label>
        <label><input type="radio" name="engine" value="b"> 标签二</label>
      </fieldset>
      <fieldset><legend>可多选</legend>
        <label><input type="checkbox" name="flags" value="x"> 标签甲</label>
        <label><input type="checkbox" name="flags" value="y"> 标签乙</label>
      </fieldset>
      <label>补充 <textarea name="comment">默认值</textarea></label>
    </form>`);
    expect(replies[0]?.method).toBe("form");
    expect(replies[0]?.message).toBeUndefined();
    expect(replies[0]?.meta?.questions?.[0]).toMatchObject({ title: "选择其一", recommended: 0 });
    expect(replies[0]?.meta?.questions?.[1]).toMatchObject({ title: "可多选", multi: true, custom: true });
    expect(result).toEqual({ data: { source: "local", engine: "b", flags: ["x", "自填"] } });
  });

  it("写入和范围读取分别保留调用时版本，不能将磁盘新版本当作读结果", () => inTemp(cwd => {
    const path = join(cwd, "notes.txt");
    const events = new SessionEvents(cwd);
    writeFileSync(path, "甲\n原文\n末行\n");
    events.map({ type: "tool_execution_start", toolCallId: "w", toolName: "write", args: { path: "notes.txt" } });
    writeFileSync(path, "甲\n新文\n末行\n");
    const write = events.map({ type: "tool_execution_end", toolCallId: "w", toolName: "write",
      result: { details: { resolvedPath: path } } });
    expect(write?.payload).toMatchObject({ snapshot: { path, before: "甲\n原文\n末行\n", text: "甲\n新文\n末行\n" } });
    const readEvent = { type: "tool_execution_end", toolCallId: "r", toolName: "read", result: { details: {
      resolvedPath: path, displayContent: { text: "新文", startLine: 2, lineNumbers: [2] },
    } } } as const;
    expect(events.map(readEvent)?.payload).toMatchObject({ snapshot: { path, text: "甲\n新文\n末行\n", start: 2, end: 2 } });
    const page = { ...readEvent, result: { details: {
      meta: { source: { type: "path", value: path }, pagedSource: true },
      displayContent: readEvent.result.details.displayContent,
    } } };
    expect(events.map(page)?.payload).toMatchObject({ snapshot: { path, start: 2, end: 2 } });
    writeFileSync(path, "甲\n另一版\n末行\n");
    const changed = events.map(readEvent)?.payload;
    expect(changed).not.toHaveProperty("snapshot");
    expect(changed).toMatchObject({ rangeIssue: "unverified", text: "新文" });
  }));

  it("批量编辑逐文件核验与脱敏，共享同一快照上限，跳过失败、裁剪和过大项", () => inTemp(cwd => {
    const a = join(cwd, "a"), b = join(cwd, "b");
    const event = new SessionEvents(cwd).map({ type: "tool_execution_end", toolName: "edit", toolCallId: "batch",
      result: { details: { perFileResults: [
        { path: a, oldText: "password=secret", newText: "新内容" },
        { path: b, oldText: "未修改", newText: "失败", isError: true },
        { path: b, oldText: "未修改", newText: "不完整", snapshotsPruned: true },
        { path: b, oldText: "", newText: "x".repeat(256 * 1024) },
        { path: b, op: "delete", oldText: "已删除" },
      ] } } });
    expect(event?.payload).toMatchObject({ snapshots: [
      { path: a, before: "password=[REDACTED]", text: "新内容" },
      { path: b, before: "已删除", text: "" },
    ] });
  }));

  it("全文上限含边界，超限提示与明确的摘要区分", () => inTemp(cwd => {
    const path = join(cwd, "large.txt");
    const events = new SessionEvents(cwd);
    const limit = 256 * 1024;
    const read = (fileSize: number, summary = false) => events.map({
      type: "tool_execution_end", toolName: "read", toolCallId: "r",
      result: { details: { resolvedPath: path, fileSize, displayContent: { text: "A", startLine: 1 },
        summary: summary ? { lines: 1, elidedSpans: 1, elidedLines: 1 } : undefined } },
    })?.payload;
    writeFileSync(path, "A\n" + "B".repeat(limit - 2));
    expect(read(limit)).toMatchObject({ snapshot: { path, start: 1, end: 1 } });
    writeFileSync(path, "A\n" + "B".repeat(limit - 1));
    expect(read(limit + 1)).toMatchObject({ rangeIssue: { limitBytes: limit }, text: "A" });
    expect(read(limit + 1, true)).toMatchObject({ rangeIssue: "summary" });
  }));

  it("运行恢复不重复开启对话，工具参数中的凭证不会进入管道", async () => {
    const events = new SessionEvents(process.cwd());
    expect(events.map({ type: "agent_start" })).toMatchObject({ type: "agent_start" });
    const settled = events.settled;
    expect(events.map({ type: "agent_pause", messages: [], yielded: true, awaiting: true })).toBeUndefined();
    expect(events.map({ type: "agent_start" })).toBeUndefined();
    expect(events.map({ type: "tool_execution_start", toolCallId: "c", toolName: "bash",
      args: { command: "echo api_key=fake-value", env: { password: "another-value" } } })?.payload)
      .toEqual({ command: "echo api_key=[REDACTED]", env: { password: "[REDACTED]" } });
    expect(events.settled).toBe(settled);
    expect(events.map({ type: "agent_end", messages: [] })).toMatchObject({ type: "agent_end" });
    await settled;
    expect(events.active).toBe(false);
  });

  it("审批被拒绝与命令实际输出同名文字是两种结果", () => {
    const events = new SessionEvents(process.cwd());
    const text = "Tool call denied by user: bash";
    const end = { type: "tool_execution_end", toolCallId: "b", toolName: "bash",
      result: { content: [{ type: "text", text }] } } as const;
    expect(events.map({ ...end, isError: true })?.payload).toEqual({ denied: true });
    expect(events.map({ ...end, isError: false })?.payload).toMatchObject({ text });
  });

  it("模型错误保留英文首行和状态码，不带凭证、响应体或堆栈", () => {
    expect(assistantError("429 Rate limit exceeded (type=rate_limit_error)\n    at send()", redactSdkText))
      .toBe("模型请求失败：429 Rate limit exceeded");
    expect(assistantError("Invalid api_key=test-value", redactSdkText)).toBe("模型请求失败：Invalid api_key=[REDACTED]");
    expect(assistantError('502 {"error":"internal"}', redactSdkText)).toBe("模型请求失败（502）");
    expect(assistantError("<html>Internal error</html>", redactSdkText)).toBe("模型请求失败");
    expect(assistantError("请求超时", redactSdkText)).toBe("模型请求失败：请求超时");
    expect(assistantError(undefined, redactSdkText)).toBe("模型请求失败");
  });

  it("工具意图独立于执行参数脱敏，不把摘要混入命令", () => {
    const events = new SessionEvents(process.cwd());
    const start = events.map({ type: "tool_execution_start", toolCallId: "b", toolName: "bash",
      intent: "检查 api_key=test-value", args: { command: "printf ok" } });
    expect(start?.intent).toBe("检查 api_key=[REDACTED]");
    expect(start?.payload).toEqual({ command: "printf ok" });
  });
  it("流式命令保留输出且不推测退出码；结束时保留真实的 0", () => {
    const events = new SessionEvents(process.cwd());
    const update = events.map({ type: "tool_execution_update", toolCallId: "b", toolName: "bash", args: {},
      partialResult: { content: [{ type: "text", text: "第一行\r第二行" }] } });
    expect(update).toMatchObject({ toolCallId: "b", payload: { text: "第一行\r第二行" } });
    expect(update?.payload).not.toHaveProperty("exitCode", expect.any(Number));
    expect(events.map({ type: "tool_execution_end", toolCallId: "b", toolName: "bash", result: { details: { exitCode: 0 } } }))
      .toMatchObject({ toolCallId: "b", payload: { exitCode: 0 } });
  });

  it("超长工具输出会被截断到安全上限并附带中文说明，避免击穿 16 MiB 单帧上限", () => {
    const events = new SessionEvents(process.cwd());
    const huge = "x".repeat(2 * 1024 * 1024 + 500);
    const mapped = events.map({
      type: "tool_execution_end", toolCallId: "big", toolName: "bash",
      result: { content: [{ type: "text", text: huge }] },
    });
    const text = (mapped?.payload as { text?: string } | undefined)?.text ?? "";
    expect(text.length).toBeLessThan(huge.length);
    expect(text).toContain("输出过长，已截断");
  });
});
