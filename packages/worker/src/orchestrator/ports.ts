/** Worker 编排层窄端口定义（严禁导入任何 @oh-my-pi/* 上游包）。 */
import type { PlanModelRef, PlanReviewTierOption } from "@omp-bot/protocol";

/** 进入计划模式前捕获的非 MCP 工具呈现快照。 */
export interface PlanToolPresentation {
  /** 已启用的非 MCP 工具名称列表。 */
  enabled: string[];
  /** 已挂载为 Bash 命令的非 MCP 工具名称列表。 */
  mounted: string[];
  /** 当前会话注册的全部工具名称。 */
  registered: string[];
}

/** 进入计划模式前保存的原模型状态。 */
export interface PlanPreModelSnapshot {
  /** 模型摘要（用于前端展示与恢复）。 */
  ref: PlanModelRef;
  /** 序列化路由标识，用于写入 mode_change 日志与冷重启还原。 */
  identity: string;
}

/** 模型调用 propose 并完成文件存在性核验后的提案回执。 */
export interface PlanProposalReceipt {
  /** 规范化后的计划标题。 */
  title: string;
  /** 已验证存在的计划文件内部路径（如 local://<slug>-plan.md）。 */
  planFilePath: string;
}

/** @plan 角色模型切换决策结果（对齐 OMP resolvePlanModelTransition）。 */
export type PlanRoleTransition =
  | { /** 无需切换或未配置可用 @plan 模型。 */ kind: "none"; /** 可选中文提示（例如配置模型不可用）。 */ warning?: string }
  | { /** 模型相同，仅调整思考等级。 */ kind: "thinking"; /** 目标思考等级。 */ thinkingLevel: string; /** 当前模型摘要。 */ model: PlanModelRef }
  | {
      /** 切换至专用 @plan 临时模型。 */ kind: "apply";
      /** 目标模型摘要。 */ model: PlanModelRef;
      /** 当前处于流式输出时需延迟到轮次边界切换。 */ deferred: boolean;
    };

/** 从历史会话末尾恢复出的模式日志状态。 */
export interface PlanHistoryMode {
  /** 末条 mode_change 的模式值。 */
  mode: "none" | "plan" | "plan_paused";
  /** 历史记录中的计划文件路径。 */
  planFilePath?: string;
  /** 若已经过审批，记录批准的计划文件路径。 */
  approvedPlanFilePath?: string;
  /** 历史记录中的进入前原模型标识。 */
  previousModel?: PlanPreModelSnapshot;
}

/** 压缩上下文返回结果分类。 */
export type PlanCompactionOutcome = "completed" | "cancelled" | "failed";

