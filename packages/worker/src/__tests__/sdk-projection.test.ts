import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { UiRequestBody } from "@omp-bot/protocol";
import { ApprovalScope } from "../adapter/approval-scope.ts";
import { assistantError, redactSdkText, SessionEvents } from "../adapter/session-events.ts";
import { createProtocolUiContext } from "../adapter/ui-bridge.ts";

type Update = Extract<Parameters<SessionEvents["map"]>[0], { type: "message_update" }>;
type AssistantMessage = Extract<Update["assistantMessageEvent"], { type: "thinking_start" }>["partial"];

function inTemp(run: (cwd: string) => void): void {
  const cwd = mkdtempSync(join(tmpdir(), "omp-worker-"));
  try { run(cwd); } finally { rmSync(cwd, { recursive: true, force: true }); }
}

/** 提供真实实例绑定，使这些断言确实经过有身份的桌面答复分支。 */
function bindApprovalCase(ui: Parameters<ApprovalScope["bind"]>[1], name: string, args: Record<string, unknown> = {}, intent?: string) {
  type Prompt = Parameters<NonNullable<typeof ui.approve>>[0];
  let next: Prompt;
  const tool = { name, execute: async (_id: string, _args: Record<string, unknown>) => ui.approve?.(next) };
  const session = { sessionId: "approval-projection", sessionManager: { getCwd: () => "." }, getToolByName: () => tool,
    messages: [] as unknown[] };
  const scope = new ApprovalScope();
  scope.bind(session as unknown as Parameters<ApprovalScope["bind"]>[0], ui,
    [tool as unknown as Parameters<ApprovalScope["bind"]>[2][number]]);
  return (prompt: Prompt) => {
    next = prompt;
    const id = crypto.randomUUID();
    if (intent) session.messages[0] = { role: "assistant", content: [{ type: "toolCall", id, intent }] };
    return tool.execute(id, args);
  };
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

  it("每次审批只接受当前请求提供的选项，取消和伪造的跨会话授权均不生效", async () => {
    const responses = [
      { cancelled: false, value: "本会话允许本次文件（同等或更低权限）" },
      { cancelled: false, value: "Always Approve File" },
      { cancelled: false, value: { grant: "target", always: true } },
      { cancelled: true, value: "仅允许这一次" },
      { cancelled: false, value: "仅允许这一次" },
    ];
    const ui = createProtocolUiContext(async () => responses.shift()!, text => text);
    const approve = bindApprovalCase(ui, "write", { path: "log.txt" });
    const prompt = { full: "Allow tool: write\nPath: log.txt", compact: "写入" };
    // 即使来的是允许选项，在工具调用之外也不能开出授权或消费 UI 答复。
    expect(await ui.approve?.(prompt)).toBe("deny");
    expect(responses).toHaveLength(5);
    expect(await approve(prompt)).toBe("deny");
    const withGrant = {
      ...prompt, grants: [{ scope: "target" as const, label: "Approve File", alwaysLabel: "Always Approve File" }],
    };
    expect(await approve(withGrant)).toBe("deny");
    expect(await approve(withGrant)).toBe("deny");
    expect(await approve(withGrant)).toBe("deny");
    expect(await approve(withGrant)).toBe("once");
  });

  it("文件三种时效都只针对当前目标，不把目录选项或伪造的工具级授权交给 SDK", async () => {
    const responses = ["本次会话中始终允许", "始终允许", "拒绝", "本会话允许 bash 的同权限调用（不限本次参数）"];
    const ui = createProtocolUiContext(async request => {
      expect(request.options).toEqual(["仅允许这一次", "本次会话中始终允许", "始终允许", "拒绝"]);
      expect(request.meta).toMatchObject({ scopes: ["once", "session", "always", "deny"], alternative: true,
        target: "~/[REDACTED]/notes.txt" });
      expect(JSON.stringify(request)).not.toContain("隐私目录");
      return { cancelled: false, value: responses.shift() };
    }, text => text.replaceAll("隐私目录", "[REDACTED]"));
    const file = {
      full: "Allow tool: write\nPath: ~/隐私目录/notes.txt",
      compact: "写入",
      grants: [
        { scope: "folder" as const, label: "Approve Directory: ~/隐私目录", alwaysLabel: "Always Approve Directory: ~/隐私目录" },
        { scope: "target" as const, label: "Approve File", alwaysLabel: "Always Approve File" },
      ],
    };
    const approve = bindApprovalCase(ui, "write", { path: "~/隐私目录/notes.txt" });
    expect(await approve(file)).toEqual({ grant: "target", always: false });
    expect(await approve(file)).toEqual({ grant: "target", always: true });
    expect(await approve(file)).toBe("deny");
    expect(await approve(file)).toBe("deny");
  });

  it("强制逐次确认不能伪造长期授权，仍允许拒绝并提供说明", async () => {
    const ui = createProtocolUiContext(async request => {
      expect(request.options).toEqual(["仅允许这一次", "拒绝"]);
      expect(request.meta).toMatchObject({ scopes: ["once", "deny"], alternative: true });
      return { cancelled: false, value: "始终允许" };
    }, text => text);
    const approve = bindApprovalCase(ui, "bash", { command: "printf ok" });
    expect(await approve({ full: "Allow tool: bash\nCommand: printf ok", compact: "命令" })).toBe("deny");
  });

  it("审批使用非中文意图拟题，但回显的审批目标仍是实际命令", async () => {
    const requests: UiRequestBody[] = [];
    const ui = createProtocolUiContext(async request => {
      requests.push(request);
      return { cancelled: false, value: "仅允许这一次" };
    }, text => text);
    const command = "printf ok";
    const approve = bindApprovalCase(ui, "bash", { command }, "Check the command output?");
    expect(await approve({ full: `Allow tool: bash\nCommand: ${command}`, compact: "执行" })).toBe("once");
    expect(requests[0]).toMatchObject({ title: "允许 Check the command output？", meta: { command, target: command } });
  });

  it("审批只翻译标题字段，不改写同名的命令行或文件正文", async () => {
    const ui = createProtocolUiContext(async request => {
      expect(request.message).toBe("路径：log.txt\n写入内容：\nCommand: text\nPath: foo");
      return { cancelled: true };
    }, text => text);
    const approve = bindApprovalCase(ui, "write", { path: "log.txt" });
    await approve({ full: "Allow tool: write\nPath: log.txt\nContent:\nCommand: text\nPath: foo", compact: "写入" });
  });

  it("移除目录授权附录，保留正文中的同名行", async () => {
    const messages: (string | undefined)[] = [];
    const ui = createProtocolUiContext(async request => {
      messages.push(request.message);
      return { cancelled: true };
    }, text => text);
    const write = bindApprovalCase(ui, "write", { path: "src/a" });
    await write({ compact: "写入", grants: [
      { scope: "folder", label: "Approve Directory: src", alwaysLabel: "Always Approve Directory: src" },
      { scope: "target", label: "Approve File", alwaysLabel: "Always Approve File" },
    ], full: "Allow tool: write\nPath: src/a\nContent:\nFolder: orig\nFolder: src — 2 entries (1 folder, 1 file)\n  - a\n  … 1 more" });
    const evalTool = bindApprovalCase(ui, "eval", { language: "js", code: "print(42)" });
    await evalTool({ compact: "计算", full: "Allow tool: eval\nLanguage: javascript\nCode:\nprint(42)" });
    expect(messages).toEqual([
      "路径：src/a\n写入内容：\nFolder: orig",
      "语言：javascript\n代码：\nprint(42)",
    ]);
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
