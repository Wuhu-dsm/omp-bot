/** M3-S1 底座原语单测：并发审批元数据、嵌套子工具观察、缓存保活/压缩映射、额度回退确认与活会话无损分支。 */
import { describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { SessionManager } from "@oh-my-pi/pi-coding-agent";
type EvalPreludeDefinition = ReturnType<AgentSession["getEvalPreludes"]>[number];
import type { EventBody, UiRequestBody, UiResponseBody } from "@omp-bot/protocol";
import { ApprovalScope } from "./approval-scope.ts";
import { cloneLiveBranch, DesktopRecording } from "./desktop-history.ts";
import { JobHistory } from "./job-history.ts";
import { createNestedToolObserver } from "./nested-tools.ts";
import { SessionEvents } from "./session-events.ts";
import { createProtocolUiContext } from "./ui-bridge.ts";
import { bindUsageFallbackConfirmer } from "./usage-fallback.ts";

describe("M3-S1 Worker 底座原语", () => {
  test("bindUsageFallbackConfirmer 映射为 3 项中文确认，绝不静默切换模型", async () => {
    let confirmer: ((info: { from: string; to: string; remainingPercent?: number }, signal?: AbortSignal) => Promise<boolean>) | undefined;
    const fakeSession = {
      setUsageFallbackConfirmer(fn: typeof confirmer) { confirmer = fn; },
    } as unknown as AgentSession;
    const sent: UiRequestBody[] = [];
    let nextResponse: UiResponseBody = { cancelled: false, value: "本轮切换到备用模型继续" };
    let stopped = 0;

    bindUsageFallbackConfirmer(
      fakeSession,
      async (req) => { sent.push(req); return nextResponse; },
      (text) => text,
      () => { stopped += 1; },
    );
    expect(confirmer).toBeDefined();

    const approved = await confirmer!({ from: "claude-opus-4", to: "claude-sonnet-4", remainingPercent: 8.4 });
    expect(approved).toBe(true);
    expect(stopped).toBe(0);
    expect(sent[0]).toMatchObject({
      method: "select",
      options: ["本轮切换到备用模型继续", "保持原模型继续", "停止本轮"],
      meta: {
        kind: "usage_fallback",
        usageFallback: {
          currentModel: "claude-opus-4",
          fallbackModel: "claude-sonnet-4",
        },
      },
    });
    expect(sent[0]?.meta?.usageFallback?.reason).toContain("8%");

    nextResponse = { cancelled: false, value: "保持原模型继续" };
    expect(await confirmer!({ from: "a", to: "b" })).toBe(false);
    expect(stopped).toBe(0);

    nextResponse = { cancelled: false, value: "停止本轮" };
    expect(await confirmer!({ from: "a", to: "b" })).toBe(false);
    expect(stopped).toBe(1);

    nextResponse = { cancelled: true };
    expect(await confirmer!({ from: "a", to: "b" })).toBe(false);
  });

  test("SessionEvents 正确投影 cache_warming 与 auto_compaction_end，忽略已中止或跳过的压缩", () => {
    const mapper = new SessionEvents(process.cwd());
    expect(mapper.map({ type: "cache_warming_start" } as never)).toEqual({
      type: "cache_warming",
      cacheWarming: { phase: "start" },
    });
    expect(mapper.map({ type: "cache_warming_end" } as never)).toEqual({
      type: "cache_warming",
      cacheWarming: { phase: "end" },
    });
    expect(mapper.map({
      type: "auto_compaction_end",
      action: "context_limit",
      aborted: false,
      skipped: false,
      result: { tokensBefore: 128400 },
    } as never)).toEqual({
      type: "compaction",
      compaction: { tokensBefore: 128400, reason: "context_limit" },
    });
    expect(mapper.map({
      type: "auto_compaction_end",
      action: "context_limit",
      aborted: true,
      skipped: false,
      result: { tokensBefore: 128400 },
    } as never)).toBeUndefined();
    expect(mapper.map({
      type: "auto_compaction_end",
      action: "context_limit",
      aborted: false,
      skipped: true,
      result: { tokensBefore: 128400 },
    } as never)).toBeUndefined();
  });

  test("ApprovalScope + NestedToolObserver 投影嵌套工具与 Eval prelude（跳过 computer），且 UI Bridge 透传审批和提问元数据", async () => {
    const events: EventBody[] = [];
    const requests: UiRequestBody[] = [];
    let computerInvoked = 0;

    const ui = createProtocolUiContext(async (req) => {
      requests.push(req);
      return req.method === "form"
        ? { cancelled: false, value: { answers: [["方案 A"]] } }
        : { cancelled: false, value: "仅允许这一次" };
    }, (text) => text);

    const browserPrelude: EvalPreludeDefinition = {
      name: "browser",
      documentation: "浏览器",
      javascript: "",
      python: "",
      exports: ["browser"],
      describeCall: () => ({ call: "打开页面 https://example.com" }),
      invoke: async () => ({ content: [{ type: "text", text: "页面已打开" }], details: {} }),
    };
    const computerPrelude: EvalPreludeDefinition = {
      name: "computer",
      documentation: "电脑",
      javascript: "",
      python: "",
      exports: ["computer"],
      invoke: async () => {
        computerInvoked += 1;
        return { content: [{ type: "text", text: "ok" }], details: {} };
      },
    };

    let approvalDecision: unknown;
    const innerTool: Record<string, unknown> = {
      name: "bash",
      label: "Bash",
      description: "shell",
      parameters: {},
      execute: async () => {
        approvalDecision = await ui.approve!(
          { full: "Allow tool: bash\nCommand: echo hello", short: "bash", grants: [] } as never,
          { toolCallId: "child-bash-1", parentToolCallId: "eval-parent-1" } as never,
        );
        return { content: [{ type: "text", text: "hello" }], details: { exitCode: 0 } };
      },
    };
    const outerTool: Record<string, unknown> = {
      name: "eval",
      label: "Eval",
      description: "eval",
      parameters: {},
      execute: async (_id: string, _params: unknown, _sig: unknown, _upd: unknown, ctx: unknown) => {
        await (innerTool.execute as (...a: unknown[]) => Promise<unknown>)(
          "child-bash-1",
          { command: "echo hello" },
          undefined,
          undefined,
          { ...(ctx as object), parentToolCallId: "eval-parent-1" },
        );
        await browserPrelude.invoke!({ action: "goto" }, {
          session: {} as never,
          toolCallId: "prelude-browser-1",
          parentToolCallId: "eval-parent-1",
        });
        await computerPrelude.invoke!({ action: "click" }, {
          session: {} as never,
          toolCallId: "prelude-computer-1",
          parentToolCallId: "eval-parent-1",
        });
        return { content: [{ type: "text", text: "done" }], details: {} };
      },
    };
    const toolsByName = new Map<string, unknown>([["eval", outerTool], ["bash", innerTool]]);
    const fakeSession = {
      sessionId: "sess-nested-1",
      isDisposed: false,
      messages: [],
      sessionManager: { getCwd: () => process.cwd() },
      getToolByName: (name: string) => toolsByName.get(name),
      getEvalPreludes: () => [browserPrelude, computerPrelude],
    } as unknown as AgentSession;

    const observer = createNestedToolObserver(fakeSession, (event) => events.push(event));
    observer.bindPreludes(fakeSession);

    const scope = new ApprovalScope();
    scope.bind(fakeSession, ui, [outerTool as never, innerTool as never], undefined, observer);
    await (outerTool.execute as (...a: unknown[]) => Promise<unknown>)(
      "eval-parent-1", { code: "tool.bash()" }, undefined, undefined, { ui },
    );

    expect(approvalDecision).toBe("once");
    expect(computerInvoked).toBe(1);
    expect(events.map(e => ({ type: e.type, id: e.toolCallId, parent: e.parentToolCallId, name: e.toolName }))).toEqual([
      { type: "tool_start", id: "child-bash-1", parent: "eval-parent-1", name: "bash" },
      { type: "tool_end", id: "child-bash-1", parent: "eval-parent-1", name: "bash" },
      { type: "tool_start", id: "prelude-browser-1", parent: "eval-parent-1", name: "browser" },
      { type: "tool_end", id: "prelude-browser-1", parent: "eval-parent-1", name: "browser" },
    ]);
    expect(events[2]?.intent).toBe("打开页面 https://example.com");
    expect(requests[0]?.meta).toMatchObject({
      kind: "approval",
      toolCallId: "child-bash-1",
      parentToolCallId: "eval-parent-1",
    });

    await ui.formDialog!(
      '<form><fieldset><legend>选择策略</legend><label><input type="radio" name="strategy" value="a">方案 A</label><label><input type="radio" name="strategy" value="b">方案 B</label></fieldset></form>',
    );
    expect(requests[1]?.meta).toMatchObject({ kind: "ask", sourceLabel: "需要你的回答" });
    scope.dispose();
  });

  test("DesktopRecording 持久化嵌套工具与压缩分隔事件，且 cloneLiveBranch 不破坏原会话", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "omp-m3-s1-branch-"));
    try {
      const manager = SessionManager.create(tmpRoot, tmpRoot);
      const fakeSession = {
        sessionManager: manager,
        get sessionFile() { return manager.getSessionFile(); },
        getContextUsage: () => undefined,
      } as unknown as AgentSession;

      const rec = new DesktopRecording(fakeSession, 1000, "yolo", undefined);
      const userId = manager.appendMessage({
        role: "user",
        content: [{ type: "text", text: "分析构建脚本" }],
        timestamp: 1000,
      });
      rec.observe({ type: "message_end", role: "user", payload: { text: "分析构建脚本" } });
      rec.observe({ type: "tool_start", toolCallId: "eval-1", toolName: "eval", payload: { code: "tool.read()" } });
      rec.observe({ type: "tool_start", toolCallId: "read-1", parentToolCallId: "eval-1", toolName: "read", payload: { path: "a.ts" } });
      rec.observe({ type: "tool_end", toolCallId: "read-1", parentToolCallId: "eval-1", toolName: "read", payload: { text: "ok" } });
      rec.observe({ type: "tool_end", toolCallId: "eval-1", toolName: "eval", payload: { text: "done" } });
      rec.observe({ type: "compaction", compaction: { tokensBefore: 64000 } });
      manager.appendMessage({
        role: "assistant",
        content: [{ type: "text", text: "已完成第一轮分析" }],
        api: "openai-completions",
        provider: "mock",
        model: "mock-model",
        usage: {
          input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "stop",
        timestamp: 1500,
      });
      rec.observe({ type: "message_end", role: "assistant", payload: { text: "已完成第一轮分析" } });
      rec.observe({ type: "agent_end" });
      const finished = await rec.finish(false, new JobHistory(fakeSession));
      const settlementId = finished?.event.settlement?.settlementId;
      expect(settlementId).toBeTruthy();

      const originalFile = manager.getSessionFile();
      const originalId = manager.getSessionId();
      const originalLeaf = manager.getLeafId();
      const originalCount = manager.getEntries().length;

      // 模拟运行中第 2 轮已追加一条未结算用户消息，此时从第 1 轮执行活会话无损分支
      manager.appendMessage({
        role: "user",
        content: [{ type: "text", text: "第二轮正在执行中..." }],
        timestamp: 2000,
      });
      const leafDuringRun = manager.getLeafId();

      const cloned = await cloneLiveBranch(fakeSession, {
        anchorId: userId,
        settlementId,
        title: "分支 · 分析构建脚本",
      });

      expect(cloned.sessionId).not.toBe(originalId);
      expect(cloned.sessionPath).not.toBe(originalFile);
      expect(cloned.title).toBe("分支 · 分析构建脚本");
      expect(await Bun.file(cloned.sessionPath).exists()).toBe(true);

      // 原会话文件、ID、叶节点与进行中条目丝毫未变
      expect(manager.getSessionFile()).toBe(originalFile);
      expect(manager.getSessionId()).toBe(originalId);
      expect(manager.getLeafId()).toBe(leafDuringRun);
      expect(manager.getEntries().length).toBe(originalCount + 1);
      expect(originalLeaf).not.toBe(leafDuringRun);

      // 克隆出的新分支文件包含第 1 轮嵌套工具与压缩记录，不含第 2 轮未结算消息
      const raw = await fs.readFile(cloned.sessionPath, "utf-8");
      expect(raw).toContain("分支 · 分析构建脚本");
      expect(raw).toContain("read-1");
      expect(raw).toContain("compaction");
      expect(raw).not.toContain("第二轮正在执行中");
      await manager.close();
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
    }
  });
});
