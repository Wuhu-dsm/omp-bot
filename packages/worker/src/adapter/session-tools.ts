import type { AgentSession, CreateAgentSessionOptions, ExtensionUIContext } from "@oh-my-pi/pi-coding-agent";
import { cfgToolsApprovalMode, cfgToolsIntentTracing } from "@oh-my-pi/pi-coding-agent/tools/settings";
import type { CapabilityItem, ComputerPreferences, SessionPromptParams } from "@omp-bot/protocol";
import { bindExactGrantPolicy } from "./approval-grant.ts";
import { ApprovalScope } from "./approval-scope.ts";
import { bindArchiveScope } from "./archive-scope.ts";
import { ComputerPolicy } from "./computer-policy.ts";
import { IMAGE_TOOL_NAME } from "./image-generation.ts";
import { createNestedToolObserver, type NestedToolObserver } from "./nested-tools.ts";
import { bindProcPolicy, unbindProcPolicy } from "./proc-policy.ts";
import { admittedBuiltinTools, missingCapabilities, validateToolCatalog } from "./tool-policy.ts";
import { DesktopSubagentPolicy } from "./subagent-dispatch.ts";
import { bindRunnerUi } from "./ui-bridge.ts";

type ToolOptions = Pick<CreateAgentSessionOptions,
  "toolNames" | "allowedSpecialTools" | "enableLsp" | "lspReadOnly" | "allowRestrictedCustomTools" | "customTools" | "spawns" | "subagentEventBus">;
type CustomTool = NonNullable<CreateAgentSessionOptions["customTools"]>[number];

type Permission = NonNullable<SessionPromptParams["permission"]>;
const evalGuidance = "纯计算或内存数据处理优先使用可用的 Eval 后端；运行外部命令、构建和测试使用 Bash。";

/** 在 SDK 注册前限制工具来源，在每次派发前核对实际调用面。 */
export class SessionToolPolicy {
  readonly #admitted;
  readonly #approval = new ApprovalScope();
  readonly #computer: ComputerPolicy;
  readonly #subagents?: DesktopSubagentPolicy;
  #session?: AgentSession;
  #runner?: AgentSession["extensionRunner"];
  #ui?: ExtensionUIContext;
  #imageSchema: unknown;
  #releaseGrantPolicy?: () => void;
  #nested?: NestedToolObserver;
  #guideEval = false;
  #ast?: ReturnType<AgentSession["getToolByName"]>;

  /** 当前轮实际使用的档位，用于拒绝在运行中切换权限。 */
  public mode: Permission = "yolo";

  constructor(
    private readonly settings: AgentSession["settings"], private readonly candidate: boolean,
    private readonly archive: boolean, private readonly missingPython: boolean,
    cwd?: string, computer?: ComputerPreferences,
  ) {
    this.#computer = new ComputerPolicy(settings, cwd !== undefined, computer);
    this.#admitted = admittedBuiltinTools(candidate, cwd !== undefined);
    if (cwd !== undefined) {
      this.mode = "always-ask-cached";
      this.#subagents = new DesktopSubagentPolicy(cwd, this.#admitted);
    }
    // SDK 构造时就会确定工具参数声明。两种审批模式均需意图，保留用户显式选择。
    if (!cfgToolsIntentTracing.isConfigured(settings)) cfgToolsIntentTracing.override(settings, true);
  }

  /** 缺失项与本次创建所用的策略比较，不同交付组合互不借用授权。 */
  public denials(actual: readonly CapabilityItem[]) {
    return missingCapabilities(this.settings, this.#admitted, actual, this.archive, this.missingPython, this.#computer.supported);
  }

  /** 只追加独立实验通过的指引，调用方的原始内容不参与累加。 */
  public appendPrompt(original: string | undefined): string | undefined {
    if (!this.#guideEval || original?.includes(evalGuidance)) return original;
    return original ? `${original}\n\n${evalGuidance}` : evalGuidance;
  }

  /** 只向根会话提供与当前原生回调绑定的活动记录。 */
  public get computerTrace() { return this.#computer.trace; }

  /** 实时准入不改变其余原生扩展。 */
  public get evalPreludes() { return this.#computer.preludes(this.archive); }

  /** 在受限目录内动态启停原生扩展，不重新注册其它工具。 */
  public async setComputer(value: ComputerPreferences): Promise<void> { await this.#computer.set(value); }

  /** 只将经核准的内置目录和唯一显式工具传给 SDK。 */
  public options(imageTool?: CustomTool): ToolOptions {
    if (imageTool && imageTool.name !== IMAGE_TOOL_NAME) throw new Error("未准入的显式工具");
    this.#imageSchema = imageTool?.parameters;
    return {
      toolNames: imageTool ? [...this.#admitted, IMAGE_TOOL_NAME] : this.#admitted,
      ...(this.#subagents ? { allowedSpecialTools: ["propose", "goal"] as const } : {}),
      enableLsp: this.#admitted.includes("lsp"),
      lspReadOnly: true,
      allowRestrictedCustomTools: imageTool !== undefined,
      customTools: imageTool && [imageTool],
      spawns: this.#subagents ? "*" : "",
      ...(this.#subagents && { subagentEventBus: this.#subagents.bus }),
    };
  }

  /** 初始化和派发前核验目录；重建实例才重新绑定，不重复包裹旧实例。 */
  public async bind(
    session: AgentSession, ui: ExtensionUIContext, refresh = !session.isStreaming,
    onNestedEvent?: (event: import("@omp-bot/protocol").EventBody) => void,
  ): Promise<void> {
    if (refresh) await this.#subagents?.refresh(session);
    if (this.#session && this.#session !== session) this.dispose();
    const tools = validateToolCatalog(session, this.#admitted, this.#imageSchema, this.archive, true, this.#computer.preludes(false) !== undefined, this.#subagents !== undefined);
    this.#computer.bind(session);
    if (this.archive) bindArchiveScope(session);
    this.#releaseGrantPolicy ??= bindExactGrantPolicy(session.settings.getAgentDir());
    bindProcPolicy(session);
    if (onNestedEvent && !this.#nested) this.#nested = createNestedToolObserver(session, onNestedEvent);
    this.#nested?.bindPreludes(session);
    this.#approval.bind(session, ui, tools, undefined, this.#nested);
    const runner = session.extensionRunner;
    if (this.#session !== session || this.#runner !== runner || this.#ui !== ui) bindRunnerUi(session, ui);
    this.#session = session;
    this.#runner = runner;
    this.#ui = ui;
    this.#subagents?.bindRoot(session, ui);
    // 原生提示在 SDK 返回会话之前已构造。只在声明变化时由 SDK 按真实目录重建。
    const guideEval = this.candidate && session.getActiveToolNames().includes("eval");
    const ast = session.getToolByName("ast_edit");
    if (guideEval !== this.#guideEval || ast !== this.#ast) {
      this.#guideEval = guideEval;
      this.#ast = ast;
      await session.proposeHeadRefresh();
    }
  }

  /** 旧会话和未完成的批准不继承到新实例。 */
  public dispose(): void {
    this.#subagents?.dispose();
    this.#approval.dispose();
    this.#nested?.clear();
    this.#nested = undefined;
    this.#computer.dispose();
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