/** 计划模式编排层依赖的会话宿主端口（由 adapter/plan-port.ts 实现）。 */
export interface PlanSessionPort {
  /** 当前会话是否正在流式执行。 */
  isStreaming(): boolean;
  /** 当前模型摘要。 */
  currentModel(): PlanPreModelSnapshot | undefined;
  /** 为计划模式分配默认的 local:// 计划文件路径。 */
  defaultPlanFilePath(): Promise<string>;
  /** 捕获当前非 MCP 工具呈现快照。 */
  captureToolPresentation(): PlanToolPresentation;
  /** 校验内置 write 工具是否可用（用于写入 local:// 草案）。 */
  hasBuiltinWrite(): boolean;
  /** 写入内核计划模式状态。 */
  setKernelPlanState(state: {
    /** 是否启用。 */ enabled: boolean;
    /** 计划文件路径。 */ planFilePath: string;
    /** 是否二次进入。 */ reentry: boolean;
  } | undefined): void;
  /** 启用计划模式期间使用的工具集合并重绑审批作用域。 */
  activatePlanTools(tools: string[]): Promise<void>;
  /** 恢复计划模式前保存的非 MCP 工具集合（可选强制附加 read）并重绑审批作用域。 */
  restoreTools(previous: PlanToolPresentation, ensureRead?: boolean): Promise<void>;
  /** 若在流式输出期间进入计划模式，通过 steer 注入只读规划上下文。 */
  steerPlanContext(): Promise<void>;
  /** 暂停排队并中止当前流式轮次，用于退出计划模式时避免队列沿用旧工具。 */
  abortForExit(onAborted: () => Promise<void>): Promise<void>;
  /** 解析 @plan 模型角色相对于当前模型的切换决策。 */
  resolvePlanRoleTransition(isStreaming: boolean): Promise<PlanRoleTransition>;
  /** 应用 @plan 或执行档位的临时模型切换（不改持久化默认配置）。 */
  applyTemporaryModel(target: PlanModelRef): Promise<void>;
  /** 仅调整当前模型的临时思考等级。 */
  setTemporaryThinking(level: string): void;
  /** 还原进入计划模式前的原模型（若与当前相同仅恢复思考等级）。 */
  restorePreviousModel(previous: PlanPreModelSnapshot): Promise<void>;
  /** 列出可选执行模型档位（含各档位在当前上下文下的可用性评估）。 */
  listExecutionTiers(fallbackModel?: PlanModelRef): {
    /** 全部候选角色档位。 */ tiers: PlanReviewTierOption[];
    /** 默认推荐选中的档位下标。 */ defaultIndex: number;
  };
  /** 计算当前上下文在指定模型下的保留可用性（用于单档位场景）。 */
  measureKeepContext(target?: PlanModelRef): { /** 占用摘要。 */ usage?: string; /** 禁用原因。 */ disabledReason?: string };
  /** 读取计划文件内容；不存在时返回 null。 */
  readPlanFile(planFilePath: string): Promise<string | null>;
  /** 原子写回 local:// 计划草案文件，返回写入字节数。 */
  writePlanFile(planFilePath: string, content: string): Promise<number>;
  /** 另存计划到本地目标路径（省略 targetPath 时存至工作区默认文件名）。 */
  savePlanFile(title: string, content: string, targetPath?: string): Promise<{ /** 实际路径。 */ savedPath: string; /** 字节数。 */ bytes: number }>;
  /** 若用户配置了 plan.autosave，静默自动归档已批准计划。 */
  autosaveApprovedPlan(title: string, content: string): Promise<string | null>;
  /** 按 OMP 原生指令压缩规划期上下文，并在刷新前回调延迟切换执行模型。 */
  compactForPlan(planFilePath: string, targetModel: PlanModelRef | undefined, onBeforeFlush: (outcome: PlanCompactionOutcome) => Promise<void>): Promise<PlanCompactionOutcome>;
  /** 用原生操作原地清空上下文；会话正忙而未清空时返回 false。 */
  resetContextForPlan(): Promise<boolean>;
  /** 标记计划引用已批准且已送出，并按需为无标题会话填充计划标题。 */
  markPlanApprovedAndSent(planFilePath: string, title: string): Promise<void>;
  /** 记录计划路径与进入前的模型，日志格式由原生适配器负责。 */
  appendPlan(planFilePath: string, previous?: PlanPreModelSnapshot): void;
  /** 记录退出计划模式，仅批准执行时保留计划引用。 */
  appendPlanExit(approvedPlanFilePath?: string): void;
  /** 读取历史分支末条 mode_change 以支持冷重开还原。 */
  readHistoryMode(): PlanHistoryMode | undefined;
  /** 派发已批准计划的执行轮次（异步启动，不阻塞审阅回执太久）。 */
  dispatchApprovedPlan(input: {
    /** 批准计划路径。 */ planFilePath: string;
    /** 批准计划正文。 */ planContent: string;
    /** 是否保留或压缩了上下文。 */ contextPreserved: boolean;
    /** 桌面发起时间戳。 */ startedAt?: number;
  }): Promise<void>;
  /** 派发批注打回修订轮次（留在计划模式继续迭代）。 */
  dispatchRefine(feedback: string, startedAt?: number): Promise<void>;
}
