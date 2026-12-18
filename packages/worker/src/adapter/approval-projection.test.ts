/** 经真实 SDK 审批入口验证命令、身份与授权范围的窗口投影。 */
import { describe, expect, it } from "bun:test";
import { buildApprovalPrompt, presentApproval, requestApproval } from "@oh-my-pi/pi-coding-agent/tools/approval";
import type { UiRequestBody } from "@omp-bot/protocol";
import { ApprovalScope } from "./approval-scope.ts";
import { createProtocolUiContext } from "./ui-bridge.ts";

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

describe("桌面审批投影", () => {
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

  it("优先展示 SDK 的完整命令并保留两层脱敏", async () => {
    const args = { command: "printf 'sdk-sensitive desktop-sensitive'\nprintf done" };
    const prompt = await buildApprovalPrompt({ name: "bash" }, args, {
      sanitizeText: text => text.replaceAll("sdk-sensitive", "[REDACTED]"),
    });
    const requests: UiRequestBody[] = [];
    const ui = createProtocolUiContext(async request => {
      requests.push(request);
      return { cancelled: true };
    }, text => text.replaceAll("desktop-sensitive", "[REDACTED]"));
    const approve = bindApprovalCase(ui, "bash", args);
    expect(await approve(prompt)).toBe("deny");
    const command = "printf '[REDACTED] [REDACTED]'\nprintf done";
    expect(requests[0]?.meta).toMatchObject({ command, target: command });
    expect(JSON.stringify(requests)).not.toMatch(/sdk-sensitive|desktop-sensitive/);
  });

  it("同文嵌套审批按原生 ID 分开，不把无 broker 的请求冒认成外层工具", async () => {
    const ready = Promise.withResolvers<void>();
    const pending: { /** 本条审批请求。 */ request: UiRequestBody; /** 仅答复本条请求。 */ respond(value: string): void }[] = [];
    const ui = createProtocolUiContext(request => {
      const answer = Promise.withResolvers<{ cancelled: false; value: string }>();
      pending.push({ request, respond: value => answer.resolve({ cancelled: false, value }) });
      if (pending.length === 3) ready.resolve();
      return answer.promise;
    }, text => text);
    const subject = { name: "prelude-fixture" };
    const tool = {
      name: "eval",
      execute: async (id: string) => {
        const prompt = await buildApprovalPrompt(subject, { action: "检查" });
        return Promise.all([
          presentApproval(ui, prompt, undefined, { toolCallId: "a", parentToolCallId: id }),
          presentApproval(ui, prompt, undefined, { toolCallId: "b", parentToolCallId: id }),
          requestApproval(ui, subject, { action: "检查" }, { broker: null }).then(result => result.answer),
        ]);
      },
    };
    const session = { sessionId: "approval-projection", sessionManager: { getCwd: () => "." }, getToolByName: () => tool };
    const scope = new ApprovalScope();
    scope.bind(session as unknown as Parameters<ApprovalScope["bind"]>[0], ui,
      [tool as unknown as Parameters<ApprovalScope["bind"]>[2][number]]);
    try {
      const decisions = tool.execute("outer");
      await Promise.race([ready.promise, decisions]);
      expect(pending.map(({ request }) => [request.meta?.toolCallId, request.meta?.parentToolCallId])).toEqual([
        ["a", "outer"], ["b", "outer"], [undefined, "outer"],
      ]);
      pending[1]!.respond("拒绝");
      pending[2]!.respond("始终允许");
      pending[0]!.respond("仅允许这一次");
      expect(await decisions).toEqual(["once", "deny", "deny"]);
    } finally {
      scope.dispose();
      for (const { respond } of pending) respond("拒绝");
    }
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
});
