/** DesktopRecording 录制结算、branchSession 冷分支与 cloneLiveBranch 活会话无损克隆单测。 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager, Settings, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import { DESKTOP_TURN, type RecordedTurn } from "@omp-bot/protocol";
import { branchSession, cloneLiveBranch, DesktopRecording, entryInputs, insertionRecord } from "./desktop-history.ts";
import type { JobHistory } from "./job-history.ts";

function fakeAssistant(text: string) {
  return {
    role: "assistant" as const,
    content: [{ type: "text" as const, text }],
    api: "openai-responses" as const,
    provider: "openai",
    model: "gpt-5",
    stopReason: "stop" as const,
    timestamp: Date.now(),
    usage: { input: 50, output: 30, cacheRead: 0, cacheWrite: 0, totalTokens: 80, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
}

function createFakeSession(manager: SessionManager): AgentSession {
  const settings = Settings.isolated();
  return {
    sessionId: manager.getSessionId(),
    sessionFile: manager.getSessionFile(),
    sessionManager: manager,
    model: undefined,
    settings,
    skills: [],
    messages: [],
    systemPrompt: "sys",
    agent: { state: { tools: [], messages: [] } },
    getContextUsage: () => ({ tokens: 1200, contextWindow: 128_000, percent: 1 }),
  } as unknown as AgentSession;
}

describe("DesktopRecording 录制与结算", () => {
  it("准确追踪正文/插话位序、过滤秘密输入与单向通知、支持票据回滚并持久化 DESKTOP_TURN", async () => {
    const manager = SessionManager.inMemory(process.cwd());
    const session = createFakeSession(manager);
    const recording = new DesktopRecording(session, 1000, "always-ask-cached", { provider: "openai", id: "gpt-5" }, "turn-1");

    expect(recording.owns("turn-1")).toBe(true);
    expect(recording.owns("turn-other")).toBe(false);

    // 首次提交成功并带附件回执；第二次模拟失败并回滚不占用户位
    recording.submit([{ kind: "file", name: "a.txt", path: "a.txt", mimeType: "text/plain" } as never]);
    const rollback = recording.submit([{ kind: "file", name: "dropped.txt", path: "dropped.txt", mimeType: "text/plain" } as never]);
    rollback();

    const userId = manager.appendMessage({ role: "user", content: "检查配置", timestamp: 1001 });
    recording.observe({ type: "message_end", role: "user", payload: { text: "检查配置" } });
    recording.observe({ type: "tool_start", toolCallId: "t1", toolName: "read", payload: { path: "a.txt" } });
    recording.observe({ type: "tool_end", toolCallId: "t1", toolName: "read", payload: { text: "ok" }, isError: false });

    // fireAndForget 和 secret 请求必须被忽略；取消的问卷应自动补「未作答」并脱敏凭证
    recording.answered({ method: "notify", message: "通知", fireAndForget: true }, { cancelled: false });
    recording.answered({ method: "input", title: "密钥", meta: { secret: true } }, { cancelled: false, value: "sk-secret", receipt: [{ title: "密钥", text: "sk-secret" }] });
    recording.answered(
      { method: "form", meta: { toolCallId: "ask-1", questions: [{ title: "确认 api_key=leak-val", options: ["是"] }] } },
      { cancelled: true },
    );
    // 非本轮子代理应答被忽略
    recording.answered(
      { method: "select", meta: { subagent: { agentId: "sub", turnId: "other-turn", name: "子代理" } } },
      { cancelled: false, receipt: [{ title: "无关", text: "跳过" }] },
    );

    manager.appendMessage(fakeAssistant("已完成检查"));
    recording.observe({ type: "message_end", role: "assistant", payload: { text: "已完成检查" } });
    recording.observe({ type: "compaction", compaction: { tokensBefore: 8000, tokensAfter: 2000 } });
    recording.observe({ type: "agent_end" });

    const fakeHistory = { settle: () => undefined } as unknown as JobHistory;
    const finished = await recording.finish(false, fakeHistory);
    expect(finished?.event.type).toBe("agent_end");
    expect(finished?.event.settlement).toMatchObject({
      anchorId: userId,
      userEntryIds: [userId],
      started: 1000,
    });
    expect(finished?.event.settlement?.inputs).toHaveLength(1);

    const custom = manager.getBranchView().findLast(e => e.type === "custom" && e.customType === DESKTOP_TURN);
    const data = (custom as { data?: RecordedTurn })?.data;
    expect(data?.permission).toBe("always-ask-cached");
    expect(data?.activities).toHaveLength(4); // tool_start, tool_end, cancelled form, compaction
    expect(data?.activities[2]?.rows).toEqual([{ title: "确认 api_key=[REDACTED]", text: "未作答", operation: undefined }]);
    expect(JSON.stringify(data)).not.toContain("sk-secret");
    expect(JSON.stringify(data)).not.toContain("leak-val");

    // 校验 entryInputs 与 insertionRecord 工具函数
    const branch = manager.getBranchView();
    const userIdx = branch.findIndex(e => e.id === userId);
    expect(entryInputs(branch, userIdx, userId)).toHaveLength(1);
    expect(insertionRecord(branch, userIdx)).toBeUndefined();
  });
});

describe("branchSession 与 cloneLiveBranch 分支语义", () => {
  it("支持整轮分支、问答断点分支与无损活会话克隆，且拦截无效锚点或未结算消息", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-branch-test-"));
    const cwd = path.join(root, "ws");
    const sessionsDir = path.join(root, "sessions");
    await fs.mkdir(cwd, { recursive: true });
    await fs.mkdir(sessionsDir, { recursive: true });

    let srcManager: SessionManager | undefined;
    try {
      srcManager = SessionManager.create(cwd, sessionsDir);
      const u1 = srcManager.appendMessage({ role: "user", content: "选一个方案", timestamp: 100 });
      srcManager.appendMessage({
        role: "toolResult", toolCallId: "ask-call-1", toolName: "ask",
        content: [{ type: "text", text: '{"choice":"B"}' }], isError: false, timestamp: 110,
      });
      srcManager.appendMessage(fakeAssistant("好的，采用方案 B"));
      const turnRecord: RecordedTurn = {
        anchorId: u1,
        userEntryIds: [u1],
        started: 100,
        ended: 200,
        activities: [
          { after: 0, at: 105, event: { type: "tool_start", toolCallId: "ask-call-1", toolName: "ask", payload: {} } },
          { after: 0, at: 108, rows: [{ title: "方案选择", text: "方案 B" }] },
          { after: 0, at: 110, event: { type: "tool_end", toolCallId: "ask-call-1", toolName: "ask", payload: { text: "B" } } },
        ],
      };
      const settlementId = srcManager.appendCustomEntry(DESKTOP_TURN, turnRecord);
      // 追加一条未结算的用户消息（作为负例）
      const unsettledUser = srcManager.appendMessage({ role: "user", content: "尚未回复", timestamp: 300 });
      await srcManager.flush();

      const sourcePath = srcManager.getSessionFile()!;
      const leafBeforeClone = srcManager.getLeafId();

      // 1) cloneLiveBranch 整轮克隆：原会话叶节点不变，新分支文件独立落盘
      const liveSession = createFakeSession(srcManager);
      const cloned = await cloneLiveBranch(liveSession, { anchorId: u1, settlementId, title: "活会话整轮克隆" });
      expect(srcManager.getLeafId()).toBe(leafBeforeClone);
      expect(cloned.sessionPath).not.toBe(sourcePath);
      expect(cloned.title).toBe("活会话整轮克隆");
      expect(await fs.stat(cloned.sessionPath)).toBeTruthy();

      // 2) branchSession 按问答断点 answerIndex=0 分支：截断到 ask toolResult 并写入 partial: true 记录
      const askBranch = await branchSession({ sourcePath, anchorId: u1, settlementId, answerIndex: 0, title: "问答断点分支" }, cwd, sessionsDir);
      try {
        const entries = askBranch.getBranchView();
        expect(entries.some(e => e.type === "message" && e.message.role === "assistant")).toBe(false);
        expect(entries.some(e => e.type === "message" && e.message.role === "toolResult")).toBe(true);
        const partialCustom = entries.findLast(e => e.type === "custom" && e.customType === DESKTOP_TURN) as { data?: RecordedTurn } | undefined;
        expect(partialCustom?.data?.partial).toBe(true);
      } finally {
        await askBranch.close();
      }

      // 3) 异常边界：未结算用户消息、错误 settlementId、越界 answerIndex、不存在锚点均须报错
      await expect(branchSession({ sourcePath, anchorId: unsettledUser, title: "非法" }, cwd, sessionsDir))
        .rejects.toThrow("分支来源尚未完成结算");
      await expect(branchSession({ sourcePath, anchorId: u1, settlementId: "missing-settle", title: "非法" }, cwd, sessionsDir))
        .rejects.toThrow("无法定位分支结算记录");
      await expect(branchSession({ sourcePath, anchorId: u1, settlementId, answerIndex: 5, title: "非法" }, cwd, sessionsDir))
        .rejects.toThrow("无法定位所选问答");
      await expect(branchSession({ sourcePath, anchorId: "no-such-id", title: "非法" }, cwd, sessionsDir))
        .rejects.toThrow("无法定位分支来源消息");
    } finally {
      await srcManager?.close();
      await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
