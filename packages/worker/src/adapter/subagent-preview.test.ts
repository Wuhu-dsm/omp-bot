import { expect, it } from "bun:test";
import { SessionManager, type AgentSession, type AgentSessionEvent } from "@oh-my-pi/pi-coding-agent";
import { EventBus } from "@oh-my-pi/pi-coding-agent/utils/event-bus";
import { DESKTOP_TURN, type EventBody, type RecordedTurn, type ToolEventPayload } from "@omp-bot/protocol";
import { DesktopRecording } from "./desktop-history.ts";
import { DesktopStream } from "./desktop-stream.ts";
import { JobHistory } from "./job-history.ts";
import type { SessionRuntime } from "./session-runtime.ts";

it("Task 的普通工具预览不会把已经脱敏的子级结果泄露给实时事件或回看", async () => {
  const sessionManager = SessionManager.inMemory();
  let observe: ((event: AgentSessionEvent) => void) | undefined;
  const session = { sessionManager, getAgentId: () => "privacy-root",
    getAdvisorStatusOverview: () => ({ configured: false, catchingUp: false, advisors: [] }), subscribe(listener: (event: AgentSessionEvent) => void) {
    observe = listener;
    return () => { observe = undefined; };
  } } as unknown as AgentSession;
  const history = new JobHistory(session);
  const runtime = { observe() {}, history } as unknown as SessionRuntime;
  const live: EventBody[] = [];
  const stream = new DesktopStream(session, runtime, new EventBus(), event => live.push(event), event => live.push(event));
  try {
    const turnId = stream.begin(true);
    const recording = stream.recording = new DesktopRecording(session, 1, "yolo", undefined, turnId);
    sessionManager.appendMessage({ role: "user", content: "审核合计", timestamp: Date.now() });
    const text = '<task-result>\n{"sum":42,"signature":"S2_CANARY_FIXTURE"}\n</task-result>';
    const result = { content: [{ type: "text", text }] };
    const args = { task: "审核合计" };
    observe!({ type: "tool_execution_start", toolName: "task", toolCallId: "actual-task", args });
    observe!({ type: "tool_execution_update", toolName: "task", toolCallId: "actual-task", args, partialResult: result });
    observe!({ type: "tool_execution_end", toolName: "task", toolCallId: "actual-task", result });
    observe!({ type: "agent_end", messages: [] });
    await recording.finish(false, history);
    const preview = text.replace("S2_CANARY_FIXTURE", "[REDACTED]");
    expect(live.filter(event => event.toolCallId === "actual-task" && (event.type === "tool_update" || event.type === "tool_end"))
      .map(event => (event.payload as ToolEventPayload).text))
      .toEqual([preview, preview]);
    const entry = sessionManager.getEntriesView().find(row => row.type === "custom" && row.customType === DESKTOP_TURN);
    const saved = entry?.type === "custom" ? entry.data as RecordedTurn : undefined;
    expect(saved?.activities.find(row => row.event?.type === "tool_end" && row.event.toolCallId === "actual-task")?.event?.payload)
      .toMatchObject({ text: preview });
    expect(result.content[0].text).toContain("S2_CANARY_FIXTURE");
  } finally { stream.dispose(); await history.close(); await sessionManager.close(); }
});
