/** 把 SDK 主会话及其真实后代的事件汇入一条桌面时间线。 */
import type { EventBody, ToolEventPayload } from "@omp-bot/protocol";
import type { DesktopRecording } from "./desktop-history.ts";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import type { EventBusLike } from "@oh-my-pi/pi-coding-agent/task/session-observer-registry";
import { redactSdkText, SessionEvents } from "./session-events.ts";
import type { ComputerTrace } from "./computer-trace.ts";
import type { SessionRuntime } from "./session-runtime.ts";
import { SubagentRuns } from "./subagent-runs.ts";
import { redactContextText } from "./context-privacy.ts";

/** 实时控制由当前根轮拥有；迟到事件按原始身份投递，不加入新轮改发缓冲。 */
export class DesktopStream extends SessionEvents {
  /** 只在协商委派协议成功后创建，代次按 SDK 注册对象核对。 */
  readonly agents?: SubagentRuns;
  /** 桌面主请求的活动记录，插话和问答与同一主轮关联。 */
  recording?: DesktopRecording;
  private readonly unsubscribe: () => void;
  private turnId?: string;
  private recorded?: Set<string>;

  constructor(session: AgentSession, runtime: SessionRuntime, bus: EventBusLike | undefined,
    send: (event: EventBody) => void, forward: (event: EventBody) => void, computer?: ComputerTrace) {
    const { sessionManager } = session;
    super(sessionManager.getCwd(), session, computer);
    const offComputer = computer?.bind(forward);
    if (bus) {
      this.agents = new SubagentRuns(session, event => {
        const fact = event.subagent;
        if (fact && this.recording?.owns(fact.turnId)) {
          this.recording.observe(event);
        } else if (fact && this.recorded?.has(fact.turnId)) {
          runtime.history.appendSubagent(fact);
          send(event);
          return;
        }
        forward(event);
      }, bus);
    }
    const off = session.subscribe(raw => {
      runtime.observe(raw);
      this.agents?.observe(raw);
      const event = this.map(raw);
      if (!event) return;
      // 根 Task/Eval 预览可能重复携带子级正文，须与协作记录使用同一隐私边界。
      if (this.agents && (event.type === "tool_update" || event.type === "tool_end") &&
          (event.toolName === "task" || event.toolName === "eval")) {
        const payload = event.payload as ToolEventPayload | undefined;
        if (payload?.text) payload.text = redactContextText(payload.text, session);
      }
      if (event.type === "agent_start" && this.turnId) event.turnId = this.turnId;
      if (event.type === "agent_end") this.agents?.settle();
      this.recording?.observe(event);
      if (!this.recording || event.type !== "agent_end") forward(event);
    });
    const offTitle = sessionManager.onSessionNameChanged(() => {
      const title = sessionManager.getSessionName();
      if (title) send({ type: "session_title", message: redactSdkText(title, session) });
    });
    this.unsubscribe = () => { offComputer?.(); offTitle(); off(); };
  }

  /** 在 SDK 首帧前分配身份，不用等待第一个子工具启动。 */
  begin(record: boolean): string | undefined {
    this.turnId = this.agents?.begin();
    if (record && this.turnId) (this.recorded ??= new Set()).add(this.turnId);
    return this.turnId;
  }

  /** 解除所有后代观察，释放尚未完成的事件等待。 */
  dispose(): void {
    this.unsubscribe();
    this.agents?.dispose();
    this.stopWaiting();
  }
}
