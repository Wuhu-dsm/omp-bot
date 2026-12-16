import type { AgentSession, ExtensionUIContext } from "@oh-my-pi/pi-coding-agent";
import { USER_INTERRUPT_LABEL } from "@oh-my-pi/pi-coding-agent/session/transcript/messages";
import { cfgToolsApprovalMode, cfgToolsIntentTracing } from "@oh-my-pi/pi-coding-agent/tools/settings";
import type { SessionPromptParams } from "@omp-bot/protocol";
import { bindApprovalScope } from "./approval-scope.ts";
import { IMAGE_TOOL_NAME } from "./image-generation.ts";

/** 只开放桌面明确支持的 SDK 工具，不发现项目扩展或外部工具。 */
export const DESKTOP_TOOLS = ["read", "grep", "find", "ls", "ask", "write", "edit", "bash", "eval", "todo", IMAGE_TOOL_NAME];

type Permission = NonNullable<SessionPromptParams["permission"]>;

/** 每轮配置 SDK 的审批档位与意图采集，不改写用户的工具安全规则。 */
export class SessionToolPolicy {
  /** 当前轮实际使用的档位，用于拒绝在运行中切换权限。 */
  public mode: Permission = "yolo";

  /** SDK 默认不请求工具意图；用户明确设置时尊重其选择。 */
  private readonly useApprovalIntent: boolean;

  constructor(private readonly session: Pick<AgentSession, "settings">) {
    this.useApprovalIntent = !cfgToolsIntentTracing.isConfigured(session.settings);
  }

  /** 在交付本轮消息前切换档位，不覆盖工具规则和受限目录。 */
  public async apply(mode: Permission, initialize = false): Promise<void> {
    if (this.mode === mode && !initialize) return;
    cfgToolsApprovalMode.override(this.session.settings, mode);
    if (this.useApprovalIntent) cfgToolsIntentTracing.override(this.session.settings, mode === "always-ask-cached");
    this.mode = mode;
  }
}

/** SDK 执行器与工具参数上下文分别持有 UI，审批与 Ask 必须绑定同一桌面桥接。 */
export function bindRunnerUi(session: AgentSession, ui: ExtensionUIContext): void {
  const manager = session.sessionManager;
  bindApprovalScope(session, DESKTOP_TOOLS);
  session.extensionRunner?.initialize({
    sendMessage: (message, options) => { void session.sendCustomMessage(message, options); },
    sendUserMessage: (message, options) => session.sendUserMessage(message, options),
    appendEntry: (type, data) => manager.appendCustomEntry(type, data),
    setLabel: (id, label) => manager.appendLabelChange(id, label),
    getActiveTools: () => session.getEnabledToolNames(),
    getAllTools: () => session.getAllToolInfos(),
    setActiveTools: names => session.setActiveToolsByName(names),
    getCommands: () => [],
    setModel: async model => (await session.setModel(model)).switched,
    getThinkingLevel: () => session.thinkingLevel,
    setThinkingLevel: level => session.setThinkingLevel(level),
    getSessionName: () => manager.getSessionName(),
    setSessionName: async name => { await manager.setSessionName(name, "user"); },
  }, {
    getModel: () => session.model,
    isIdle: () => !session.isStreaming,
    abort: () => { void session.abort({ reason: USER_INTERRUPT_LABEL }); },
    hasPendingMessages: () => session.queuedMessageCount > 0,
    shutdown: () => { void session.abort({ reason: USER_INTERRUPT_LABEL }); },
    getContextUsage: () => session.getContextUsage(),
    compact: async instructions => {
      if (typeof instructions === "string") await session.compact(instructions);
      else await session.compact(undefined, instructions);
    },
    getSystemPrompt: () => session.systemPrompt,
    getSkills: () => session.skills,
    setSkillHidden: (name, hidden) => session.setSkillHidden(name, hidden),
  }, undefined, ui, "rpc");
}
