import type { AgentSession, CreateAgentSessionOptions, ExtensionUIContext } from "@oh-my-pi/pi-coding-agent";
import { USER_INTERRUPT_LABEL } from "@oh-my-pi/pi-coding-agent/session/transcript/messages";
import { cfgToolsApprovalMode, cfgToolsIntentTracing } from "@oh-my-pi/pi-coding-agent/tools/settings";
import type { CapabilityItem, SessionPromptParams } from "@omp-bot/protocol";
import { bindExactGrantPolicy } from "./approval-grant.ts";
import { ApprovalScope } from "./approval-scope.ts";
import { bindArchiveScope } from "./archive-scope.ts";
import { IMAGE_TOOL_NAME } from "./image-generation.ts";
import { bindProcPolicy, unbindProcPolicy } from "./proc-policy.ts";
import { admittedBuiltinTools, missingCapabilities, validateToolCatalog } from "./tool-policy.ts";

type ToolOptions = Pick<CreateAgentSessionOptions,
  "toolNames" | "enableLsp" | "lspReadOnly" | "allowRestrictedCustomTools" | "customTools">;
type CustomTool = NonNullable<CreateAgentSessionOptions["customTools"]>[number];

type Permission = NonNullable<SessionPromptParams["permission"]>;
const evalGuidance = "纯计算或内存数据处理优先使用可用的 Eval 后端；运行外部命令、构建和测试使用 Bash。";

/** 在 SDK 注册前限制工具来源，在每次派发前核对实际调用面。 */
export class SessionToolPolicy {
  readonly #admitted;
  readonly #approval = new ApprovalScope();
  #session?: AgentSession;
  #runner?: AgentSession["extensionRunner"];
  #ui?: ExtensionUIContext;
  #imageSchema: unknown;
  #releaseGrantPolicy?: () => void;
  #guideEval = false;
  #ast?: ReturnType<AgentSession["getToolByName"]>;

  /** 当前轮实际使用的档位，用于拒绝在运行中切换权限。 */
  public mode: Permission = "yolo";

  constructor(
    private readonly settings: AgentSession["settings"], private readonly candidate: boolean,
    private readonly archive: boolean, private readonly missingPython: boolean,
  ) {
    this.#admitted = admittedBuiltinTools(candidate);
    // SDK 构造时就会确定工具参数声明。两种审批模式均需意图，保留用户显式选择。
    if (!cfgToolsIntentTracing.isConfigured(settings)) cfgToolsIntentTracing.override(settings, true);
  }

  /** 缺失项与本次创建所用的策略比较，不同交付组合互不借用授权。 */
  public denials(actual: readonly CapabilityItem[]) {
    return missingCapabilities(this.settings, this.#admitted, actual, this.archive, this.missingPython);
  }

  /** 只追加独立实验通过的指引，调用方的原始内容不参与累加。 */
  public appendPrompt(original: string | undefined): string | undefined {
    if (!this.#guideEval || original?.includes(evalGuidance)) return original;
    return original ? `${original}\n\n${evalGuidance}` : evalGuidance;
  }

  /** 只将经核准的内置目录和唯一显式工具传给 SDK。 */
  public options(imageTool?: CustomTool): ToolOptions {
    if (imageTool && imageTool.name !== IMAGE_TOOL_NAME) throw new Error("未准入的显式工具");
    this.#imageSchema = imageTool?.parameters;
    return {
      toolNames: imageTool ? [...this.#admitted, IMAGE_TOOL_NAME] : this.#admitted,
      enableLsp: this.#admitted.includes("lsp"),
      lspReadOnly: true,
      allowRestrictedCustomTools: imageTool !== undefined,
      customTools: imageTool && [imageTool],
    };
  }

  /** 初始化和派发前核验目录；重建实例才重新绑定，不重复包裹旧实例。 */
  public async bind(session: AgentSession, ui: ExtensionUIContext): Promise<void> {
    const tools = validateToolCatalog(session, this.#admitted, this.#imageSchema, this.archive);
    if (this.archive) bindArchiveScope(session);
    if (this.#session && this.#session !== session) this.dispose();
    this.#releaseGrantPolicy ??= bindExactGrantPolicy(session.settings.getAgentDir());
    bindProcPolicy(session);
    this.#approval.bind(session, ui, tools);
    const runner = session.extensionRunner;
    if (this.#session !== session || this.#runner !== runner || this.#ui !== ui) bindRunnerUi(session, ui);
    this.#session = session;
    this.#runner = runner;
    this.#ui = ui;
    // 原生提示在 SDK 返回会话之前已构造。只在声明变化时由 SDK 按真实目录重建。
    const guideEval = this.candidate && session.getActiveToolNames().includes("eval");
    const ast = session.getToolByName("ast_edit");
    if (guideEval !== this.#guideEval || ast !== this.#ast) {
      this.#guideEval = guideEval;
      this.#ast = ast;
      await session.refreshBaseSystemPrompt();
    }
  }

  /** 旧会话和未完成的批准不继承到新实例。 */
  public dispose(): void {
    this.#approval.dispose();
    this.#releaseGrantPolicy?.();
    this.#releaseGrantPolicy = undefined;
    if (this.#session) unbindProcPolicy(this.#session);
    this.#session = undefined;
    this.#runner = undefined;
    this.#ui = undefined;
  }

  /** 在交付本轮消息前切换档位，不覆盖工具规则和受限目录。 */
  public async apply(mode: Permission, initialize = false): Promise<void> {
    if (this.mode === mode && !initialize) return;
    cfgToolsApprovalMode.override(this.settings, mode);
    this.mode = mode;
  }
}

/** SDK 执行器与工具参数上下文分别持有 UI，审批与 Ask 必须绑定同一桌面桥接。 */
export function bindRunnerUi(session: AgentSession, ui: ExtensionUIContext): void {
  const manager = session.sessionManager;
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
